"""Round services: email/site settings, service groups, policy steps,
router profiles, customers (read-only), identifier-only create.

No function in this module opens SSH, HTTP, or any real network connection
except ``send_email`` (SMTP to the admin-configured host) and the Django
SMTP backend it builds at runtime. Demo/mock behaviour is unchanged:
when SMTP is not configured, reset links keep the demo surfacing and
notifications stay Mock.
"""
import ipaddress
import re
import socket
import uuid
from datetime import timedelta
from urllib.parse import urlparse

from django.core.exceptions import ImproperlyConfigured
from django.core.mail import EmailMessage, get_connection
from django.core.validators import validate_email
from django.db import transaction
from django.utils import timezone

from core.crypto import decrypt, encrypt
from core.models import (
    EmailSettings,
    PolicyStep,
    RouterProfile,
    ServiceGroup,
    ServiceGroupMember,
    SiteSettings,
)
from core.models_generated import (
    CommandTemplateVersions,
    CustomerIndividualProfiles,
    Customers,
    Devices,
    NetworkPolicies,
    Services,
    Settings,
)
from core.phase3_engine import mask_secrets
from core.phase3_services import Phase3Error, log_system, policy_resolve, policy_view
from core.services_common import _audit, ip_str, used_bytes_for_service_id, uuid_bytes, uuid_str
from core.services_services import (
    device_to_dict,
    get_device_by_uuid,
    get_service_by_uuid,
    service_to_dict,
)

CHANNEL_TYPES = ("email", "sms", "telegram", "webhook")
DEMO_PANEL_URL = "https://rzatkv.github.io/AutoDS/"

# Built-in panel display name (round 3, 2026-12-01): the product's display
# name is «سامانه پایش ترافیک AutoDS» in Persian and "AutoDS Traffic
# Monitoring System" in English. An admin can override both via Settings;
# an empty stored value falls back to these defaults. Resolution rule
# (user, 2026-12-01 ~12:02): fa locale shows the fa name; ANY other
# locale shows the en name.
DEFAULT_PANEL_NAME_FA = "سامانه پایش ترافیک AutoDS"
DEFAULT_PANEL_NAME_EN = "AutoDS Traffic Monitoring System"


def resolve_panel_name(panel_name_fa, panel_name_en, lang):
    """Resolve the displayed panel name for a locale: the fa name only
    when the UI language is Persian, the en name for every other locale.
    Empty/blank stored values fall back to the built-in defaults."""
    if lang == "fa":
        return (panel_name_fa or "").strip() or DEFAULT_PANEL_NAME_FA
    return (panel_name_en or "").strip() or DEFAULT_PANEL_NAME_EN


class RoundError(ValueError):
    """Business-rule violation raised by round services; views map it to
    400/404/409. ``status`` is the HTTP status to return."""

    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def _now():
    return timezone.now()


# _jsonable / _audit now live once in services_common (shared with
# phase3_services and phase6_services); imported below.
# ---------------------------------------------------------------------------
# Email + site settings (singletons id=1)
# ---------------------------------------------------------------------------

def get_email_settings():
    """SMTP settings singleton; empty smtp_host means "not configured"."""
    obj, _ = EmailSettings.objects.get_or_create(id=1, defaults={})
    return obj


def get_site_settings():
    """Panel-domain singleton; empty panel_domain means "derive from the
    request host"."""
    obj, _ = SiteSettings.objects.get_or_create(id=1, defaults={})
    return obj


def email_settings_out(cfg):
    """Public view: the password is never returned — only whether one is set."""
    return {
        "smtp_host": cfg.smtp_host,
        "smtp_port": cfg.smtp_port,
        "smtp_username": cfg.smtp_username,
        "smtp_password_set": bool(cfg.smtp_password_enc),
        "from_address": cfg.from_address,
        "from_name": cfg.from_name,
        "use_tls": bool(cfg.use_tls),
        "use_ssl": bool(cfg.use_ssl),
        "timeout_seconds": cfg.timeout_seconds,
        "configured": bool(cfg.smtp_host and cfg.from_address),
        "updated_at": cfg.updated_at,
    }


def site_settings_out(cfg):
    """Stored values as-is: empty panel names mean "use the built-in
    default" (resolved by panel_name_out / resolve_panel_name)."""
    return {
        "panel_domain": cfg.panel_domain,
        "panel_name_fa": cfg.panel_name_fa,
        "panel_name_en": cfg.panel_name_en,
        "updated_at": cfg.updated_at,
    }


def weather_settings_out(cfg):
    """Default weather location (user, 2026-12-02): the main admin's
    default city + country, Tehran when nothing was ever set (the
    model defaults carry Tehran)."""
    return {
        "city": cfg.weather_city,
        "country": cfg.weather_country,
        "latitude": cfg.weather_latitude,
        "longitude": cfg.weather_longitude,
    }


def update_weather_settings(data, admin=None):
    """Validate + save the default weather location on the
    site-settings singleton (same pattern as update_site_settings).
    A city always carries coordinates — the picker only offers
    geocoding suggestions, so a missing/out-of-range coordinate is a
    400, never a silent Tehran."""
    from core.services_new import validate_weather_location
    cfg = get_site_settings()
    before = weather_settings_out(cfg)
    city, country, latitude, longitude = validate_weather_location(
        data.get("city"), data.get("country", ""),
        data.get("latitude"), data.get("longitude"))
    if not city:
        raise RoundError("city is required")
    cfg.weather_city = city
    cfg.weather_country = country
    cfg.weather_latitude = latitude
    cfg.weather_longitude = longitude
    if admin is not None:
        cfg.updated_by_id = admin.id
    cfg.save()
    _audit(admin, "settings.weather.updated", "site_settings", cfg.id,
           before=before, after=weather_settings_out(cfg))
    return cfg


# ------------------------------------------------------- weather provider --
# Multi-provider weather (user, 2026-12-02): system-level provider +
# API key. The key is AES-256-GCM encrypted at rest (core.crypto) and
# is NEVER returned in full or logged — only has_key + the last-4
# hint (••••abcd) ever leave the server.

def _weather_api_key(cfg):
    """Decrypt the stored provider key; None when none is stored.
    A decryption failure (e.g. the master key was rotated) returns
    None instead of breaking the Settings page — the admin can simply
    save a new key."""
    if not cfg.weather_api_key_enc:
        return None
    try:
        return decrypt(bytes(cfg.weather_api_key_enc)).decode("utf-8")
    except Exception:
        return None


def weather_provider_out(cfg):
    """Public view: provider + whether a key is stored + its last-4
    hint. The full key never appears here."""
    key = _weather_api_key(cfg)
    return {
        "provider": cfg.weather_provider or "open-meteo",
        "has_key": bool(key),
        "key_hint": ("••••" + key[-4:]) if key else None,
    }


def update_weather_provider(data, admin=None):
    """Validate + save the weather provider. ``api_key`` omitted keeps
    the stored key; an empty string clears it; a new value replaces
    (and re-encrypts) it. Encrypting needs the master key
    (AUTODS_ENCRYPTION_KEY / key file) — without one the save fails
    loudly instead of storing a key in cleartext."""
    from core.weather_providers import WEATHER_PROVIDERS
    cfg = get_site_settings()
    before = weather_provider_out(cfg)
    provider = str(data.get("provider", cfg.weather_provider or "open-meteo")).strip()
    if provider not in WEATHER_PROVIDERS:
        raise RoundError("provider must be open-meteo, openweathermap or weatherapi")
    cfg.weather_provider = provider
    if "api_key" in data:
        raw = data.get("api_key")
        if raw is None or str(raw) == "":
            cfg.weather_api_key_enc = None
        else:
            try:
                cfg.weather_api_key_enc = encrypt(str(raw).encode("utf-8"))
            except ImproperlyConfigured:
                raise RoundError(
                    "encryption key is not configured (AUTODS_ENCRYPTION_KEY); "
                    "cannot store a provider API key", status=500)
    if admin is not None:
        cfg.updated_by_id = admin.id
    cfg.save()
    _audit(admin, "settings.weather.provider.updated", "site_settings", cfg.id,
           before=before, after=weather_provider_out(cfg))
    return cfg


def test_weather_provider(cfg, opener=None):
    """Connection test for the SELECTED provider (no fallback): calls
    it server-side for the configured default city (Tehran when the
    default was never changed) and reports success or the failure
    reason. A keyed provider with no stored key reports invalid-key."""
    from core.weather_providers import WeatherProviderError, fetch_provider_only
    provider = cfg.weather_provider or "open-meteo"
    city = cfg.weather_city or "Tehran"
    try:
        result = fetch_provider_only(
            provider, _weather_api_key(cfg),
            cfg.weather_latitude if cfg.weather_latitude is not None else 35.6892,
            cfg.weather_longitude if cfg.weather_longitude is not None else 51.389,
            opener)
    except WeatherProviderError as exc:
        return {"ok": False, "reason": exc.reason}
    return {"ok": True, "kind": result["kind"],
            "temperature_c": result["temperature_c"], "city": city}


def proxy_current_weather(cfg, latitude, longitude, opener=None):
    """Backend proxy for GET /weather/current: the fallback chain
    (selected provider -> Open-Meteo -> season-only marker). The
    browser never sees the key; the provider name and fallback flag
    are reported so the UI can show what served the data."""
    from core.weather_providers import fetch_current_weather
    result, provider, fallback_used = fetch_current_weather(
        cfg.weather_provider or "open-meteo", _weather_api_key(cfg),
        latitude, longitude, opener)
    return {
        "kind": result["kind"],
        "wind_speed_kmh": result["wind_speed_kmh"],
        "wind_direction_deg": result["wind_direction_deg"],
        "temperature_c": result["temperature_c"],
        "provider": provider,
        "fallback_used": fallback_used,
        "source": "season-only" if provider == "none" else "live",
    }


def panel_name_out(cfg):
    """Public view of the panel display name: both names resolved
    against the built-in defaults, so the login page and browser title
    can use it without a session. No other setting leaks here."""
    return {
        "panel_name_fa": resolve_panel_name(cfg.panel_name_fa, cfg.panel_name_en, "fa"),
        "panel_name_en": resolve_panel_name(cfg.panel_name_fa, cfg.panel_name_en, "en"),
    }


def update_email_settings(data, admin=None):
    """Validate + save SMTP settings. The password is write-only: an empty
    / absent value keeps the stored one. TLS and SSL are mutually exclusive
    (STARTTLS vs implicit TLS)."""
    cfg = get_email_settings()
    before = email_settings_out(cfg)
    host = str(data.get("smtp_host", cfg.smtp_host) or "").strip()
    port = data.get("smtp_port", cfg.smtp_port)
    username = str(data.get("smtp_username", cfg.smtp_username) or "").strip()
    from_address = str(data.get("from_address", cfg.from_address) or "").strip()
    from_name = str(data.get("from_name", cfg.from_name) or "").strip()
    use_tls = bool(data.get("use_tls", cfg.use_tls))
    use_ssl = bool(data.get("use_ssl", cfg.use_ssl))
    timeout = data.get("timeout_seconds", cfg.timeout_seconds)
    try:
        port = int(port)
        timeout = int(timeout)
    except (TypeError, ValueError):
        raise RoundError("smtp_port and timeout_seconds must be integers")
    if host and not (1 <= port <= 65535):
        raise RoundError("smtp_port must be 1..65535")
    if not (1 <= timeout <= 300):
        raise RoundError("timeout_seconds must be 1..300")
    if use_tls and use_ssl:
        raise RoundError("use_tls and use_ssl are mutually exclusive")
    if host and not from_address:
        raise RoundError("from_address is required when SMTP is configured")
    if from_address:
        try:
            validate_email(from_address)
        except Exception:
            raise RoundError("from_address must be a valid email address")
    cfg.smtp_host = host
    cfg.smtp_port = port
    cfg.smtp_username = username
    cfg.from_address = from_address
    cfg.from_name = from_name
    cfg.use_tls = use_tls
    cfg.use_ssl = use_ssl
    cfg.timeout_seconds = timeout
    password = data.get("smtp_password")
    if password is not None and str(password) != "":
        cfg.smtp_password_enc = encrypt(str(password).encode("utf-8"))
    if admin is not None:
        cfg.updated_by_id = admin.id
    cfg.save()
    _audit(admin, "settings.email.updated", "email_settings", cfg.id,
           before=before, after=email_settings_out(cfg))
    return cfg


def validate_panel_domain(value):
    """Normalise a panel base URL: http(s) with a host, no embedded
    credentials, no query/fragment, no trailing slash. Empty clears it."""
    value = (value or "").strip()
    if not value:
        return ""
    parsed = urlparse(value)
    if parsed.scheme not in ("http", "https"):
        raise RoundError("panel_domain must be an http(s) URL")
    if not parsed.hostname:
        raise RoundError("panel_domain must have a host")
    if parsed.username or parsed.password:
        raise RoundError("panel_domain must not contain credentials")
    if parsed.query or parsed.fragment:
        raise RoundError("panel_domain must not contain a query or fragment")
    return value.rstrip("/")


def update_site_settings(data, admin=None):
    cfg = get_site_settings()
    before = site_settings_out(cfg)
    cfg.panel_domain = validate_panel_domain(data.get("panel_domain", cfg.panel_domain))
    # Panel display name: stripped; an empty value clears the override so
    # the built-in default shows again. Length is capped by the serializer.
    if "panel_name_fa" in data:
        cfg.panel_name_fa = str(data.get("panel_name_fa") or "").strip()
    if "panel_name_en" in data:
        cfg.panel_name_en = str(data.get("panel_name_en") or "").strip()
    if admin is not None:
        cfg.updated_by_id = admin.id
    cfg.save()
    _audit(admin, "settings.site.updated", "site_settings", cfg.id,
           before=before, after=site_settings_out(cfg))
    return cfg


# ------------------------------------------------------- general settings --
# General tab (GET/POST /settings): stored in the key-value settings table
# (same store the phase-3/6 helpers use), NOT in SiteSettings — the tab's
# fields (site_name, default_quota_gb, alert_thresholds, language, ...)
# have no SiteSettings column.
GENERAL_SETTINGS_KEY = "general"
GENERAL_SETTINGS_DEFAULTS = {
    "site_name": "AutoDS",
    "default_quota_gb": 1024,
    "alert_thresholds": "50,80,90,95,100",
    "language": "fa",
    "retention_days": 90,
    "session_timeout_minutes": 60,
}


def get_general_settings():
    """General tab values (GET /settings); missing keys fall back to the
    demo defaults the frontend mock has always shown."""
    row = Settings.objects.filter(setting_key=GENERAL_SETTINGS_KEY).first()
    stored = row.value_json if row and isinstance(row.value_json, dict) else {}
    return {
        **GENERAL_SETTINGS_DEFAULTS,
        **{k: v for k, v in stored.items() if k in GENERAL_SETTINGS_DEFAULTS},
    }


def update_general_settings(data, admin=None):
    """Merge a POST /settings body over the stored values."""
    merged = {
        **get_general_settings(),
        **{k: v for k, v in data.items() if k in GENERAL_SETTINGS_DEFAULTS},
    }
    Settings.objects.update_or_create(
        setting_key=GENERAL_SETTINGS_KEY,
        defaults={
            "value_json": merged,
            "updated_by": admin,
            "updated_at": timezone.now(),
        },
    )
    return merged


def panel_base_url(request=None):
    """Base URL the panel links to itself with: the configured panel domain,
    else the current request host. Never ends with a slash."""
    cfg = get_site_settings()
    if cfg.panel_domain:
        return cfg.panel_domain
    if request is not None:
        scheme = "https" if request.is_secure() else "http"
        return "%s://%s" % (scheme, request.get_host())
    return DEMO_PANEL_URL.rstrip("/")


def build_reset_link(request, token):
    """Absolute password-reset link, built from the configured panel domain
    (fallback: the request host). The raw token is only ever in the link."""
    return "%s/#/reset-password?token=%s" % (panel_base_url(request), token)


def _smtp_password(cfg):
    if not cfg.smtp_password_enc:
        return None
    try:
        return decrypt(bytes(cfg.smtp_password_enc)).decode("utf-8")
    except Exception:
        return None


def send_email(to, subject, body):
    """Send one email through the configured SMTP server.

    Returns (True, None) on success, (False, error) on failure — never
    raises, never crashes a caller (the reset flow logs and continues).
    When SMTP is not configured the send is skipped, not attempted. The
    password is never logged. In tests, override_settings(EMAIL_BACKEND=
    'django.core.mail.backends.locmem.EmailBackend') routes the same code
    through the in-memory backend (get_connection honours the setting).
    """
    cfg = get_email_settings()
    if not cfg.smtp_host or not cfg.from_address:
        return False, "smtp not configured"
    password = _smtp_password(cfg)
    if cfg.smtp_username and password is None and cfg.smtp_password_enc:
        return False, "smtp password unreadable"
    from_email = (
        "%s <%s>" % (cfg.from_name, cfg.from_address) if cfg.from_name
        else cfg.from_address
    )
    try:
        connection = get_connection(
            host=cfg.smtp_host,
            port=cfg.smtp_port,
            username=cfg.smtp_username or None,
            password=password,
            use_tls=cfg.use_tls,
            use_ssl=cfg.use_ssl,
            timeout=cfg.timeout_seconds,
        )
        message = EmailMessage(
            subject=subject, body=body, from_email=from_email,
            to=[to], connection=connection,
        )
        message.send()
    except Exception as exc:  # noqa: BLE001 - SMTP errors are caller data
        error = mask_secrets(str(exc))[:500]
        log_system("warn", "mailer", "smtp send failed", {
            "to": mask_secrets(to), "error": error,
        })
        return False, error
    log_system("info", "mailer", "email sent", {"to": mask_secrets(to)})
    return True, None


# ---------------------------------------------------------------------------
# Service groups + effective exhaustion action
# ---------------------------------------------------------------------------

def _group_members(group):
    rows = (
        ServiceGroupMember.objects.filter(group_id=group.id)
        .select_related("service")
        .order_by("service__public_id")
    )
    return [
        {"id": r.service.id, "service_id": uuid_str(r.service.uuid),
         "public_id": r.service.public_id, "package": r.service.package,
         "status": r.service.status}
        for r in rows
    ]


def group_out(group):
    policy = group.default_policy
    return {
        "id": group.id,
        "name": group.name,
        "description": group.description,
        "default_policy_id": group.default_policy_id,
        "default_policy_name": policy.name if policy else None,
        # Round 3 (§5): the action assigned to the group, as id + type.
        "action_id": policy.id if policy else None,
        "action_type": policy.action if policy else None,
        # Round 3 (2026-12-01, traffic basis cascade).
        "traffic_basis": getattr(group, "traffic_basis", None) or "both",
        "is_active": bool(group.is_active),
        "members": _group_members(group),
        "member_count": ServiceGroupMember.objects.filter(group_id=group.id).count(),
        "created_at": group.created_at,
        "updated_at": group.updated_at,
    }


def group_list(include_inactive=True):
    qs = ServiceGroup.objects.filter(deleted_at__isnull=True)
    if not include_inactive:
        qs = qs.filter(is_active=True)
    return [group_out(g) for g in qs.order_by("name")]


def group_get(group_id):
    return ServiceGroup.objects.filter(id=group_id, deleted_at__isnull=True).first()


def _resolve_default_policy(policy_id):
    if policy_id is None:
        return None
    policy = NetworkPolicies.objects.filter(
        id=policy_id, deleted_at__isnull=True
    ).first()
    if policy is None:
        raise RoundError("default_policy_id not found", 400)
    return policy


def group_create(data, admin=None):
    name = str(data.get("name") or "").strip()
    if not name or len(name) > 100:
        raise RoundError("name must be 1..100 characters")
    if ServiceGroup.objects.filter(name=name, deleted_at__isnull=True).exists():
        raise RoundError("a group with this name already exists", 409)
    policy = _resolve_default_policy(data.get("default_policy_id"))
    group = ServiceGroup.objects.create(
        name=name,
        description=str(data.get("description") or "")[:500],
        # Round 3 (2026-12-01, traffic basis cascade).
        traffic_basis=data.get("traffic_basis") or "both",
        default_policy=policy,
        is_active=bool(data.get("is_active", True)),
        created_at=_now(),
        updated_at=_now(),
    )
    _audit(admin, "service_group.created", "service_group", group.id,
           after={"name": group.name})
    return group


def group_update(group, data, admin=None):
    before = group_out(group)
    if "name" in data:
        name = str(data["name"] or "").strip()
        if not name or len(name) > 100:
            raise RoundError("name must be 1..100 characters")
        if (ServiceGroup.objects.filter(name=name, deleted_at__isnull=True)
                .exclude(id=group.id).exists()):
            raise RoundError("a group with this name already exists", 409)
        group.name = name
    if "description" in data:
        group.description = str(data["description"] or "")[:500]
    if "traffic_basis" in data:
        # Round 3 (2026-12-01, traffic basis cascade): the group's
        # explicit basis for member services that inherit from it.
        group.traffic_basis = data["traffic_basis"]
    if "default_policy_id" in data:
        group.default_policy = _resolve_default_policy(data["default_policy_id"])
    if "is_active" in data:
        group.is_active = bool(data["is_active"])
    group.updated_at = _now()
    group.save()
    _audit(admin, "service_group.updated", "service_group", group.id,
           before=before, after=group_out(group))
    return group


def group_delete(group, admin=None):
    ServiceGroupMember.objects.filter(group_id=group.id).delete()
    group.deleted_at = _now()
    group.is_active = False
    group.save(update_fields=["deleted_at", "is_active", "updated_at"])
    _audit(admin, "service_group.deleted", "service_group", group.id,
           after={"name": group.name})


def group_for_service(service):
    """The (single) active group a service belongs to, or None."""
    row = (
        ServiceGroupMember.objects.filter(service_id=service.id)
        .select_related("group")
        .first()
    )
    if row is None:
        return None
    group = row.group
    if group.deleted_at is not None or not group.is_active:
        return None
    return group


@transaction.atomic
def group_add_member(group, service, admin=None):
    if service.status == "terminated":
        raise RoundError("cannot add a terminated service to a group", 422)
    # One group per service: leave any other group first.
    ServiceGroupMember.objects.filter(service_id=service.id).exclude(group_id=group.id).delete()
    row, _ = ServiceGroupMember.objects.get_or_create(group_id=group.id, service_id=service.id)
    _audit(admin, "service_group.member_added", "service_group", group.id,
           after={"service": service.public_id})
    return row


def group_remove_member(group, service, admin=None):
    deleted, _ = ServiceGroupMember.objects.filter(
        group_id=group.id, service_id=service.id
    ).delete()
    if not deleted:
        raise RoundError("service is not a member of this group", 404)
    _audit(admin, "service_group.member_removed", "service_group", group.id,
           after={"service": service.public_id})


def _steps_for_policy(policy_id):
    rows = PolicyStep.objects.filter(
        policy_id=policy_id, is_active=True
    ).order_by("step_order", "id")
    return [step_out(s) for s in rows]


def effective_exhaustion_action(service):
    """What happens when this service's traffic runs out.

    Precedence (user correction 2026-11-29: per-service actions stay):
    1. the service's own action (policy assignment scope=user),
    2. its group's default policy (the group action is the default for
       services without their own),
    3. the inherited policy (customer group / service profile / global).
    Returns None when no policy applies at any level.
    """
    resolved = policy_resolve(service)
    if resolved is not None and resolved.get("scope") in ("user", "service"):
        return {
            "level": "service",
            "policy": resolved,
            "steps": _steps_for_policy(resolved["policy_id"]),
        }
    if resolved is not None and resolved.get("scope") in (
            "service_group", "customer_group"):
        # Group-level policy wins over the inherited level below, but the
        # group's own default policy (ServiceGroup.default_policy) is
        # checked first for backwards compatibility with the NfSen round.
        group = group_for_service(service)
        if group is not None and group.default_policy_id:
            policy = NetworkPolicies.objects.filter(
                id=group.default_policy_id, is_active=True,
                deleted_at__isnull=True,
            ).first()
            if policy is not None:
                return {
                    "level": "group",
                    "group": {"id": group.id, "name": group.name},
                    "policy": policy_view(policy),
                    "steps": _steps_for_policy(policy.id),
                }
        return {
            "level": "group",
            "policy": resolved,
            "steps": _steps_for_policy(resolved["policy_id"]),
        }
    group = group_for_service(service)
    if group is not None and group.default_policy_id:
        policy = NetworkPolicies.objects.filter(
            id=group.default_policy_id, is_active=True,
            deleted_at__isnull=True,
        ).first()
        if policy is not None:
            return {
                "level": "group",
                "group": {"id": group.id, "name": group.name},
                "policy": policy_view(policy),
                "steps": _steps_for_policy(policy.id),
            }
    if resolved is not None:
        return {
            "level": "inherited",
            "policy": resolved,
            "steps": _steps_for_policy(resolved["policy_id"]),
        }
    return None


# ---------------------------------------------------------------------------
# Policy steps (ordered exhaustion action list)
# ---------------------------------------------------------------------------

def step_out(step):
    return {
        "id": step.id,
        "policy_id": step.policy_id,
        "step_order": step.step_order,
        "kind": step.kind,
        "channel": step.channel,
        "template_version_id": step.template_version_id,
        "params": step.params,
        "is_active": bool(step.is_active),
        "created_at": step.created_at,
        "updated_at": step.updated_at,
    }


def _validate_step(data):
    kind = data.get("kind")
    if kind is not None and kind not in PolicyStep.STEP_KINDS:
        raise RoundError("kind must be one of " + ", ".join(PolicyStep.STEP_KINDS))
    if kind == "shell" and not data.get("template_version_id"):
        raise RoundError("shell steps require template_version_id")
    if kind == "notify" and not data.get("channel"):
        raise RoundError("notify steps require channel")
    if kind in ("suspend", "throttle") and (data.get("channel") or data.get("template_version_id")):
        raise RoundError("suspend/throttle steps take no channel or template")
    channel = data.get("channel")
    if channel is not None and channel not in CHANNEL_TYPES:
        raise RoundError("channel must be one of " + ", ".join(CHANNEL_TYPES))
    version = None
    if data.get("template_version_id"):
        version = CommandTemplateVersions.objects.filter(
            id=data["template_version_id"]
        ).first()
        if version is None:
            raise RoundError("template_version_id not found", 400)
    order = data.get("step_order")
    if order is not None:
        try:
            order = int(order)
        except (TypeError, ValueError):
            raise RoundError("step_order must be an integer")
        if order < 1:
            raise RoundError("step_order must be >= 1")
    return version, order


def step_list(policy):
    rows = PolicyStep.objects.filter(policy_id=policy.id).order_by("step_order", "id")
    return [step_out(s) for s in rows]


def step_create(policy, data, admin=None):
    if not data.get("kind"):
        raise RoundError("kind is required")
    version, order = _validate_step(data)
    if order is None:
        last = PolicyStep.objects.filter(policy_id=policy.id).order_by("-step_order").first()
        order = (last.step_order + 1) if last else 1
    step = PolicyStep.objects.create(
        policy_id=policy.id,
        step_order=order,
        kind=data["kind"],
        channel=data.get("channel"),
        template_version=version,
        params=data.get("params") if isinstance(data.get("params"), dict) else None,
        is_active=bool(data.get("is_active", True)),
        created_at=_now(),
        updated_at=_now(),
    )
    _audit(admin, "policy_step.created", "policy_step", step.id,
           after={"policy": policy.id, "kind": step.kind})
    return step


def step_update(step, data, admin=None):
    # Changing the kind clears channel/template unless the same request
    # provides them (a suspend step takes neither).
    kind_changed = "kind" in data and data["kind"] != step.kind
    merged = {
        "kind": data.get("kind", step.kind),
        "channel": data.get(
            "channel", None if kind_changed else step.channel),
        "template_version_id": data.get(
            "template_version_id",
            None if kind_changed else step.template_version_id),
    }
    version, order = _validate_step(merged)
    before = step_out(step)
    step.kind = merged["kind"]
    step.channel = merged["channel"]
    step.template_version = version
    if "step_order" in data:
        step.step_order = order
    if "params" in data:
        step.params = data["params"] if isinstance(data["params"], dict) else None
    if "is_active" in data:
        step.is_active = bool(data["is_active"])
    step.updated_at = _now()
    step.save()
    _audit(admin, "policy_step.updated", "policy_step", step.id,
           before=before, after=step_out(step))
    return step


def step_delete(step, admin=None):
    _audit(admin, "policy_step.deleted", "policy_step", step.id,
           after={"policy": step.policy_id, "kind": step.kind})
    step.delete()


# ---------------------------------------------------------------------------
# Router profiles (Cisco routers: NetFlow export + SSH reference, no secrets)
# ---------------------------------------------------------------------------

def _validate_export_destination(value):
    """host:port, e.g. '10.200.0.20:2055'. Empty means "not set"."""
    value = (value or "").strip()
    if not value:
        return ""
    if ":" not in value:
        raise RoundError("export_destination must be host:port")
    host, _, port = value.rpartition(":")
    if not host:
        raise RoundError("export_destination must be host:port")
    try:
        ipaddress.ip_address(host)
    except ValueError:
        if not re.match(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,253}$", host):
            raise RoundError("export_destination host is invalid")
    try:
        port = int(port)
    except ValueError:
        raise RoundError("export_destination port must be 1..65535")
    if not (1 <= port <= 65535):
        raise RoundError("export_destination port must be 1..65535")
    return "%s:%d" % (host, port)


def _validate_ssh_ref(value, field):
    value = (value or "").strip()
    if len(value) > 120:
        raise RoundError("%s must be at most 120 characters" % field)
    if any(ch in value for ch in " \t\r\n"):
        raise RoundError("%s must not contain whitespace" % field)
    return value


def router_profile_out(profile):
    if profile is None:
        return None
    return {
        "id": profile.id,
        "device_id": uuid_str(profile.device.uuid),
        "model": profile.model,
        "netflow_version": profile.netflow_version,
        "export_destination": profile.export_destination,
        "sampling_rate": profile.sampling_rate,
        "ssh_username_ref": profile.ssh_username_ref,
        "ssh_key_ref": profile.ssh_key_ref,
        "notes": profile.notes,
        "created_at": profile.created_at,
        "updated_at": profile.updated_at,
    }


def router_list():
    """Every Cisco router device, with its profile when one exists."""
    devices = Devices.objects.filter(
        device_type="cisco_ios", deleted_at__isnull=True
    ).order_by("name")
    rows = []
    for device in devices:
        row = device_to_dict(device)
        profile = RouterProfile.objects.filter(device_id=device.id).first()
        row["router_profile"] = router_profile_out(profile)
        rows.append(row)
    return rows


def router_profile_upsert(device, data, admin=None):
    """Create or replace the NetFlow/SSH reference profile for a router.
    References only — a value that looks like a secret is rejected by the
    audit masking layer, and no credential is ever stored here."""
    if device.device_type != "cisco_ios":
        raise RoundError("router profiles apply to cisco_ios devices only", 400)
    netflow_version = data.get("netflow_version", "v9")
    if netflow_version not in RouterProfile.NETFLOW_VERSIONS:
        raise RoundError("netflow_version must be one of v5, v9, ipfix")
    sampling_rate = data.get("sampling_rate", 1)
    try:
        sampling_rate = int(sampling_rate)
    except (TypeError, ValueError):
        raise RoundError("sampling_rate must be an integer")
    if sampling_rate < 1:
        raise RoundError("sampling_rate must be >= 1")
    profile, created = RouterProfile.objects.get_or_create(
        device_id=device.id,
        defaults={
            "model": str(data.get("model") or "")[:100],
            "netflow_version": netflow_version,
            "export_destination": _validate_export_destination(
                data.get("export_destination")),
            "sampling_rate": sampling_rate,
            "ssh_username_ref": _validate_ssh_ref(
                data.get("ssh_username_ref"), "ssh_username_ref"),
            "ssh_key_ref": _validate_ssh_ref(
                data.get("ssh_key_ref"), "ssh_key_ref"),
            "notes": str(data.get("notes") or "")[:500],
            "created_at": _now(),
            "updated_at": _now(),
        },
    )
    if not created:
        before = router_profile_out(profile)
        profile.model = str(data.get("model", profile.model) or "")[:100]
        profile.netflow_version = data.get("netflow_version", profile.netflow_version)
        if "export_destination" in data:
            profile.export_destination = _validate_export_destination(
                data["export_destination"])
        if "sampling_rate" in data:
            profile.sampling_rate = sampling_rate
        if "ssh_username_ref" in data:
            profile.ssh_username_ref = _validate_ssh_ref(
                data["ssh_username_ref"], "ssh_username_ref")
        if "ssh_key_ref" in data:
            profile.ssh_key_ref = _validate_ssh_ref(
                data["ssh_key_ref"], "ssh_key_ref")
        if "notes" in data:
            profile.notes = str(data["notes"] or "")[:500]
        profile.updated_at = _now()
        profile.save()
        _audit(admin, "router_profile.updated", "router_profile", profile.id,
               before=before, after=router_profile_out(profile))
    else:
        _audit(admin, "router_profile.created", "router_profile", profile.id,
               after={"device": device.name})
    return profile


def _pack_ip(value):
    """Pack an IPv4/IPv6 string into varbinary(16); None when invalid."""
    try:
        addr = ipaddress.ip_address(str(value).strip())
    except ValueError:
        return None
    family = socket.AF_INET if addr.version == 4 else socket.AF_INET6
    return socket.inet_pton(family, str(addr))


def _resolve_nfsen_source(value):
    """Resolve an nfsen_source_id UUID (or None to clear) to a
    NfsenSources row; RoundError 400 when the UUID is unknown."""
    if value in (None, ""):
        return None
    from core.models_generated import NfsenSources

    raw = uuid_bytes(str(value))
    if raw is None:
        raise RoundError("nfsen_source_id must be a valid UUID", 400)
    source = NfsenSources.objects.filter(
        uuid=raw, deleted_at__isnull=True).first()
    if source is None:
        raise RoundError("nfsen_source_id not found", 400)
    return source


def _store_device_credentials(device, username, password, admin=None):
    """Store SSH credentials for a device the same encrypted way the
    codebase already stores sensitive values: DeviceCredentials with
    password_enc = AES-256-GCM (core.crypto.encrypt), enc_key_version 1.
    NEVER a plaintext password in a plain column. The username is
    stored in clear (it is not a secret); the password is write-only
    and is never returned by any endpoint. A password without a
    username is rejected — there is nothing to authenticate as."""
    username = (username or "").strip()
    password = password or ""
    if password and not username:
        raise RoundError("ssh_username is required when ssh_password is given", 400)
    if not username and not password:
        return None
    from core.models_generated import DeviceCredentials

    cred = DeviceCredentials.objects.create(
        device_id=device,
        username=username[:64],
        password_enc=encrypt(password.encode("utf-8")) if password else None,
        private_key_enc=None,
        enc_key_version=1,
    )
    _audit(admin, "device.credentials_stored", "device", device.id,
           after={"device": device.name, "username": username})
    return cred


@transaction.atomic
def device_create_router(data, admin=None):
    """Create a Cisco router device (+ optional profile) for the Sources
    page. Round 3 also accepts the SSH connection username/password
    (stored ENCRYPTED in device_credentials — never plaintext) and the
    NfSen server the device reads from. Atomic: a bad profile value
    creates no device at all."""
    name = str(data.get("name") or "").strip()
    if not re.match(r"^[A-Za-z0-9][A-Za-z0-9_.-]{1,99}$", name):
        raise RoundError("name must be 1..100 characters (letters, digits, _ . -)")
    if Devices.objects.filter(name=name, deleted_at__isnull=True).exists():
        raise RoundError("a device with this name already exists", 409)
    packed = _pack_ip(data.get("mgmt_ip"))
    if packed is None:
        raise RoundError("mgmt_ip must be a valid IPv4/IPv6 address")
    port = data.get("mgmt_port", 22)
    try:
        port = int(port)
    except (TypeError, ValueError):
        raise RoundError("mgmt_port must be an integer")
    if not (1 <= port <= 65535):
        raise RoundError("mgmt_port must be 1..65535")
    # Round 3: the NfSen server this device reads from (None = none
    # assigned yet) + its SSH connection credentials, stored encrypted.
    nfsen_source = _resolve_nfsen_source(data.get("nfsen_source_id"))
    device = Devices.objects.create(
        uuid=uuid.uuid4().bytes,
        name=name,
        device_type="cisco_ios",
        role=str(data.get("role") or "router"),
        ios_version=(str(data.get("ios_version") or "")[:40] or None),
        mgmt_ip=packed,
        mgmt_port=port,
        nfsen_source_id=nfsen_source,
        is_active=bool(data.get("is_active", True)),
        created_at=_now(),
        updated_at=_now(),
    )
    _audit(admin, "device.created", "device", device.id,
           after={"name": device.name, "device_type": "cisco_ios", "role": device.role})
    _store_device_credentials(
        device, data.get("ssh_username"), data.get("ssh_password"), admin)
    profile = None
    if any(k in data for k in (
            "model", "netflow_version", "export_destination", "sampling_rate",
            "ssh_username_ref", "ssh_key_ref", "notes")):
        profile = router_profile_upsert(device, data, admin)
    return device, profile


# ---------------------------------------------------------------------------
# Customers (read-only: WHMCS is the source of truth)
# ---------------------------------------------------------------------------

def service_used_bytes(service_id):
    """Bytes consumed in the service's current period. Mirrors the WHMCS
    usage summary's source tables, with the correct field: the open
    period's used_bytes + adjustments, else the monthly rollup sum.

    NOTE (pre-existing, not changed here): services_whmcs.usage_summary
    reads period.bytes_total, which TrafficPeriodUsage does not have, so
    its hasattr() guard falls back to adjust_bytes alone for open periods.
    This helper uses used_bytes, which is what the field means.

    The query now lives once in services_common.used_bytes_for_service_id
    (shared with services_services._used_bytes_for).
    """
    return used_bytes_for_service_id(service_id)


def _services_for_customer(customer):
    return list(
        Services.objects.filter(customer_id=customer, archived_at__isnull=True)
        .order_by("public_id")
    )


def customer_out(customer, with_services=False):
    services = _services_for_customer(customer)
    quota = sum(int(s.monthly_quota_bytes or 0) for s in services)
    used = sum(service_used_bytes(s.id) for s in services)
    # Round 3 (§3/§5): the panel's customer record fields — full_name,
    # mobile (decrypted) and the WHMCS user id — alongside the legacy keys.
    mobile = None
    if customer.mobile_enc:
        try:
            mobile = decrypt(bytes(customer.mobile_enc)).decode("utf-8")
        except Exception:
            mobile = None
    # Date-picker follow-up (2026-12-03): birth date lives on the
    # individual profile, not on Customers; None when the customer has
    # no profile or no date stored. Gregorian ISO, like every other
    # date the panel reads.
    profile = CustomerIndividualProfiles.objects.filter(
        customer_id=customer.id).first()
    birth_date = (
        profile.birth_date.isoformat()
        if profile is not None and profile.birth_date is not None else None
    )
    row = {
        "id": customer.id,
        "whmcs_client_id": int(customer.whmcs_client_id),
        "whmcs_user_id": customer.whmcs_user_id,
        "display_name": customer.display_name,
        "full_name": customer.display_name,
        "email": customer.email,
        "mobile": mobile,
        "birth_date": birth_date,
        "customer_type": customer.customer_type,
        "whmcs_status": customer.whmcs_status,
        # Round 3 (2026-12-01, traffic basis cascade).
        "traffic_basis": getattr(customer, "traffic_basis", None) or "both",
        "synced_at": customer.synced_at,
        "service_count": len(services),
        "total_quota_bytes": quota,
        "used_bytes": used,
        "used_percent": round(used / quota * 100, 1) if quota else 0,
    }
    if with_services:
        rows = []
        for service in services:
            item = service_to_dict(service)
            item["used_bytes"] = service_used_bytes(service.id)
            item["used_percent"] = (
                round(item["used_bytes"] / int(service.monthly_quota_bytes or 0) * 100, 1)
                if service.monthly_quota_bytes else 0
            )
            group = group_for_service(service)
            # The group NAME string (the panel renders it in a table cell
            # and the demo mock returns the name, not an object).
            item["service_group"] = group.name if group else None
            rows.append(item)
        row["services"] = rows
    return row


def customer_list():
    return [
        customer_out(c)
        for c in Customers.objects.all().order_by("display_name")
    ]


def customer_get(customer_id):
    return Customers.objects.filter(id=customer_id).first()


# ---------------------------------------------------------------------------
# Sources (combined NfSen + routers view for the Sources page)
# ---------------------------------------------------------------------------

def nfsen_source_out(obj):
    """Same shape as the phase-3 NfSen endpoints (kept in the service layer
    so the combined Sources payload does not import the views module).

    Round 3: `last_pull_at` — the stored column when the real puller
    has written it, else derived from the newest traffic_raw_usage
    row for this source (the last time NfSen data actually arrived),
    else None. `last_pull_derived` says which one it is, so the UI
    never presents a derived time as a puller heartbeat. There is no
    real nfdump/nfcapd read path here: the demo's traffic numbers are
    mock, and the page labels them as such."""
    from core.models_generated import TrafficRawUsage

    last_pull = getattr(obj, "last_pull_at", None)
    derived = False
    if last_pull is None:
        last = TrafficRawUsage.objects.filter(
            nfsen_source_id=int(obj.id)).order_by("-collected_at").first()
        if last is not None:
            last_pull = last.collected_at
            derived = True
    return {
        "id": obj.id, "name": obj.name,
        # Round 3: the UUID is the source's canonical identity for
        # device/service assignment (nfsen_source_id UUIDs); `id`
        # stays the integer PK the phase-3 CRUD endpoints take.
        "uuid": uuid_str(obj.uuid),
        "collector_host": obj.collector_host, "collector_port": obj.collector_port,
        "flow_version": obj.flow_version, "v5_enabled": bool(obj.v5_enabled),
        "data_root": obj.data_root, "rotation_seconds": obj.rotation_seconds,
        "sampling_rate": obj.sampling_rate, "is_active": bool(obj.is_active),
        # §8: NfSen collectors receive NetFlow exports (not SSH-managed).
        "connection_type": "netflow",
        "last_pull_at": last_pull,
        "last_pull_derived": derived,
    }


def nfsen_servers_list():
    """Round 3: the NfSen servers section — one row per server with
    name, host, port, status and last pull. Same rows as
    sources_combined()'s nfsen_sources, without the routers."""
    from core.phase3_services import nfsen_list, nfsen_status

    servers = []
    for obj in nfsen_list():
        row = nfsen_source_out(obj)
        row["status"] = nfsen_status(obj)
        servers.append(row)
    return {"nfsen_servers": servers, "servers": servers}


def sources_combined():
    """One payload for the Sources page: NfSen collectors + Cisco routers.
    No real NfSen collector or device is contacted."""
    from core.phase3_services import nfsen_list, nfsen_status

    sources = []
    for obj in nfsen_list():
        row = nfsen_source_out(obj)
        row["status"] = nfsen_status(obj)
        sources.append(row)
    return {"nfsen_sources": sources, "routers": router_list()}
