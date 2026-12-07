"""DRF serializers for the 2026-11-29 round: email/site settings, service
groups, policy steps, router profiles, identifier-only create, SSO.

No secret field is ever accepted for echo: the SMTP password is write-only
(absent/empty keeps the stored one) and never appears in a response.
"""
from rest_framework import serializers

from core.services_round import CHANNEL_TYPES


class EmailSettingsSerializer(serializers.Serializer):
    smtp_host = serializers.CharField(max_length=255, required=False, allow_blank=True)
    smtp_port = serializers.IntegerField(min_value=1, max_value=65535, required=False)
    smtp_username = serializers.CharField(max_length=255, required=False, allow_blank=True)
    smtp_password = serializers.CharField(max_length=255, required=False, allow_blank=True, write_only=True)
    from_address = serializers.CharField(max_length=190, required=False, allow_blank=True)
    from_name = serializers.CharField(max_length=120, required=False, allow_blank=True)
    use_tls = serializers.BooleanField(required=False)
    use_ssl = serializers.BooleanField(required=False)
    timeout_seconds = serializers.IntegerField(min_value=1, max_value=300, required=False)


class EmailTestSerializer(serializers.Serializer):
    to = serializers.EmailField(required=False, allow_blank=True)


class SiteSettingsSerializer(serializers.Serializer):
    panel_domain = serializers.CharField(max_length=255, required=False, allow_blank=True)
    panel_name_fa = serializers.CharField(max_length=190, required=False, allow_blank=True)
    panel_name_en = serializers.CharField(max_length=190, required=False, allow_blank=True)


class GeneralSettingsSerializer(serializers.Serializer):
    """General tab (GET/POST /settings): only site_name is edited in the
    UI; the rest are display values stored alongside it."""
    site_name = serializers.CharField(max_length=190, required=False, allow_blank=True)
    default_quota_gb = serializers.IntegerField(min_value=0, required=False)
    alert_thresholds = serializers.CharField(max_length=100, required=False, allow_blank=True)
    language = serializers.ChoiceField(choices=("fa", "en"), required=False)
    retention_days = serializers.IntegerField(min_value=0, required=False)
    session_timeout_minutes = serializers.IntegerField(min_value=0, required=False)


class WeatherSettingsSerializer(serializers.Serializer):
    """Default weather location (user, 2026-12-02): the main admin's
    default city + country. A city always carries coordinates — the
    picker only offers geocoding suggestions."""
    city = serializers.CharField(max_length=190)
    country = serializers.CharField(max_length=190, required=False, allow_blank=True, default="")
    latitude = serializers.FloatField(min_value=-90, max_value=90)
    longitude = serializers.FloatField(min_value=-180, max_value=180)


class WeatherProviderSerializer(serializers.Serializer):
    """Weather provider config (user, 2026-12-02). ``api_key`` omitted
    keeps the stored key; an empty string clears it. The key is
    write-only — it never appears in a response."""
    provider = serializers.ChoiceField(
        choices=("open-meteo", "openweathermap", "weatherapi"), required=False)
    api_key = serializers.CharField(required=False, allow_blank=True, allow_null=True)


class ServiceGroupCreateSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=100)
    description = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")
    default_policy_id = serializers.IntegerField(min_value=1, required=False, allow_null=True)
    is_active = serializers.BooleanField(default=True)
    # Round 3 (2026-12-01, traffic basis cascade): the group's explicit
    # basis for member services that inherit from it.
    traffic_basis = serializers.ChoiceField(
        choices=("download", "upload", "both"), required=False, default="both")


class ServiceGroupUpdateSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=100, required=False)
    description = serializers.CharField(max_length=500, required=False, allow_blank=True)
    default_policy_id = serializers.IntegerField(min_value=1, required=False, allow_null=True)
    is_active = serializers.BooleanField(required=False)
    traffic_basis = serializers.ChoiceField(
        choices=("download", "upload", "both"), required=False)


class GroupMemberSerializer(serializers.Serializer):
    service_id = serializers.CharField(max_length=36)


class PolicyStepCreateSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=("suspend", "notify", "shell", "throttle"))
    step_order = serializers.IntegerField(min_value=1, required=False)
    channel = serializers.ChoiceField(choices=CHANNEL_TYPES, required=False, allow_null=True)
    template_version_id = serializers.IntegerField(min_value=1, required=False, allow_null=True)
    params = serializers.DictField(required=False)
    is_active = serializers.BooleanField(default=True)


class PolicyStepUpdateSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(
        choices=("suspend", "notify", "shell", "throttle"), required=False)
    step_order = serializers.IntegerField(min_value=1, required=False)
    channel = serializers.ChoiceField(choices=CHANNEL_TYPES, required=False, allow_null=True)
    template_version_id = serializers.IntegerField(min_value=1, required=False, allow_null=True)
    params = serializers.DictField(required=False, allow_null=True)
    is_active = serializers.BooleanField(required=False)


class RouterDeviceCreateSerializer(serializers.Serializer):
    name = serializers.RegexField(r"^[A-Za-z0-9][A-Za-z0-9_.-]{1,99}$")
    mgmt_ip = serializers.CharField(max_length=45)
    mgmt_port = serializers.IntegerField(min_value=1, max_value=65535, default=22)
    # Device role (router / switch / firewall / ilo / monitor), picked
    # from a dropdown in the panel (user, 2026-12-01). This is the
    # device's category — NOT device_type, which is the OS family
    # ('cisco_ios') the command templates match on.
    role = serializers.ChoiceField(
        choices=("router", "switch", "firewall", "ilo", "monitor"), default="router")
    ios_version = serializers.CharField(max_length=40, required=False, allow_blank=True)
    is_active = serializers.BooleanField(default=True)
    model = serializers.CharField(max_length=100, required=False, allow_blank=True)
    netflow_version = serializers.ChoiceField(
        choices=("v5", "v9", "ipfix"), required=False)
    export_destination = serializers.CharField(max_length=255, required=False, allow_blank=True)
    sampling_rate = serializers.IntegerField(min_value=1, required=False)
    ssh_username_ref = serializers.CharField(max_length=120, required=False, allow_blank=True)
    ssh_key_ref = serializers.CharField(max_length=120, required=False, allow_blank=True)
    # Round 3 (user, 2026-12-01): a device is reached over SSH, so the
    # create form collects the connection info — username + password.
    # Stored ENCRYPTED in device_credentials (AES-256-GCM, see
    # services_round.device_create_router); the password is write-only
    # and never appears in any response. The *_ref fields above stay
    # as vault references for key-based auth; they are NOT secrets.
    ssh_username = serializers.CharField(max_length=64, required=False, allow_blank=True)
    ssh_password = serializers.CharField(max_length=256, required=False, allow_blank=True, write_only=True)
    # Round 3: the NfSen server this device reads its traffic from.
    nfsen_source_id = serializers.UUIDField(required=False, allow_null=True)
    notes = serializers.CharField(max_length=500, required=False, allow_blank=True)


class RouterProfileSerializer(serializers.Serializer):
    model = serializers.CharField(max_length=100, required=False, allow_blank=True)
    netflow_version = serializers.ChoiceField(
        choices=("v5", "v9", "ipfix"), required=False)
    export_destination = serializers.CharField(max_length=255, required=False, allow_blank=True)
    sampling_rate = serializers.IntegerField(min_value=1, required=False)
    ssh_username_ref = serializers.CharField(max_length=120, required=False, allow_blank=True)
    ssh_key_ref = serializers.CharField(max_length=120, required=False, allow_blank=True)
    notes = serializers.CharField(max_length=500, required=False, allow_blank=True)


class IdentifierCreateSerializer(serializers.Serializer):
    whmcs_service_id = serializers.IntegerField(min_value=1)
    whmcs_client_id = serializers.IntegerField(min_value=1)
