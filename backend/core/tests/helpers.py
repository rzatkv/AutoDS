"""Shared test setup for core/tests (§1 dedup, 2026-11-30 round).

The four ~900-line test modules (test_services_api, test_phase2_whmcs,
test_round, test_auth_api) each carried the same ~90-line header
(DB password, encryption key, pymysql shim, Django setup) plus identical
``make_admin`` / ``grant_all`` / ``login_json`` / ``uuid_str`` helpers.
They now live here exactly once.

Import this module FIRST in a test module (before any core.models import):
``ensure_test_env()`` performs the Django setup the old headers did.
"""
import base64
import os
import sys
import uuid
from pathlib import Path as _Path

_REPO_ROOT = _Path(__file__).resolve().parents[3]
for _p in (str(_REPO_ROOT / "backend"), str(_REPO_ROOT)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "autods_project.settings")


def _db_password():
    """DB password: env first, then the lab secrets file (repo or /app)."""
    password = os.environ.get("AUTODS_DB_PASSWORD")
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
    os.environ["AUTODS_ENCRYPTION_KEY"] = base64.b64encode(
        os.urandom(32)).decode()


def _db_overrides(db):
    """Point a DATABASES entry at the test MariaDB (TCP by default)."""
    db = dict(db)
    db["OPTIONS"] = {"charset": "utf8mb4"}
    db["HOST"] = os.environ.get("AUTODS_DB_HOST", "127.0.0.1")
    db["PORT"] = os.environ.get("AUTODS_DB_PORT", "3306")
    db["PASSWORD"] = _db_password()
    if os.environ.get("AUTODS_DB_SOCKET"):
        db["OPTIONS"] = dict(
            db["OPTIONS"], unix_socket=os.environ["AUTODS_DB_SOCKET"])
        db["HOST"] = ""
    return db


def ensure_test_env():
    """Run once per test module, before importing any Django model."""
    _ensure_encryption_key()
    import pymysql

    pymysql.install_as_MySQLdb()
    from django.conf import settings as dj_settings

    dj_settings.DATABASES["default"] = _db_overrides(
        dict(dj_settings.DATABASES["default"]))
    import django

    django.setup()


# ---------------------------------------------------------------------------
# Shared factories (import after ensure_test_env() + django.setup())
# ---------------------------------------------------------------------------

def make_admin(username, password="Check-It-99", email=None, active=True):
    from core.models import Admin

    admin = Admin(username=username,
                  email=email or (username + "@autods.test"),
                  full_name=username.title(), is_active=active)
    admin.set_password(password)
    admin.full_clean(exclude=["uuid"])
    admin.save()
    return admin


def grant_perms(role, codes):
    from core.models_generated import Permissions, RolePermissions

    for code in codes:
        perm, _ = Permissions.objects.get_or_create(
            code=code, defaults={"description": code})
        RolePermissions.objects.get_or_create(role_id=role, permission_id=perm)


def grant_all(role, codes):
    """Backwards-compatible alias for grant_perms."""
    return grant_perms(role, codes)


def super_admin_with_perms(admin, codes):
    """Attach ``admin`` to the super_admin role with ``codes`` granted."""
    from core.models_generated import AdminRoles, Roles

    role = Roles.objects.get_or_create(
        code="super_admin", defaults={"name_en": "super admin"})[0]
    role.name_fa = role.name_fa or "مدیر کل"
    role.save(update_fields=["name_fa"])
    grant_perms(role, codes)
    AdminRoles.objects.create(admin_id=admin, role_id=role)
    return role


def captcha_answer(question):
    """Solve a custom-captcha question the way the login page does
    (math / text / reverse — see core/auth_social_captcha.py)."""
    import re

    m = re.match(r"(\d+) \+ (\d+) = \?", question)
    if m:
        return str(int(m.group(1)) + int(m.group(2)))
    m = re.match(r"(\d+) - (\d+) = \?", question)
    if m:
        return str(int(m.group(1)) - int(m.group(2)))
    m = re.match(r"Type this code: (\S+)", question)
    if m:
        return m.group(1)
    m = re.match(r"Type this number in reverse: (\d+)", question)
    if m:
        return m.group(1)[::-1]
    raise AssertionError(f"unparsable captcha question: {question!r}")


def solve_captcha(client):
    """Mint + solve a custom captcha challenge when captcha is enabled.
    Returns the (challenge_id, answer) pair, or None when captcha is
    off — so login helpers work in both states."""
    cfg = client.get("/api/v1/auth/captcha/config")
    if cfg.status_code != 200:
        return None
    data = cfg.json()
    if not data.get("enabled") or data.get("provider") != "custom":
        return None
    ch = client.post("/api/v1/auth/captcha/challenge", {},
                     content_type="application/json")
    assert ch.status_code == 200, ch.content
    q = ch.json()
    return q["challenge_id"], captcha_answer(q["question"])


def login_json(identifier, password="Check-It-99"):
    from django.test import Client

    client = Client()
    payload = {"identifier": identifier, "password": password}
    # Captcha is ON by default (custom, offline): solve it like the
    # login page does, otherwise every login is refused.
    solved = solve_captcha(client)
    if solved:
        payload["captcha_challenge_id"], payload["captcha_answer"] = solved
    return client.post(
        "/api/v1/auth/login",
        payload,
        content_type="application/json",
    )


def auth_client(identifier, password="Check-It-99"):
    """A Django test Client already logged in as ``identifier``."""
    from django.test import Client

    resp = login_json(identifier, password)
    assert resp.status_code == 200, resp.content
    token = resp.json()["token"]
    client = Client(HTTP_AUTHORIZATION="Bearer " + token)
    return client


def uuid_str(raw):
    return str(uuid.UUID(bytes=bytes(raw)))
