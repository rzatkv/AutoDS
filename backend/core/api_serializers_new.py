"""DRF serializers for the 2026-11-30 combined round (core.api_views_new).

Secret fields (bot tokens, API keys, webhook secrets, OAuth secrets) are
write-only: they are accepted on PUT and never appear in any response.
"""
from rest_framework import serializers


class SentNotificationsQuerySerializer(serializers.Serializer):
    service_id = serializers.CharField(required=False, allow_null=True)
    channel = serializers.ChoiceField(choices=("email", "sms"), required=False)
    status = serializers.CharField(max_length=20, required=False)
    # Round 3 (§3): filter by type and by customer.
    type = serializers.CharField(max_length=40, required=False)
    customer = serializers.CharField(max_length=190, required=False)
    from_ = serializers.DateTimeField(required=False, allow_null=True)
    to_ = serializers.DateTimeField(required=False, allow_null=True)


class DeviceShellsQuerySerializer(serializers.Serializer):
    action = serializers.CharField(max_length=40, required=False)


class RoleCreateSerializer(serializers.Serializer):
    code = serializers.RegexField(r"^[a-z][a-z0-9_]{1,39}$", max_length=40)
    name_en = serializers.CharField(max_length=80, required=False)
    name_fa = serializers.CharField(max_length=80, required=False)
    permissions = serializers.ListField(
        child=serializers.CharField(max_length=60), required=False, default=list)


class RoleUpdateSerializer(serializers.Serializer):
    name_en = serializers.CharField(max_length=80, required=False)
    name_fa = serializers.CharField(max_length=80, required=False)
    permissions = serializers.ListField(
        child=serializers.CharField(max_length=60), required=False)


class TelegramSettingsSerializer(serializers.Serializer):
    enabled = serializers.BooleanField(required=False)
    chat_id = serializers.CharField(max_length=64, required=False, allow_blank=True)
    bot_token = serializers.CharField(required=False, allow_blank=True, write_only=True)


class SmsSettingsSerializer(serializers.Serializer):
    enabled = serializers.BooleanField(required=False)
    provider = serializers.CharField(max_length=40, required=False, allow_blank=True)
    sender = serializers.CharField(max_length=40, required=False, allow_blank=True)
    api_key = serializers.CharField(required=False, allow_blank=True, write_only=True)


class WebhookSettingsSerializer(serializers.Serializer):
    enabled = serializers.BooleanField(required=False)
    url = serializers.CharField(max_length=500, required=False, allow_blank=True)
    events = serializers.ListField(child=serializers.CharField(max_length=60),
                                   required=False)
    secret = serializers.CharField(required=False, allow_blank=True, write_only=True)


class SocialLoginSettingsSerializer(serializers.Serializer):
    telegram_enabled = serializers.BooleanField(required=False)
    telegram_bot_username = serializers.CharField(max_length=64, required=False, allow_blank=True)
    telegram_bot_token = serializers.CharField(required=False, allow_blank=True, write_only=True)
    google_enabled = serializers.BooleanField(required=False)
    google_client_id = serializers.CharField(max_length=190, required=False, allow_blank=True)
    google_client_secret = serializers.CharField(required=False, allow_blank=True, write_only=True)


class CaptchaSettingsSerializer(serializers.Serializer):
    enabled = serializers.BooleanField(required=False)
    provider = serializers.ChoiceField(
        choices=("custom", "recaptcha_v2", "recaptcha_v3", "off"), required=False)
    recaptcha_site_key = serializers.CharField(max_length=190, required=False, allow_blank=True)
    recaptcha_secret = serializers.CharField(required=False, allow_blank=True, write_only=True)
    custom_models = serializers.ListField(
        child=serializers.CharField(max_length=60), required=False)


class WidgetSettingsSerializer(serializers.Serializer):
    rows_visible = serializers.IntegerField(min_value=1, max_value=20, required=False)


class LanguageCreateSerializer(serializers.Serializer):
    code = serializers.RegexField(r"^[a-z]{2,10}(-[A-Z]{2})?$", max_length=10)
    name = serializers.CharField(max_length=80)
    direction = serializers.ChoiceField(choices=("rtl", "ltr"))
    strings = serializers.DictField(required=False, default=dict)


class LanguageUpdateSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=80, required=False)
    direction = serializers.ChoiceField(choices=("rtl", "ltr"), required=False)
    strings = serializers.DictField(required=False)
    is_active = serializers.BooleanField(required=False)


class PreferencesSerializer(serializers.Serializer):
    theme_mode = serializers.ChoiceField(choices=("light", "dark", "auto"))
    theme_preset = serializers.CharField(max_length=40)
    theme_custom = serializers.DictField(required=False, default=dict)
    # Header calendar popover (user, 2026-11-30): optional, default jalali.
    calendar_system = serializers.ChoiceField(
        choices=("jalali", "gregorian", "hijri"), required=False)
    # Animation settings (user, 2026-12-04): optional dict of
    # part-id -> bool; validated in services_new.update_preferences
    # (unknown key or non-bool -> 400). Old clients omit it.
    animation_parts = serializers.DictField(required=False, default=dict)
    # Animation scope (user, 2026-12-06): "global" | "per_admin";
    # only a settings.manage admin may change it (enforced in
    # services_new.update_preferences — 403 otherwise). Old clients
    # omit it; absent means "keep the current scope".
    animation_scope = serializers.ChoiceField(
        choices=("global", "per_admin"), required=False)
    # Weather location (user, 2026-12-02): optional per-admin city;
    # null/empty clears it (falls back to the Settings default).
    weather_city = serializers.CharField(
        max_length=190, required=False, allow_blank=True, allow_null=True)
    weather_country = serializers.CharField(
        max_length=190, required=False, allow_blank=True, allow_null=True)
    weather_latitude = serializers.FloatField(required=False, allow_null=True)
    weather_longitude = serializers.FloatField(required=False, allow_null=True)


class ConnectedAccountLinkSerializer(serializers.Serializer):
    handle = serializers.CharField(max_length=190, required=False, allow_blank=True)
