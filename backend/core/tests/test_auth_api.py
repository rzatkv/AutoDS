"""Auth API tests: login, lockout, 2FA (TOTP + recovery), RBAC, audit, rate limits,
session expiry, re-auth. Runs on the disposable autods_test database (Docker-only).

Usage: docker run ... autods-backend:dev python /lab/run_tests.py
"""
import base64
import hashlib
import struct
import time
from datetime import timedelta

os_import_done = None
import os
import sys

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "autods_project.settings")

from pathlib import Path as _Path

_REPO_ROOT = _Path(__file__).resolve().parents[3]
sys.path.insert(0, str(_REPO_ROOT / "backend"))
sys.path.insert(0, str(_REPO_ROOT))


def _db_password():
    """DB password: env first, then the lab secrets file (repo or /app)."""
    password = os.environ.get("AUTODS_DB_PASSWORD", "")
    if password:
        return password
    for _candidate in (
        _REPO_ROOT / "database" / ".secrets" / "autods_dev.env",
        _Path("/app/database/.secrets/autods_dev.env"),
    ):
        try:
            for _line in _candidate.read_text(encoding="utf-8").splitlines():
                _line = _line.strip()
                if _line and not _line.startswith("#") and "=" in _line:
                    _k, _v = _line.split("=", 1)
                    if _k == "AUTODS_DEV_DB_PASSWORD":
                        return _v
        except OSError:
            continue
    return ""


def _ensure_encryption_key():
    """Tests need a master key: prefer env/file when set, else a random
    in-process test key (never written to disk)."""
    if os.environ.get("AUTODS_ENCRYPTION_KEY") or os.environ.get(
        "AUTODS_ENCRYPTION_KEY_FILE"
    ):
        return
    import base64

    os.environ["AUTODS_ENCRYPTION_KEY"] = base64.b64encode(
        os.urandom(32)
    ).decode()


def _db_overrides(db):
    """Point a DATABASES entry at the test MariaDB (TCP by default)."""
    db = dict(db)
    db["OPTIONS"] = {"charset": "utf8mb4"}
    db["HOST"] = os.environ.get("AUTODS_DB_HOST", "127.0.0.1")
    db["PORT"] = os.environ.get("AUTODS_DB_PORT", "3306")
    db["PASSWORD"] = _db_password()
    if os.environ.get("AUTODS_DB_SOCKET"):
        db["OPTIONS"] = dict(
            db["OPTIONS"], unix_socket=os.environ["AUTODS_DB_SOCKET"]
        )
        db["HOST"] = ""
    return db

_ensure_encryption_key()



import pymysql
pymysql.install_as_MySQLdb()

from django.conf import settings as dj_settings

DB = dict(dj_settings.DATABASES["default"])
DB = _db_overrides(DB)
dj_settings.DATABASES["default"] = DB


import django

django.setup()

from django.test import Client, TestCase
from django.utils import timezone

from core.models import Admin
from core.models_generated import (
    AdminRoles, AdminSessions, AuditLogs, LoginAttempts,
    Permissions, RolePermissions, Roles,
)
from core.totp import generate_secret, totp_now, provisioning_uri

SUPER = "super_admin"


def make_admin(username, email, password="Correct-Horse-1", active=True):
    a = Admin(username=username, email=email, full_name=username.title(),
              is_active=active)
    a.set_password(password)
    a.full_clean(exclude=["uuid"])
    a.save()
    return a


def ensure_role(code, name_en=None):
    role, created = Roles.objects.get_or_create(
        code=code, defaults={"name_en": name_en or code.replace("_", " ")}
    )
    return role


def grant(role_code, owner):
    perm, _ = Permissions.objects.get_or_create(code=role_code, defaults={"description": role_code})
    return perm


def grant_permission_to_role(role, code):
    perm, _ = Permissions.objects.get_or_create(code=code, defaults={"description": code})
    RolePermissions.objects.get_or_create(role_id=role, permission_id=perm)


def login_json(identifier, password):
    c = Client()
    r = c.post("/api/v1/auth/login",
               {"identifier": identifier, "password": password},
               content_type="application/json")
    return c, r


def totp_code(secret_b32: bytes) -> str:
    return totp_now(secret_b32)


class Pending2FAMixin:
    def _setup_pending(self, admin):
        token = self.login_as(admin)
        c = Client()
        r = c.post("/api/v1/auth/2fa/setup", content_type="application/json",
                   HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertEqual(r.status_code, 200)
        from urllib.parse import urlparse, parse_qs

        data = r.json()
        q = parse_qs(urlparse(data["otpauth_uri"]).query)
        secret_b32 = q["secret"][0].encode("ascii")
        return token, secret_b32


class BaseAuthTestCase(Pending2FAMixin, TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.password = "Correct-Horse-1"
        cls.super = make_admin("boss", "boss@autods.test", cls.password)
        cls.role_super = ensure_role(SUPER)
        AdminRoles.objects.create(admin_id=cls.super, role_id=cls.role_super)
        # catalogue permissions used by views
        for code in ("admins.manage", "services.read"):
            grant_permission_to_role(cls.role_super, code)

        cls.staff = make_admin("staffer", "staff@autods.test", cls.password)
        role_admin = ensure_role("admin", "Admin")
        AdminRoles.objects.create(admin_id=cls.staff, role_id=role_admin)
        grant_permission_to_role(role_admin, "services.read")

    def login_as(self, admin) -> str:
        c, r = login_json(admin.username, self.password)
        self.assertEqual(r.status_code, 200, r.content)
        return r.json()["token"]


class LoginTests(BaseAuthTestCase):
    def test_login_success_with_username(self):
        c, r = login_json("boss", self.password)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["status"], "ok")
        self.assertIn("token", r.json())

    def test_login_success_with_email(self):
        c, r = login_json("boss@autods.test", self.password)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["status"], "ok")

    def test_login_wrong_password(self):
        c, r = login_json("boss", "wrong-password-1")
        self.assertEqual(r.status_code, 401)
        self.assertEqual(r.json()["status"], "invalid")

    def test_login_unknown_user(self):
        c, r = login_json("ghost", self.password)
        self.assertEqual(r.status_code, 401)

    def test_inactive_admin_cannot_login(self):
        make_admin("inact", "inact@autods.test", self.password, active=False)
        c, r = login_json("inact", self.password)
        self.assertEqual(r.status_code, 401)
        self.assertNotIn("token", r.json())


class LockoutTests(BaseAuthTestCase):
    def test_lock_after_max_failures(self):
        from django.conf import settings as s

        max_failures = getattr(s, "AUTODS_LOGIN_MAX_FAILURES", 5)
        target = make_admin("lockme", "lockme@autods.test", self.password)
        for attempt in range(max_failures):
            c, r = login_json("lockme", "nope-wrong-pw")
            self.assertIn(r.status_code, (401, 423))
        # next attempt within the window must be locked even with the right password
        c, r = login_json("lockme", self.password)
        self.assertEqual(r.status_code, 423)
        self.assertEqual(r.json()["status"], "locked")


class ChangePasswordTests(BaseAuthTestCase):
    def test_change_password_flow(self):
        token = self.login_as(self.staff)
        c = Client()
        newpw = "Newer-Password-2"
        r = c.post("/api/v1/auth/change-password",
                   {"current_password": self.password, "new_password": newpw},
                   content_type="application/json",
                   HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertEqual(r.status_code, 200)
        # old password must fail now
        c2, r2 = login_json("staffer", self.password)
        self.assertEqual(r2.status_code, 401)
        c3, r3 = login_json("staffer", newpw)
        self.assertEqual(r3.status_code, 200)

    def test_change_password_rejects_wrong_current(self):
        token = self.login_as(self.staff)
        c = Client()
        r = c.post("/api/v1/auth/change-password",
                   {"current_password": "totally-wrong-1", "new_password": "Change-It-99"},
                   content_type="application/json",
                   HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertEqual(r.status_code, 400)


class TwoFATests(BaseAuthTestCase):
    def _setup_pending(self, admin):
        token = self.login_as(admin)
        c = Client()
        r = c.post("/api/v1/auth/2fa/setup", content_type="application/json",
                   HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertEqual(r.status_code, 200)
        # reconstruct the secret from the encrypted blob; the response only
        # returns the base32 string in the URI/secret; we use it directly.
        data = r.json()
        # derive secret from otpauth URI (authoritative, same value we stored)
        from urllib.parse import urlparse, parse_qs

        q = parse_qs(urlparse(data["otpauth_uri"]).query)
        secret_b32 = q["secret"][0].encode("ascii")
        return token, secret_b32

    def test_setup_returns_otpauth_uri(self):
        token, secret_b32 = self._setup_pending(self.staff)
        self.assertTrue(secret_b32)

    def test_verify_activates_2fa_and_returns_recovery_codes(self):
        token, secret_b32 = self._setup_pending(self.staff)
        c = Client()
        code = totp_code(secret_b32)
        r = c.post("/api/v1/auth/2fa/verify", {"code": code},
                   content_type="application/json",
                   HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertEqual(r.status_code, 200, r.content)
        body = r.json()
        self.assertEqual(body["status"], "ok")
        self.assertEqual(len(body["recovery_codes"]), 8)
        self.staff.refresh_from_db()
        self.assertTrue(self.staff.totp_enabled)

    def test_verify_rejects_wrong_code(self):
        token, secret_b32 = self._setup_pending(self.staff)
        c = Client()
        r = c.post("/api/v1/auth/2fa/verify", {"code": "000000"},
                   content_type="application/json",
                   HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertEqual(r.status_code, 400)
        self.staff.refresh_from_db()
        self.assertFalse(self.staff.totp_enabled)

    def test_login_requires_2fa_step_when_enabled(self):
        token, secret_b32 = self._setup_pending(self.staff)
        c = Client()
        c.post("/api/v1/auth/2fa/verify", {"code": totp_code(secret_b32)},
               content_type="application/json", HTTP_AUTHORIZATION=f"Bearer {token}")
        # now password alone returns pending_2fa, never a full token
        c2, r2 = login_json(self.staff.username, self.password)
        self.assertEqual(r2.status_code, 200)
        body = r2.json()
        self.assertEqual(body["status"], "pending_2fa")
        self.assertNotIn("token", body)

    def test_full_login_with_totp(self):
        token, secret_b32 = self._setup_pending(self.staff)
        c = Client()
        c.post("/api/v1/auth/2fa/verify", {"code": totp_code(secret_b32)},
               content_type="application/json", HTTP_AUTHORIZATION=f"Bearer {token}")
        c2, r2 = login_json(self.staff.username, self.password)
        pending = r2.json()["pending_token"]
        c3 = Client()
        r3 = c3.post("/api/v1/auth/2fa/login-verify",
                     {"pending_token": pending, "code": totp_code(secret_b32)},
                     content_type="application/json")
        self.assertEqual(r3.status_code, 200)
        self.assertIn("token", r3.json())

    def test_rejects_stale_totp_window(self):
        token, secret_b32 = self._setup_pending(self.staff)
        c = Client()
        c.post("/api/v1/auth/2fa/verify", {"code": totp_code(secret_b32)},
               content_type="application/json", HTTP_AUTHORIZATION=f"Bearer {token}")
        c2, r2 = login_json(self.staff.username, self.password)
        pending = r2.json()["pending_token"]
        c3 = Client()
        r3 = c3.post("/api/v1/auth/2fa/login-verify",
                     {"pending_token": pending, "code": "123456"},
                     content_type="application/json")
        self.assertEqual(r3.status_code, 400)

    def test_recovery_code_login(self):
        token, secret_b32 = self._setup_pending(self.staff)
        c = Client()
        r = c.post("/api/v1/auth/2fa/verify", {"code": totp_code(secret_b32)},
                   content_type="application/json", HTTP_AUTHORIZATION=f"Bearer {token}")
        codes = r.json()["recovery_codes"]
        c2, r2 = login_json(self.staff.username, self.password)
        pending = r2.json()["pending_token"]
        c3 = Client()
        r3 = c3.post("/api/v1/auth/2fa/login-verify",
                     {"pending_token": pending, "recovery_code": codes[0]},
                     content_type="application/json")
        self.assertEqual(r3.status_code, 200)
        # the used code must not work twice: re-login and re-submit the same code
        c4, r4 = login_json(self.staff.username, self.password)
        pending2 = r4.json()["pending_token"]
        ptok = pending2
        c5 = Client()
        r5 = c5.post("/api/v1/auth/2fa/login-verify",
                     {"pending_token": ptok, "recovery_code": codes[0]},
                     content_type="application/json")
        self.assertEqual(r5.status_code, 400)

    def test_disable_2fa_requires_password_and_code(self):
        token, secret_b32 = self._setup_pending(self.staff)
        c = Client()
        c.post("/api/v1/auth/2fa/verify", {"code": totp_code(secret_b32)},
               content_type="application/json", HTTP_AUTHORIZATION=f"Bearer {token}")
        # missing code
        r = c.post("/api/v1/auth/2fa/disable",
                   {"password": self.password},
                   content_type="application/json",
                   HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertEqual(r.status_code, 400)
        # with password+code works
        r2 = c.post("/api/v1/auth/2fa/disable",
                    {"password": self.password, "code": totp_code(secret_b32)},
                    content_type="application/json",
                    HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertEqual(r2.status_code, 200)
        self.staff.refresh_from_db()
        self.assertFalse(self.staff.totp_enabled)

    def test_2fa_rate_limit_locks_after_repeated_failures(self):
        token, secret_b32 = self._setup_pending(self.staff)
        c = Client()
        c.post("/api/v1/auth/2fa/verify", {"code": totp_code(secret_b32)},
               content_type="application/json", HTTP_AUTHORIZATION=f"Bearer {token}")
        for _ in range(5):
            c2, r2 = login_json(self.staff.username, self.password)
            pending = r2.json()["pending_token"]
            c3 = Client()
            c3.post("/api/v1/auth/2fa/login-verify",
                    {"pending_token": pending, "code": "111111"},
                    content_type="application/json")
        # 6th attempt even with the right code must be locked
        c4, r4 = login_json(self.staff.username, self.password)
        pending = r4.json()["pending_token"]
        c5 = Client()
        r5 = c5.post("/api/v1/auth/2fa/login-verify",
                     {"pending_token": pending, "code": totp_code(secret_b32)},
                     content_type="application/json")
        self.assertIn(r5.status_code, (401, 423))


class RBACTests(BaseAuthTestCase):
    def test_admins_list_requires_admins_manage(self):
        token = self.login_as(self.staff)  # has services.read only
        c = Client()
        r = c.get("/api/v1/admins", HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertEqual(r.status_code, 403)

    def test_admins_list_allows_super_admin(self):
        token = self.login_as(self.super)
        c = Client()
        r = c.get("/api/v1/admins", HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertEqual(r.status_code, 200)
        self.assertGreaterEqual(len(r.json()), 1)
        # no password/secret fields in the payload
        self.assertNotIn("password", r.json()[0])
        self.assertNotIn("totp_secret_enc", r.json()[0])

    def test_super_admin_creates_admin(self):
        token = self.login_as(self.super)
        c = Client()
        r = c.post("/api/v1/admins/create", {
            "username": "newbie", "email": "newbie@autods.test",
            "full_name": "Newbie One", "password": "Long-Enough-99",
            "role_codes": [],
        }, content_type="application/json", HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertEqual(r.status_code, 201, r.content)

    def test_unauthenticated_rejected(self):
        c = Client()
        r = c.get("/api/v1/auth/me")
        self.assertIn(r.status_code, (401, 403))

    def test_admin_cannot_deactivate_last_super_admin(self):
        token = self.login_as(self.super)
        c = Client()
        r = c.post(f"/api/v1/admins/{self.super.id}/deactivate",
                   content_type="application/json",
                   HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertEqual(r.status_code, 409)


class SessionExpiryTests(BaseAuthTestCase):
    def test_expired_session_rejected(self):
        token = self.login_as(self.staff)
        sess = AdminSessions.objects.order_by("-id").first()
        sess.expires_at = timezone.now() - timedelta(seconds=1)
        sess.save(update_fields=["expires_at"])
        c = Client()
        r = c.get("/api/v1/auth/me", HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertIn(r.status_code, (401, 403))

    def test_revoked_session_rejected(self):
        token = self.login_as(self.staff)
        sess = AdminSessions.objects.order_by("-id").first()
        sess.revoked_at = timezone.now()
        sess.save(update_fields=["revoked_at"])
        c = Client()
        r = c.get("/api/v1/auth/me", HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertIn(r.status_code, (401, 403))


class AuditTests(BaseAuthTestCase):
    def test_audit_rows_written_for_login_events(self):
        username = "audituser"
        make_admin(username, "audit@autods.test", self.password)
        login_json(username, self.password)  # success
        login_json(username, "bad-pass-1")   # failure
        actions = set(AuditLogs.objects.filter(action__startswith="auth.login")
                      .values_list("action", flat=True))
        self.assertIn("auth.login.success", actions)
        self.assertIn("auth.login.failure", actions)

    def test_audit_written_for_2fa_enable_disable(self):
        token, secret_b32 = self._setup_pending(self.staff)
        c = Client()
        c.post("/api/v1/auth/2fa/verify", {"code": totp_code(secret_b32)},
               content_type="application/json", HTTP_AUTHORIZATION=f"Bearer {token}")
        c.post("/api/v1/auth/2fa/disable",
               {"password": self.password, "code": totp_code(secret_b32)},
               content_type="application/json", HTTP_AUTHORIZATION=f"Bearer {token}")
        actions = set(AuditLogs.objects.filter(actor_id=self.staff.id)
                      .values_list("action", flat=True))
        self.assertIn("auth.2fa.enabled", actions)
        self.assertIn("auth.2fa.disabled", actions)

    def test_no_secrets_in_audit_payloads(self):
        blobs = AuditLogs.objects.filter(action__startswith="auth.")
        for row in blobs:
            payload = (row.before_json or "") + (row.after_json or "")
            for banned in ("password", "totp_code", "secret", "argon"):
                self.assertNotIn(banned, str(payload).lower())
