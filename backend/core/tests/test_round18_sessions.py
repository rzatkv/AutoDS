"""Round 18 — Telegram-style active sessions (backend).

Covers: login creates a session record; own list (only own, current
flagged); terminate one (then 401, incl. current); terminate-others;
admin list (+ ?user= filter, pagination); admin terminate any;
admin terminate-user; non-admin 403 on all admin endpoints;
last_active_at throttling; logout removes the session; pending-2FA
rows are never listed.

NOTE on 401: the sessions views use BearerSessionAuthentication (the
phase-5 precedent), so a terminated token answers a real 401 on the
sessions endpoints. Other endpoints keep the base behaviour (invalid
token -> 403), which older tests pin — hence the "then 401" checks
below hit /auth/sessions, not /auth/me.
"""
import os
import sys
from datetime import timedelta

from core.tests.helpers import ensure_test_env, solve_captcha  # noqa: E402

ensure_test_env()

from django.db import connection
from django.test import Client, TestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from core.auth_session import hash_token
from core.auth_sessions import active_sessions_qs
from core.models import Admin
from core.models_generated import (
    AdminRoles, AdminSessions, AuditLogs, Permissions, RolePermissions, Roles,
)
from core.rate_limit import reset_rate_limits

UA_WIN_CHROME = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
)
UA_MAC_SAFARI = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_2) AppleWebKit/605.1.15 "
    "(KHTML, like Gecko) Version/17.2 Safari/605.1.15"
)
UA_LINUX_FF = (
    "Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0"
)


def make_admin(username, email, password="Correct-Horse-1", active=True):
    a = Admin(username=username, email=email, full_name=username.title(),
              is_active=active)
    a.set_password(password)
    a.full_clean(exclude=["uuid"])
    a.save()
    return a


def ensure_role(code, name_en=None):
    return Roles.objects.get_or_create(
        code=code, defaults={"name_en": name_en or code.replace("_", " ")}
    )[0]


def grant_permission_to_role(role, code):
    perm, _ = Permissions.objects.get_or_create(
        code=code, defaults={"description": code})
    RolePermissions.objects.get_or_create(role_id=role, permission_id=perm)


class SessionsTestCase(TestCase):
    def setUp(self):
        reset_rate_limits()

    @classmethod
    def setUpTestData(cls):
        cls.password = "Correct-Horse-1"
        cls.boss = make_admin("boss", "boss@autods.test", cls.password)
        role_super = ensure_role("super_admin")
        AdminRoles.objects.create(admin_id=cls.boss, role_id=role_super)
        grant_permission_to_role(role_super, "admins.manage")
        cls.staff = make_admin("staffer", "staff@autods.test", cls.password)
        role_admin = ensure_role("admin", "Admin")
        AdminRoles.objects.create(admin_id=cls.staff, role_id=role_admin)
        grant_permission_to_role(role_admin, "services.read")

    # -- helpers ------------------------------------------------------
    def _login(self, username, user_agent=UA_WIN_CHROME):
        c = Client(HTTP_USER_AGENT=user_agent)
        payload = {"identifier": username, "password": self.password}
        solved = solve_captcha(c)
        if solved:
            payload["captcha_challenge_id"], payload["captcha_answer"] = solved
        r = c.post("/api/v1/auth/login", payload, content_type="application/json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json().get("status"), "ok", r.content)
        return r.json()["token"]

    def _client(self, token, user_agent=UA_WIN_CHROME):
        return Client(HTTP_AUTHORIZATION="Bearer " + token,
                      HTTP_USER_AGENT=user_agent)

    def _sessions(self, token):
        r = self._client(token).get("/api/v1/auth/sessions")
        self.assertEqual(r.status_code, 200, r.content)
        return r.json()["sessions"]

    def _audit_count(self, action, actor_id=None):
        qs = AuditLogs.objects.filter(action=action)
        if actor_id is not None:
            qs = qs.filter(actor_id=actor_id)
        return qs.count()

    # -- tests --------------------------------------------------------
    def test_login_creates_session_record(self):
        token = self._login("boss", UA_WIN_CHROME)
        row = AdminSessions.objects.filter(
            admin_id=self.boss, token_hash=hash_token(token)).first()
        self.assertIsNotNone(row)
        self.assertIsNotNone(row.last_active_at)
        self.assertEqual(row.user_agent, UA_WIN_CHROME)
        self.assertIsNone(row.revoked_at)

        sessions = self._sessions(token)
        self.assertEqual(len(sessions), 1)
        item = sessions[0]
        self.assertEqual(item["id"], hash_token(token))
        self.assertEqual(item["device"], "Windows • Chrome")
        self.assertEqual(item["platform"], "Windows")
        self.assertEqual(item["browser"], "Chrome")
        self.assertEqual(item["ip"], "127.0.0.1")
        self.assertIsNone(item["location"])
        self.assertTrue(item["is_current"])
        self.assertIn("login_at", item)
        self.assertIn("last_active_at", item)

    def test_list_own_sessions_only_own_current_flagged(self):
        t1 = self._login("boss", UA_WIN_CHROME)
        t2 = self._login("boss", UA_MAC_SAFARI)
        self._login("staffer", UA_LINUX_FF)

        sessions = self._sessions(t2)
        self.assertEqual(len(sessions), 2)
        by_id = {s["id"]: s for s in sessions}
        self.assertEqual(by_id[hash_token(t2)]["is_current"], True)
        self.assertEqual(by_id[hash_token(t1)]["is_current"], False)
        self.assertEqual(by_id[hash_token(t2)]["device"], "macOS • Safari")
        self.assertEqual(by_id[hash_token(t1)]["device"], "Windows • Chrome")
        # the staffer session must never leak into the boss list
        self.assertNotIn("staffer", [s.get("user") for s in sessions])

    def test_terminate_one_then_401(self):
        t1 = self._login("boss", UA_WIN_CHROME)
        t2 = self._login("boss", UA_MAC_SAFARI)
        before = self._audit_count("auth.session.terminated", self.boss.id)

        r = self._client(t2).delete("/api/v1/auth/sessions/" + hash_token(t1))
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()["terminated"], 1)
        self.assertEqual(
            self._audit_count("auth.session.terminated", self.boss.id),
            before + 1)

        # the terminated token is rejected immediately
        r = self._client(t1).get("/api/v1/auth/sessions")
        self.assertEqual(r.status_code, 401)
        # and it no longer lists
        self.assertEqual(len(self._sessions(t2)), 1)

    def test_terminate_current_then_401(self):
        t1 = self._login("boss", UA_WIN_CHROME)
        r = self._client(t1).delete("/api/v1/auth/sessions/" + hash_token(t1))
        self.assertEqual(r.status_code, 200, r.content)
        r = self._client(t1).get("/api/v1/auth/sessions")
        self.assertEqual(r.status_code, 401)

    def test_terminate_other_users_session_is_404(self):
        t_boss = self._login("boss", UA_WIN_CHROME)
        t_staff = self._login("staffer", UA_LINUX_FF)
        r = self._client(t_staff).delete(
            "/api/v1/auth/sessions/" + hash_token(t_boss))
        self.assertEqual(r.status_code, 404)
        # boss session untouched
        self.assertEqual(self._client(t_boss).get("/api/v1/auth/me").status_code, 200)

    def test_terminate_others_keeps_current(self):
        t1 = self._login("boss", UA_WIN_CHROME)
        t2 = self._login("boss", UA_MAC_SAFARI)
        t3 = self._login("boss", UA_LINUX_FF)
        r = self._client(t1).post("/api/v1/auth/sessions/terminate-others", {},
                                  content_type="application/json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()["terminated"], 2)
        self.assertEqual(self._client(t1).get("/api/v1/auth/me").status_code, 200)
        self.assertEqual(self._client(t2).get("/api/v1/auth/sessions").status_code, 401)
        self.assertEqual(self._client(t3).get("/api/v1/auth/sessions").status_code, 401)
        self.assertEqual(len(self._sessions(t1)), 1)

    def test_admin_list_sees_all_and_user_filter(self):
        t_boss = self._login("boss", UA_WIN_CHROME)
        self._login("staffer", UA_LINUX_FF)
        r = self._client(t_boss).get("/api/v1/auth/sessions/admin")
        self.assertEqual(r.status_code, 200, r.content)
        data = r.json()
        self.assertEqual(data["count"], 2)
        self.assertEqual(data["page"], 1)
        self.assertIn("page_size", data)
        self.assertIn("total_pages", data)
        users = {s["user"]["username"] for s in data["sessions"]}
        self.assertEqual(users, {"boss", "staffer"})
        for s in data["sessions"]:
            self.assertIn("id", s)
            self.assertIn("device", s)
            self.assertIn("ip", s)
            self.assertIsNone(s["location"])
            self.assertIn("user", s)
            self.assertEqual(
                s["is_current"], s["user"]["username"] == "boss")

        r = self._client(t_boss).get("/api/v1/auth/sessions/admin?user=staff")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()["count"], 1)
        self.assertEqual(r.json()["sessions"][0]["user"]["username"], "staffer")

        r = self._client(t_boss).get("/api/v1/auth/sessions/admin?user=zzz-no-match")
        self.assertEqual(r.json()["count"], 0)
        self.assertEqual(r.json()["sessions"], [])

    def test_admin_terminate_any(self):
        t_boss = self._login("boss", UA_WIN_CHROME)
        t_staff = self._login("staffer", UA_LINUX_FF)
        before = self._audit_count("auth.session.terminated", self.boss.id)
        r = self._client(t_boss).delete(
            "/api/v1/auth/sessions/admin/" + hash_token(t_staff))
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()["terminated"], 1)
        self.assertEqual(
            self._audit_count("auth.session.terminated", self.boss.id),
            before + 1)
        self.assertEqual(self._client(t_staff).get("/api/v1/auth/sessions").status_code, 401)
        # boss unaffected
        self.assertEqual(self._client(t_boss).get("/api/v1/auth/me").status_code, 200)

    def test_admin_terminate_user(self):
        t_boss = self._login("boss", UA_WIN_CHROME)
        t_s1 = self._login("staffer", UA_LINUX_FF)
        t_s2 = self._login("staffer", UA_MAC_SAFARI)
        r = self._client(t_boss).post(
            "/api/v1/auth/sessions/admin/terminate-user",
            {"user_id": self.staff.id}, content_type="application/json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()["terminated"], 2)
        self.assertEqual(self._client(t_s1).get("/api/v1/auth/sessions").status_code, 401)
        self.assertEqual(self._client(t_s2).get("/api/v1/auth/sessions").status_code, 401)
        self.assertEqual(self._client(t_boss).get("/api/v1/auth/me").status_code, 200)
        self.assertEqual(
            self._audit_count("auth.session.terminated", self.boss.id), 2)

        # unknown user -> 404; missing user_id -> 400
        r = self._client(t_boss).post(
            "/api/v1/auth/sessions/admin/terminate-user",
            {"user_id": 999999}, content_type="application/json")
        self.assertEqual(r.status_code, 404)
        r = self._client(t_boss).post(
            "/api/v1/auth/sessions/admin/terminate-user",
            {}, content_type="application/json")
        self.assertEqual(r.status_code, 400)

    def test_non_admin_403_on_all_admin_endpoints(self):
        t_boss = self._login("boss", UA_WIN_CHROME)
        t_staff = self._login("staffer", UA_LINUX_FF)
        c = self._client(t_staff)
        self.assertEqual(c.get("/api/v1/auth/sessions/admin").status_code, 403)
        self.assertEqual(
            c.delete("/api/v1/auth/sessions/admin/" + hash_token(t_boss)).status_code, 403)
        self.assertEqual(
            c.post("/api/v1/auth/sessions/admin/terminate-user",
                   {"user_id": self.boss.id},
                   content_type="application/json").status_code, 403)
        # and the boss session survived the forbidden attempts
        self.assertEqual(self._client(t_boss).get("/api/v1/auth/me").status_code, 200)

    def test_last_active_throttling(self):
        token = self._login("boss", UA_WIN_CHROME)
        row = AdminSessions.objects.get(token_hash=hash_token(token))
        old = timezone.now() - timedelta(minutes=2)
        AdminSessions.objects.filter(id=row.id).update(last_active_at=old)

        # first request: stale (>60s) -> last_active_at refreshes
        r = self._client(token).get("/api/v1/auth/me")
        self.assertEqual(r.status_code, 200)
        fresh = AdminSessions.objects.get(id=row.id).last_active_at
        self.assertGreater(fresh, old)
        self.assertLessEqual(
            (timezone.now() - fresh).total_seconds(), 30)

        # second immediate request: NO last_active_at write at all
        # (only UPDATEs count — the auth lookup SELECTs the row, which
        # legitimately mentions the column)
        with CaptureQueriesContext(connection) as ctx:
            r = self._client(token).get("/api/v1/auth/me")
        self.assertEqual(r.status_code, 200)
        writes = [q["sql"] for q in ctx
                  if q["sql"].strip().upper().startswith("UPDATE")
                  and "last_active_at" in q["sql"].lower()]
        self.assertEqual(writes, [])
        self.assertEqual(
            AdminSessions.objects.get(id=row.id).last_active_at, fresh)

    def test_logout_removes_session(self):
        t1 = self._login("boss", UA_WIN_CHROME)
        t2 = self._login("boss", UA_MAC_SAFARI)
        r = self._client(t1).post("/api/v1/auth/logout", {},
                                  content_type="application/json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(self._client(t1).get("/api/v1/auth/sessions").status_code, 401)
        sessions = self._sessions(t2)
        self.assertEqual(len(sessions), 1)
        self.assertEqual(sessions[0]["id"], hash_token(t2))

    def test_pending_2fa_rows_are_not_listed(self):
        """A row with last_active_at NULL (as the pending-2FA login
        creates) is a live row in the DB but must never appear in the
        sessions list."""
        token = self._login("boss", UA_WIN_CHROME)
        from core.auth_session import generate_token
        AdminSessions.objects.create(
            admin_id=self.boss,
            token_hash=hash_token(generate_token()),
            ip=b"\x7f\x00\x00\x01",
            user_agent=UA_LINUX_FF,
            expires_at=timezone.now() + timedelta(minutes=5),
            last_active_at=None,
        )
        self.assertEqual(AdminSessions.objects.filter(
            admin_id=self.boss).count(), 2)
        sessions = self._sessions(token)
        self.assertEqual(len(sessions), 1)
        self.assertEqual(sessions[0]["id"], hash_token(token))
