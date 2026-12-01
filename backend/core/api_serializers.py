"""Serializers for the auth endpoints. Responses never echo secrets or codes."""
import re

from rest_framework import serializers

IDENT_RE = re.compile(r"^[\w.@+-]{1,190}$")


class LoginRequestSerializer(serializers.Serializer):
    identifier = serializers.CharField(max_length=190)
    password = serializers.CharField(write_only=True, trim_whitespace=False)
    # Captcha (GAP 2): optional at the serializer level — the view
    # enforces them only when captcha is enabled in settings, so
    # existing clients keep working while it is off.
    captcha_challenge_id = serializers.CharField(
        max_length=64, required=False, allow_blank=True)
    captcha_answer = serializers.CharField(
        max_length=32, required=False, allow_blank=True)
    captcha_token = serializers.CharField(
        max_length=2048, required=False, allow_blank=True)

    def validate_identifier(self, v):
        if not IDENT_RE.match(v):
            raise serializers.ValidationError("invalid identifier format")
        return v


class Pending2FASerializer(serializers.Serializer):
    # response of a login that needs the TOTP step
    status = serializers.ChoiceField(choices=["pending_2fa"])
    pending_token = serializers.CharField()


class TokenResponseSerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=["ok", "pending_2fa", "invalid", "locked"])
    token = serializers.CharField(required=False)
    pending_token = serializers.CharField(required=False)
    detail = serializers.CharField(required=False)


class Verify2FARequestSerializer(serializers.Serializer):
    """Used by the setup-confirm flow: only the 6-digit code is required."""
    code = serializers.RegexField(r"^\d{6}$", max_length=6, min_length=6)


class Login2FARequestSerializer(serializers.Serializer):
    """Used by /2fa/login-verify: pending token + code or recovery code."""
    pending_token = serializers.CharField(write_only=True)
    code = serializers.RegexField(r"^\d{6}$", max_length=6, min_length=6, required=False)
    recovery_code = serializers.CharField(max_length=16, required=False, write_only=True)


class RecoveryCodeRequestSerializer(serializers.Serializer):
    pending_token = serializers.CharField(write_only=True)
    recovery_code = serializers.CharField(max_length=16)


def validate_new_password_value(v):
    """The existing password policy (also the change-password rule):
    at least 12 characters, mixing letters and digits."""
    if len(v) < 12:
        raise serializers.ValidationError("password must be at least 12 characters")
    if v.isdigit() or v.isalpha():
        raise serializers.ValidationError("password must mix letters and digits")
    return v


class ChangePasswordRequestSerializer(serializers.Serializer):
    current_password = serializers.CharField(write_only=True, trim_whitespace=False)
    new_password = serializers.CharField(write_only=True, trim_whitespace=False, min_length=12)

    def validate_new_password(self, v):
        return validate_new_password_value(v)


class ForgotPasswordRequestSerializer(serializers.Serializer):
    email = serializers.EmailField(max_length=190)


class ResetPasswordRequestSerializer(serializers.Serializer):
    token = serializers.CharField(max_length=128)
    new_password = serializers.CharField(write_only=True, trim_whitespace=False, min_length=12)

    def validate_new_password(self, v):
        return validate_new_password_value(v)


class SecuritySettingsSerializer(serializers.Serializer):
    """Admin-configurable brute-force policy: how many wrong passwords
    trigger a ban, and how long the ban lasts (minutes)."""
    max_failures = serializers.IntegerField(min_value=1, max_value=100)
    lock_minutes = serializers.IntegerField(min_value=1, max_value=1440)


class UnbanRequestSerializer(serializers.Serializer):
    ip = serializers.CharField(max_length=45)


class AdminMeSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    username = serializers.CharField()
    email = serializers.CharField()
    full_name = serializers.CharField()
    totp_enabled = serializers.BooleanField()
    roles = serializers.ListField(child=serializers.CharField())
    permissions = serializers.ListField(child=serializers.CharField())


class AdminCreateSerializer(serializers.Serializer):
    username = serializers.RegexField(r"^[a-zA-Z0-9_.-]{3,64}$")
    email = serializers.EmailField(max_length=190)
    full_name = serializers.CharField(max_length=120)
    password = serializers.CharField(write_only=True, trim_whitespace=False, min_length=12)
    role_codes = serializers.ListField(child=serializers.RegexField(r"^[a-z_]{2,64}$"))
    is_active = serializers.BooleanField(default=True)


class AdminUpdateSerializer(serializers.Serializer):
    email = serializers.EmailField(max_length=190, required=False)
    full_name = serializers.CharField(max_length=120, required=False)
    role_codes = serializers.ListField(child=serializers.RegexField(r"^[a-z_]{2,64}$"), required=False)


class AdminOutSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    username = serializers.CharField()
    email = serializers.CharField()
    full_name = serializers.CharField()
    is_active = serializers.BooleanField()
    totp_enabled = serializers.BooleanField()
    last_login_at = serializers.DateTimeField()
    roles = serializers.ListField(child=serializers.CharField())
