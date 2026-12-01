"""Tests for the 2026-11-30 fix round: GAP 1 social login + GAP 2 captcha
enforcement on the login flow.

No test contacts Telegram, Google, or reCAPTCHA over the network:
Telegram is verified with a locally computed HMAC, Google/reCAPTCHA
go through the monkeypatch points in core.auth_social_captcha.
"""
import hashlib
import hmac
import time
from unittest import mock

from core.tests.helpers import (
    ensure_test_env,
    make_admin,
)

ensure_test_env()

from django.test import TestCase

from core.crypto import encrypt
from core.models import (
    CaptchaSettings,
    ConnectedAccount,
    SocialLoginSettings,
)
from core.rate_limit import reset_rate_limits

BOT_TOKEN = "123456:TEST-BOT-TOKEN"
GOOGLE_SECRET = "google-client-secret"
GITHUB_SECRET = "github-client-secret"


def _telegram_payload(bot_token, telegram_id=987654321, username="demo-admin"):
    auth_date = int(time.time())
    fields = {
        "id": str(telegram_id),
        "first_name": "Demo",
        "username": username,
        "auth_date": str(auth_date),
    }
    check_string = "\n".join(f"{k}={fields[k]}" for k in sorted(fields))
    secret_key = hashlib.sha256(bot_token.encode("utf-8")).digest()
    fields["hash"] = hmac.new(
        secret_key, check_string.encode("utf-8"), hashlib.sha256
    ).hexdigest()
    return fields


class BaseSocialCaptcha(TestCase):
    PASSWORD = "CorrectPass1234"

    def setUp(self):
        reset_rate_limits()
        self.admin = make_admin(
            "scadmin", password=self.PASSWORD, email="scadmin@autods.test")

    def _login(self, password=None, extra=None, remote_addr=None):
        """POST /auth/login as scadmin with the known password."""
        body = {"identifier": "scadmin", "password": password or self.PASSWORD}
        body.update(extra or {})
        kwargs = {"content_type": "application/json"}
        if remote_addr:
            kwargs["REMOTE_ADDR"] = remote_addr
        return self.client.post("/api/v1/auth/login", body, **kwargs)

    def _enable_telegram(self, link=True):
        cfg, _ = SocialLoginSettings.objects.get_or_create(id=1)
        cfg.telegram_enabled = True
        cfg.telegram_bot_username = "autods_bot"
        cfg.telegram_bot_token_enc = encrypt(BOT_TOKEN.encode("utf-8"))
        cfg.save()
        if link:
            ConnectedAccount.objects.create(
                admin=self.admin, provider="telegram", handle="987654321")

    def _enable_google(self, link=True):
        cfg, _ = SocialLoginSettings.objects.get_or_create(id=1)
        cfg.google_enabled = True
        cfg.google_client_id = "google-client-id.apps.googleusercontent.com"
        cfg.google_client_secret_enc = encrypt(GOOGLE_SECRET.encode("utf-8"))
        cfg.save()
        if link:
            ConnectedAccount.objects.create(
                admin=self.admin, provider="google", handle="google-sub-123")

    def _enable_github(self, link=True):
        cfg, _ = SocialLoginSettings.objects.get_or_create(id=1)
        cfg.github_enabled = True
        cfg.github_client_id = "Iv1.github-client-id"
        cfg.github_client_secret_enc = encrypt(GITHUB_SECRET.encode("utf-8"))
        cfg.save()
        if link:
            ConnectedAccount.objects.create(
                admin=self.admin, provider="github", handle="424242")

    def _enable_custom_captcha(self, model="math"):
        cfg, _ = CaptchaSettings.objects.get_or_create(id=1)
        cfg.enabled = True
        cfg.provider = "custom"
        cfg.custom_models = [model]
        cfg.save()
        return cfg

    def _disable_captcha(self):
        # Captcha is ON by default since the 2026-12-01 price-removal
        # round (migration 0014); tests that verify the disabled path
        # must turn it off explicitly instead of assuming the default.
        cfg, _ = CaptchaSettings.objects.get_or_create(id=1)
        cfg.enabled = False
        cfg.provider = "off"
        cfg.save()
        return cfg

    def _challenge(self):
        resp = self.client.post(
            "/api/v1/auth/captcha/challenge", {},
            content_type="application/json")
        self.assertEqual(resp.status_code, 200, resp.content)
        return resp.json()

    def _solve(self, challenge):
        """Solve a minted challenge via the module's own store (the
        answer never leaves the server in a real flow)."""
        from core import auth_social_captcha as sc

        with sc._challenges_lock:
            answer = sc._challenges[challenge["challenge_id"]][0]
        return answer


class SocialConfigTests(BaseSocialCaptcha):
    def test_public_social_config_never_returns_secrets(self):
        self._enable_telegram()
        self._enable_google()
        self._enable_github()
        resp = self.client.get("/api/v1/auth/social-config")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertTrue(data["telegram_enabled"])
        self.assertTrue(data["telegram_configured"])
        self.assertTrue(data["google_enabled"])
        self.assertTrue(data["google_configured"])
        self.assertTrue(data["github_enabled"])
        self.assertTrue(data["github_configured"])
        self.assertEqual(data["telegram_bot_username"], "autods_bot")
        self.assertEqual(
            data["google_client_id"],
            "google-client-id.apps.googleusercontent.com")
        self.assertEqual(data["github_client_id"], "Iv1.github-client-id")
        blob = resp.content.decode()
        self.assertNotIn(BOT_TOKEN, blob)
        self.assertNotIn(GOOGLE_SECRET, blob)
        self.assertNotIn(GITHUB_SECRET, blob)

    def test_public_social_config_unconfigured(self):
        resp = self.client.get("/api/v1/auth/social-config")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertFalse(data["telegram_enabled"])
        self.assertFalse(data["google_enabled"])
        self.assertFalse(data["github_enabled"])
        self.assertFalse(data["telegram_configured"])
        self.assertFalse(data["google_configured"])
        self.assertFalse(data["github_configured"])

    def test_public_captcha_config_never_returns_secret(self):
        cfg, _ = CaptchaSettings.objects.get_or_create(id=1)
        cfg.enabled = True
        cfg.provider = "recaptcha_v2"
        cfg.recaptcha_site_key = "site-key-123"
        cfg.recaptcha_secret_enc = encrypt(b"recaptcha-secret")
        cfg.save()
        resp = self.client.get("/api/v1/auth/captcha/config")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertTrue(data["enabled"])
        self.assertEqual(data["provider"], "recaptcha_v2")
        self.assertEqual(data["site_key"], "site-key-123")
        self.assertTrue(data["secret_configured"])
        self.assertNotIn("recaptcha-secret", resp.content.decode())


class TelegramLoginTests(BaseSocialCaptcha):
    def test_telegram_login_linked_admin(self):
        self._enable_telegram()
        resp = self.client.post(
            "/api/v1/auth/social/telegram",
            _telegram_payload(BOT_TOKEN), content_type="application/json")
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json()["status"], "ok")
        self.assertIn("token", resp.json())

    def test_telegram_login_bad_hash_rejected(self):
        self._enable_telegram()
        payload = _telegram_payload(BOT_TOKEN)
        payload["hash"] = "0" * 64
        resp = self.client.post(
            "/api/v1/auth/social/telegram",
            payload, content_type="application/json")
        self.assertEqual(resp.status_code, 401)

    def test_telegram_login_unlinked_id_rejected(self):
        self._enable_telegram(link=False)
        resp = self.client.post(
            "/api/v1/auth/social/telegram",
            _telegram_payload(BOT_TOKEN), content_type="application/json")
        self.assertEqual(resp.status_code, 401)

    def test_telegram_login_stale_auth_date_rejected(self):
        self._enable_telegram()
        payload = _telegram_payload(BOT_TOKEN)
        old = int(time.time()) - 25 * 3600
        fields = {"id": "987654321", "first_name": "Demo",
                  "username": "demo-admin", "auth_date": str(old)}
        check_string = "\n".join(f"{k}={fields[k]}" for k in sorted(fields))
        secret_key = hashlib.sha256(BOT_TOKEN.encode("utf-8")).digest()
        fields["hash"] = hmac.new(
            secret_key, check_string.encode("utf-8"), hashlib.sha256).hexdigest()
        resp = self.client.post(
            "/api/v1/auth/social/telegram",
            fields, content_type="application/json")
        self.assertEqual(resp.status_code, 401)

    def test_telegram_login_not_configured(self):
        resp = self.client.post(
            "/api/v1/auth/social/telegram",
            _telegram_payload(BOT_TOKEN), content_type="application/json")
        self.assertEqual(resp.status_code, 400)

    def test_telegram_login_2fa_admin_gets_pending_token(self):
        self._enable_telegram()
        from core.totp import generate_secret, store_secret

        self.admin.totp_secret_enc = store_secret(generate_secret())
        self.admin.totp_enabled = True
        self.admin.save(update_fields=["totp_secret_enc", "totp_enabled"])
        resp = self.client.post(
            "/api/v1/auth/social/telegram",
            _telegram_payload(BOT_TOKEN), content_type="application/json")
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json()["status"], "pending_2fa")
        self.assertIn("pending_token", resp.json())
        self.assertNotIn("token", resp.json())


class GoogleLoginTests(BaseSocialCaptcha):
    def test_google_login_linked_admin(self):
        self._enable_google()
        with mock.patch(
            "core.auth_social_captcha.exchange_google_code",
            return_value={"sub": "google-sub-123", "email": "someone-else@example.com"},
        ):
            resp = self.client.post(
                "/api/v1/auth/social/google",
                {"code": "auth-code", "redirect_uri": "https://panel.example/cb"},
                content_type="application/json")
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json()["status"], "ok")
        self.assertIn("token", resp.json())

    def test_google_login_matches_by_sub_not_email(self):
        """An attacker Google account with the admin's email but a
        different sub must NOT log in (LMP v3.0.14 rule)."""
        self._enable_google()
        with mock.patch(
            "core.auth_social_captcha.exchange_google_code",
            return_value={"sub": "google-sub-999", "email": "scadmin@autods.test"},
        ):
            resp = self.client.post(
                "/api/v1/auth/social/google",
                {"code": "auth-code", "redirect_uri": "https://panel.example/cb"},
                content_type="application/json")
        self.assertEqual(resp.status_code, 401)

    def test_google_login_id_token_flow(self):
        """GIS button flow: an ID token verified against the client id
        signs in the linked admin; a token for another client does not."""
        self._enable_google()
        with mock.patch(
            "core.auth_social_captcha.verify_google_id_token",
            return_value={"sub": "google-sub-123", "aud": "google-client-id.apps.googleusercontent.com"},
        ):
            resp = self.client.post(
                "/api/v1/auth/social/google",
                {"id_token": "gis-id-token"},
                content_type="application/json")
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json()["status"], "ok")
        with mock.patch(
            "core.auth_social_captcha.verify_google_id_token",
            side_effect=ValueError("Google login failed: invalid ID token"),
        ):
            resp = self.client.post(
                "/api/v1/auth/social/google",
                {"id_token": "forged-token"},
                content_type="application/json")
        self.assertEqual(resp.status_code, 401)

    def test_google_login_exchange_failure_rejected(self):
        self._enable_google()
        with mock.patch(
            "core.auth_social_captcha.exchange_google_code",
            side_effect=ValueError("Google login failed: bad code"),
        ):
            resp = self.client.post(
                "/api/v1/auth/social/google",
                {"code": "bad", "redirect_uri": "https://panel.example/cb"},
                content_type="application/json")
        self.assertEqual(resp.status_code, 401)

    def test_google_login_not_configured(self):
        resp = self.client.post(
            "/api/v1/auth/social/google",
            {"code": "x", "redirect_uri": "https://panel.example/cb"},
            content_type="application/json")
        self.assertEqual(resp.status_code, 400)


class GitHubLoginTests(BaseSocialCaptcha):
    def test_github_login_linked_admin(self):
        self._enable_github()
        with mock.patch(
            "core.auth_social_captcha.exchange_github_code",
            return_value=({"id": 424242, "login": "demo-admin"}, "someone-else@example.com"),
        ):
            resp = self.client.post(
                "/api/v1/auth/social/github",
                {"code": "auth-code", "redirect_uri": "https://panel.example/"},
                content_type="application/json")
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json()["status"], "ok")
        self.assertIn("token", resp.json())

    def test_github_login_matches_by_id_not_email(self):
        """A GitHub account with the admin's email but a different user
        id must NOT log in (LMP v3.0.14 rule)."""
        self._enable_github()
        with mock.patch(
            "core.auth_social_captcha.exchange_github_code",
            return_value=({"id": 999999, "login": "attacker"}, "scadmin@autods.test"),
        ):
            resp = self.client.post(
                "/api/v1/auth/social/github",
                {"code": "auth-code", "redirect_uri": "https://panel.example/"},
                content_type="application/json")
        self.assertEqual(resp.status_code, 401)

    def test_github_login_exchange_failure_rejected(self):
        self._enable_github()
        with mock.patch(
            "core.auth_social_captcha.exchange_github_code",
            side_effect=ValueError("GitHub login failed: bad code"),
        ):
            resp = self.client.post(
                "/api/v1/auth/social/github",
                {"code": "bad", "redirect_uri": "https://panel.example/"},
                content_type="application/json")
        self.assertEqual(resp.status_code, 401)

    def test_github_login_missing_code_rejected(self):
        self._enable_github()
        resp = self.client.post(
            "/api/v1/auth/social/github",
            {"code": "", "redirect_uri": "https://panel.example/"},
            content_type="application/json")
        self.assertEqual(resp.status_code, 400)

    def test_github_login_not_configured(self):
        resp = self.client.post(
            "/api/v1/auth/social/github",
            {"code": "x", "redirect_uri": "https://panel.example/"},
            content_type="application/json")
        self.assertEqual(resp.status_code, 400)


class CaptchaLoginTests(BaseSocialCaptcha):
    def test_login_without_captcha_when_disabled(self):
        self._disable_captcha()
        resp = self._login()
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json()["status"], "ok")

    def test_challenge_endpoint_rejects_when_custom_off(self):
        self._disable_captcha()
        resp = self.client.post(
            "/api/v1/auth/captcha/challenge", {},
            content_type="application/json")
        self.assertEqual(resp.status_code, 400)

    def test_login_refused_without_captcha_when_enabled(self):
        self._enable_custom_captcha()
        resp = self._login()
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.json()["detail"], "captcha required")

    def test_login_refused_with_wrong_captcha_answer(self):
        self._enable_custom_captcha()
        challenge = self._challenge()
        resp = self._login(extra={
            "captcha_challenge_id": challenge["challenge_id"],
            "captcha_answer": "definitely-wrong"})
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.json()["detail"], "captcha failed")

    def test_login_ok_with_correct_captcha_answer(self):
        self._enable_custom_captcha()
        challenge = self._challenge()
        resp = self._login(extra={
            "captcha_challenge_id": challenge["challenge_id"],
            "captcha_answer": self._solve(challenge)})
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json()["status"], "ok")

    def test_challenge_is_single_use(self):
        self._enable_custom_captcha()
        challenge = self._challenge()
        answer = self._solve(challenge)
        extra = {"captcha_challenge_id": challenge["challenge_id"],
                 "captcha_answer": answer}
        first = self._login(password="WrongPass1234", extra=extra)
        self.assertEqual(first.status_code, 401)  # captcha passed, password wrong
        second = self._login(password="WrongPass1234", extra=extra)
        self.assertEqual(second.status_code, 400)
        self.assertEqual(second.json()["detail"], "captcha failed")

    def test_bruteforce_still_locks_with_captcha_enabled(self):
        """Five bad passwords (each with a fresh valid captcha) lock
        the account — captcha must not become a brute-force bypass."""
        self._enable_custom_captcha()
        for _ in range(5):
            challenge = self._challenge()
            resp = self._login(password="WrongPass1234", extra={
                "captcha_challenge_id": challenge["challenge_id"],
                "captcha_answer": self._solve(challenge)})
            self.assertIn(resp.status_code, (401, 423))
        # Same IP: the 5 failures also banned the IP, so the next
        # attempt (even with the right password + valid captcha) is
        # 429, not 423 — exactly like the password-only flow.
        challenge = self._challenge()
        resp = self._login(extra={
            "captcha_challenge_id": challenge["challenge_id"],
            "captcha_answer": self._solve(challenge)})
        self.assertEqual(resp.status_code, 429)
        self.assertEqual(resp.json()["status"], "banned")
        # A different IP is not banned — but the account itself is locked.
        challenge = self._challenge()
        resp = self._login(
            extra={"captcha_challenge_id": challenge["challenge_id"],
                   "captcha_answer": self._solve(challenge)},
            remote_addr="203.0.113.7")
        self.assertEqual(resp.status_code, 423)
        self.assertEqual(resp.json()["status"], "locked")

    def test_bruteforce_still_locks_with_captcha_disabled(self):
        self._disable_captcha()
        for _ in range(5):
            resp = self._login(password="WrongPass1234")
            self.assertIn(resp.status_code, (401, 423))
        resp = self._login()
        self.assertEqual(resp.status_code, 429)
        self.assertEqual(resp.json()["status"], "banned")
        resp = self._login(remote_addr="203.0.113.7")
        self.assertEqual(resp.status_code, 423)
        self.assertEqual(resp.json()["status"], "locked")

    def test_recaptcha_login_verified_and_fail_closed(self):
        cfg, _ = CaptchaSettings.objects.get_or_create(id=1)
        cfg.enabled = True
        cfg.provider = "recaptcha_v2"
        cfg.recaptcha_site_key = "site-key"
        cfg.recaptcha_secret_enc = encrypt(b"recaptcha-secret")
        cfg.save()
        # No token at all.
        resp = self._login()
        self.assertEqual(resp.status_code, 400)
        # Provider says no.
        with mock.patch(
            "core.auth_social_captcha.verify_recaptcha",
            return_value={"success": False},
        ):
            resp = self._login(extra={"captcha_token": "bad-token"})
        self.assertEqual(resp.status_code, 400)
        # Provider says yes.
        with mock.patch(
            "core.auth_social_captcha.verify_recaptcha",
            return_value={"success": True, "score": 0.9},
        ):
            resp = self._login(extra={"captcha_token": "good-token"})
        self.assertEqual(resp.status_code, 200, resp.content)
        # Network failure fails closed.
        with mock.patch(
            "core.auth_social_captcha.verify_recaptcha",
            side_effect=ValueError("reCAPTCHA verification is unavailable"),
        ):
            resp = self._login(extra={"captcha_token": "good-token"})
        self.assertEqual(resp.status_code, 400)

    def test_recaptcha_v3_low_score_rejected(self):
        cfg, _ = CaptchaSettings.objects.get_or_create(id=1)
        cfg.enabled = True
        cfg.provider = "recaptcha_v3"
        cfg.recaptcha_site_key = "site-key"
        cfg.recaptcha_secret_enc = encrypt(b"recaptcha-secret")
        cfg.save()
        with mock.patch(
            "core.auth_social_captcha.verify_recaptcha",
            return_value={"success": True, "score": 0.1},
        ):
            resp = self._login(extra={"captcha_token": "low-score-token"})
        self.assertEqual(resp.status_code, 400)
