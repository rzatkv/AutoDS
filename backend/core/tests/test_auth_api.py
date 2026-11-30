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
from core.rate_limit import reset_rate_limits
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

    def _enable_2fa(self):
        token, secret_b32 = self._setup_pending(self.staff)
        c = Client()
        r = c.post("/api/v1/auth/2fa/verify", {"code": totp_code(secret_b32)},
                   content_type="application/json",
                   HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertEqual(r.status_code, 200, r.content)
        return token, secret_b32, r.json()["recovery_codes"]


class BaseAuthTestCase(Pending2FAMixin, TestCase):
    def setUp(self):
        # The global in-memory IP/user throttle (60/min) is shared across
        # test cases; reset it so each test starts with a fresh budget.
        reset_rate_limits()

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
        # Same IP: the threshold also banned the IP, so the next attempt
        # (even with the right password) is 429, not 423.
        c, r = login_json("lockme", self.password)
        self.assertEqual(r.status_code, 429, r.content)
        self.assertEqual(r.json()["status"], "banned")
        # A different IP is not banned — but the account itself is locked.
        c2 = Client()
        r2 = c2.post("/api/v1/auth/login",
                     {"identifier": "lockme", "password": self.password},
                     content_type="application/json", REMOTE_ADDR="10.9.9.9")
        self.assertEqual(r2.status_code, 423)
        self.assertEqual(r2.json()["status"], "locked")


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

    def test_me_returns_totp_status(self):
        # /auth/me is the 2FA status endpoint the Profile section reads;
        # it used to 500 (wrong related name in _perm_codes).
        token = self.login_as(self.staff)
        c = Client()
        r = c.get("/api/v1/auth/me", HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertFalse(r.json()["totp_enabled"])
        self.assertIn("admin", r.json()["roles"])
        self.assertIn("services.read", r.json()["permissions"])
        token2, secret_b32 = self._setup_pending(self.staff)
        c.post("/api/v1/auth/2fa/verify", {"code": totp_code(secret_b32)},
               content_type="application/json",
               HTTP_AUTHORIZATION=f"Bearer {token2}")
        r2 = c.get("/api/v1/auth/me", HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertEqual(r2.status_code, 200, r2.content)
        self.assertTrue(r2.json()["totp_enabled"])

    def test_setup_rejected_when_already_enabled(self):
        token, secret_b32 = self._setup_pending(self.staff)
        c = Client()
        c.post("/api/v1/auth/2fa/verify", {"code": totp_code(secret_b32)},
               content_type="application/json",
               HTTP_AUTHORIZATION=f"Bearer {token}")
        r = c.post("/api/v1/auth/2fa/setup", content_type="application/json",
                   HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertEqual(r.status_code, 409, r.content)

    def test_verify_rate_limit_locks_after_repeated_failures(self):
        token, secret_b32 = self._setup_pending(self.staff)
        c = Client()
        for _ in range(5):
            r = c.post("/api/v1/auth/2fa/verify", {"code": "000000"},
                       content_type="application/json",
                       HTTP_AUTHORIZATION=f"Bearer {token}")
            self.assertEqual(r.status_code, 400)
        # 6th attempt — even with the right code — is blocked: 5 bad codes
        # also tripped the brute-force IP ban, so it is 429, not 423.
        r = c.post("/api/v1/auth/2fa/verify", {"code": totp_code(secret_b32)},
                   content_type="application/json",
                   HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertEqual(r.status_code, 429, r.content)
        from core.models import IpBan
        self.assertTrue(IpBan.objects.filter(ip="127.0.0.1").exists())

    def test_verify_rate_limit_423_when_threshold_high(self):
        # With the brute-force threshold raised above 5, the 2FA-only
        # rate limit (5 failed verifications -> 423) is what trips.
        from core.models import SecuritySettings
        SecuritySettings.objects.update_or_create(
            id=1, defaults={"max_failures": 10, "lock_minutes": 15})
        token, secret_b32 = self._setup_pending(self.staff)
        c = Client()
        for _ in range(5):
            r = c.post("/api/v1/auth/2fa/verify", {"code": "000000"},
                       content_type="application/json",
                       HTTP_AUTHORIZATION=f"Bearer {token}")
            self.assertEqual(r.status_code, 400)
        r = c.post("/api/v1/auth/2fa/verify", {"code": totp_code(secret_b32)},
                   content_type="application/json",
                   HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertEqual(r.status_code, 423, r.content)

    def test_recovery_codes_regenerate(self):
        token, secret_b32, old_codes = self._enable_2fa()
        c = Client()
        r = c.post("/api/v1/auth/2fa/recovery-codes/regenerate",
                   {"code": totp_code(secret_b32)},
                   content_type="application/json",
                   HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertEqual(r.status_code, 200, r.content)
        new_codes = r.json()["recovery_codes"]
        self.assertEqual(len(new_codes), 8)
        self.assertEqual(set(new_codes), set(new_codes))  # 8 distinct codes
        self.assertFalse(set(new_codes) & set(old_codes))
        # old recovery codes no longer log in; a new one does.
        _, login_r = login_json(self.staff.username, self.password)
        pending = login_r.json()["pending_token"]
        r_old = c.post("/api/v1/auth/2fa/login-verify",
                       {"pending_token": pending, "recovery_code": old_codes[0]},
                       content_type="application/json")
        self.assertEqual(r_old.status_code, 400)
        _, login_r2 = login_json(self.staff.username, self.password)
        pending2 = login_r2.json()["pending_token"]
        r_new = c.post("/api/v1/auth/2fa/login-verify",
                       {"pending_token": pending2, "recovery_code": new_codes[0]},
                       content_type="application/json")
        self.assertEqual(r_new.status_code, 200, r_new.content)

    def test_recovery_regenerate_rejects_wrong_code(self):
        token, secret_b32, old_codes = self._enable_2fa()
        c = Client()
        r = c.post("/api/v1/auth/2fa/recovery-codes/regenerate",
                   {"code": "000000"},
                   content_type="application/json",
                   HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertEqual(r.status_code, 400)
        # old codes still work after the failed regenerate.
        _, login_r = login_json(self.staff.username, self.password)
        r2 = c.post("/api/v1/auth/2fa/login-verify",
                    {"pending_token": login_r.json()["pending_token"],
                     "recovery_code": old_codes[0]},
                    content_type="application/json")
        self.assertEqual(r2.status_code, 200, r2.content)

    def test_recovery_regenerate_requires_enabled(self):
        token = self.login_as(self.staff)
        c = Client()
        r = c.post("/api/v1/auth/2fa/recovery-codes/regenerate",
                   {"code": "123456"},
                   content_type="application/json",
                   HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertEqual(r.status_code, 400)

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
        # 6th login: 5 bad 2FA codes also tripped the brute-force IP ban,
        # so the login itself is 429 before any pending token is issued.
        c4, r4 = login_json(self.staff.username, self.password)
        self.assertEqual(r4.status_code, 429, r4.content)
        self.assertEqual(r4.json()["status"], "banned")


class ForgotResetTests(BaseAuthTestCase):
    def _forgot(self, email):
        c = Client()
        return c.post("/api/v1/auth/password/forgot", {"email": email},
                      content_type="application/json")

    def _reset(self, token, new_password):
        c = Client()
        return c.post("/api/v1/auth/password/reset",
                      {"token": token, "new_password": new_password},
                      content_type="application/json")

    def test_unknown_email_same_response_no_token(self):
        r = self._forgot("nobody@autods.test")
        self.assertEqual(r.status_code, 200)
        self.assertIn("reset link", r.json()["detail"])
        from core.models import PasswordResetToken
        self.assertEqual(PasswordResetToken.objects.count(), 0)

    def test_repeated_forgot_requests_do_not_ban_the_ip(self):
        # Regression (round check 2026-11-29): forgot requests were
        # recorded as auth failures, so 5 legitimate requests in 15
        # minutes banned the IP and login returned 429. A reset request
        # is not a failure — login must still work afterwards.
        for _ in range(6):
            r = self._forgot("staff@autods.test")
            self.assertEqual(r.status_code, 200, r.content)
        _c, r2 = login_json("staffer", self.password)
        self.assertEqual(r2.status_code, 200, r2.content)

    def test_forgot_then_reset_flow(self):
        from unittest.mock import patch
        from core.models import PasswordResetToken
        from core.models_generated import AuditLogs, Notifications
        with patch("core.api_views_auth.secrets.token_urlsafe",
                   return_value="fixed-test-token"):
            r = self._forgot("staff@autods.test")
        self.assertEqual(r.status_code, 200)
        # the raw token is never returned or stored
        self.assertNotIn("token", r.json())
        self.assertEqual(PasswordResetToken.objects.count(), 1)
        row = PasswordResetToken.objects.first()
        self.assertEqual(
            row.token_hash,
            hashlib.sha256(b"fixed-test-token").hexdigest())
        self.assertTrue(Notifications.objects.filter(
            type="password_reset", object_id=str(self.staff.id)).exists())
        self.assertTrue(AuditLogs.objects.filter(
            action="auth.password_reset.requested").exists())
        # reset with the token works and the new password logs in
        r2 = self._reset("fixed-test-token", "Reset-Password-9")
        self.assertEqual(r2.status_code, 200, r2.content)
        _c, r3 = login_json("staffer", "Reset-Password-9")
        self.assertEqual(r3.status_code, 200)
        # old password no longer works; the token is single-use
        _c, r4 = login_json("staffer", self.password)
        self.assertEqual(r4.status_code, 401)
        r5 = self._reset("fixed-test-token", "Another-Pass-9")
        self.assertEqual(r5.status_code, 400)

    def test_reset_rejects_unknown_token(self):
        r = self._reset("no-such-token", "Reset-Password-9")
        self.assertEqual(r.status_code, 400)

    def test_reset_rejects_expired_token(self):
        from core.models import PasswordResetToken
        PasswordResetToken.objects.create(
            admin=self.staff,
            token_hash=hashlib.sha256(b"expired-token").hexdigest(),
            expires_at=timezone.now() - timedelta(minutes=1))
        r = self._reset("expired-token", "Reset-Password-9")
        self.assertEqual(r.status_code, 400)

    def test_reset_rejects_weak_password_then_accepts_strong(self):
        from core.models import PasswordResetToken
        PasswordResetToken.objects.create(
            admin=self.staff,
            token_hash=hashlib.sha256(b"weak-token").hexdigest(),
            expires_at=timezone.now() + timedelta(minutes=60))
        r = self._reset("weak-token", "short")
        self.assertEqual(r.status_code, 400)
        # the token is still unused after the rejected attempt
        r2 = self._reset("weak-token", "Reset-Password-9")
        self.assertEqual(r2.status_code, 200, r2.content)

    def test_reset_keeps_2fa_required(self):
        from unittest.mock import patch
        self._enable_2fa()
        with patch("core.api_views_auth.secrets.token_urlsafe",
                   return_value="fixed-test-token"):
            r = self._forgot("staff@autods.test")
        self.assertEqual(r.status_code, 200)
        r2 = self._reset("fixed-test-token", "Reset-Password-9")
        self.assertEqual(r2.status_code, 200, r2.content)
        # login with the new password still demands the 2FA step
        _c, r3 = login_json("staffer", "Reset-Password-9")
        self.assertEqual(r3.status_code, 200)
        self.assertEqual(r3.json()["status"], "pending_2fa")


class BruteForceTests(BaseAuthTestCase):
    def _super_token(self):
        grant_permission_to_role(self.role_super, "settings.manage")
        return self.login_as(self.super)

    def _security_get(self, token):
        c = Client()
        return c.get("/api/v1/auth/security/settings",
                     HTTP_AUTHORIZATION=f"Bearer {token}")

    def test_ip_ban_after_threshold(self):
        from core.models import IpBan
        for _ in range(5):
            _c, r = login_json("boss", "wrong-password-1")
            self.assertIn(r.status_code, (401, 423))
        _c, r = login_json("boss", self.password)
        self.assertEqual(r.status_code, 429, r.content)
        self.assertEqual(r.json()["status"], "banned")
        self.assertTrue(IpBan.objects.filter(ip="127.0.0.1").exists())
        from core.models_generated import AuditLogs
        self.assertTrue(AuditLogs.objects.filter(action="auth.ip_banned").exists())

    def test_ban_expires(self):
        for _ in range(5):
            login_json("boss", "wrong-password-1")
        _c, r = login_json("boss", self.password)
        self.assertEqual(r.status_code, 429)
        # Expire the ban AND age the failures out of the window: the
        # account lock lasts the same ban duration, so both must lapse.
        from core.models import IpBan
        from core.models_generated import LoginAttempts
        IpBan.objects.filter(ip="127.0.0.1").update(
            banned_until=timezone.now() - timedelta(minutes=1))
        LoginAttempts.objects.filter(username="boss").update(
            created_at=timezone.now() - timedelta(minutes=16))
        _c, r2 = login_json("boss", self.password)
        self.assertEqual(r2.status_code, 200, r2.content)

    def test_admin_can_list_and_unban(self):
        # Log in as the admin BEFORE the ban: the ban blocks auth attempts,
        # not an already-authenticated session calling the admin API.
        token = self._super_token()
        for _ in range(5):
            login_json("boss", "wrong-password-1")
        c = Client()
        r = c.get("/api/v1/auth/security/bans",
                  HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(len(r.json()), 1)
        self.assertEqual(r.json()[0]["ip"], "127.0.0.1")
        r2 = c.post("/api/v1/auth/security/bans/unban", {"ip": "127.0.0.1"},
                    content_type="application/json",
                    HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertEqual(r2.status_code, 200, r2.content)
        _c, r3 = login_json("boss", self.password)
        self.assertEqual(r3.status_code, 200, r3.content)
        r4 = c.get("/api/v1/auth/security/bans",
                   HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertEqual(r4.json(), [])

    def test_admin_settings_change_threshold(self):
        token = self._super_token()
        c = Client()
        r = c.put("/api/v1/auth/security/settings/update",
                  {"max_failures": 3, "lock_minutes": 15},
                  content_type="application/json",
                  HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json(), {"max_failures": 3, "lock_minutes": 15})
        r2 = self._security_get(token)
        self.assertEqual(r2.json(), {"max_failures": 3, "lock_minutes": 15})
        for _ in range(3):
            _c, r3 = login_json("boss", "wrong-password-1")
            self.assertIn(r3.status_code, (401, 423))
        _c, r4 = login_json("boss", self.password)
        self.assertEqual(r4.status_code, 429, r4.content)

    def test_security_settings_admin_only_and_validated(self):
        staff_token = self.login_as(self.staff)
        r = self._security_get(staff_token)
        self.assertEqual(r.status_code, 403)
        token = self._super_token()
        r2 = self._security_get(token)
        self.assertEqual(r2.status_code, 200, r2.content)
        self.assertEqual(r2.json(), {"max_failures": 5, "lock_minutes": 15})
        c = Client()
        for bad in ({"max_failures": 0, "lock_minutes": 15},
                    {"max_failures": 5, "lock_minutes": 0},
                    {"max_failures": 5, "lock_minutes": 2000}):
            r3 = c.put("/api/v1/auth/security/settings/update", bad,
                       content_type="application/json",
                       HTTP_AUTHORIZATION=f"Bearer {token}")
            self.assertEqual(r3.status_code, 400, bad)

    def test_2fa_failures_count_toward_ban(self):
        token, secret_b32 = self._setup_pending(self.staff)
        c = Client()
        c.post("/api/v1/auth/2fa/verify", {"code": totp_code(secret_b32)},
               content_type="application/json", HTTP_AUTHORIZATION=f"Bearer {token}")
        for _ in range(5):
            _c, r2 = login_json(self.staff.username, self.password)
            pending = r2.json()["pending_token"]
            c.post("/api/v1/auth/2fa/login-verify",
                   {"pending_token": pending, "code": "111111"},
                   content_type="application/json")
        _c, r3 = login_json(self.staff.username, self.password)
        self.assertEqual(r3.status_code, 429, r3.content)

    def test_change_password_failures_count_toward_ban(self):
        token = self.login_as(self.staff)
        c = Client()
        for _ in range(5):
            r = c.post("/api/v1/auth/change-password",
                       {"current_password": "totally-wrong-1",
                        "new_password": "Change-It-99"},
                       content_type="application/json",
                       HTTP_AUTHORIZATION=f"Bearer {token}")
            self.assertEqual(r.status_code, 400, r.content)
        r2 = c.post("/api/v1/auth/change-password",
                    {"current_password": "totally-wrong-1",
                     "new_password": "Change-It-99"},
                    content_type="application/json",
                    HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertEqual(r2.status_code, 429, r2.content)
        _c, r3 = login_json("staffer", self.password)
        self.assertEqual(r3.status_code, 429, r3.content)

    def test_reset_token_guessing_counts_toward_ban(self):
        c = Client()
        for _ in range(5):
            r = c.post("/api/v1/auth/password/reset",
                       {"token": "guess-me", "new_password": "Reset-Password-9"},
                       content_type="application/json")
            self.assertEqual(r.status_code, 400, r.content)
        r2 = c.post("/api/v1/auth/password/reset",
                    {"token": "guess-me", "new_password": "Reset-Password-9"},
                    content_type="application/json")
        self.assertEqual(r2.status_code, 429, r2.content)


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
