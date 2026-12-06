"""Service layer for the 2026-11-30 combined round (new systems).

Covers: sent-notification log (§4), shell-template lookup (§9), roles
CRUD + permission gating (§11), integration settings (§12: Telegram, SMS,
webhooks, social login, captcha), stored languages (§13), per-admin theme
preferences (§17) and connected accounts (§18, mock-backed).

Secrets: every §12 secret is AES-256-GCM encrypted at rest (core.crypto)
and is NEVER returned by a ``*_out`` function — only a ``*_configured``
boolean. Nothing here opens a real network connection.
"""
import re

from django.utils import timezone

from core.crypto import decrypt
from core.languages_seed import SEED_EN, SEED_FA
from core.models import (
    AdminPreference,
    CaptchaSettings,
    ConnectedAccount,
    NotificationDelivery,
    SiteSettings,
    SmsSettings,
    SocialLoginSettings,
    StoredLanguage,
    TelegramSettings,
    WebhookSettings,
    WidgetSettings,
)
from core.models_generated import (
    AuditLogs,
    CommandTemplates,
    Permissions,
    RolePermissions,
    Roles,
    SystemLogs,
)
# _singleton / _configured / _enc now live once in services_common
# (shared with services_round3); imported here so existing importers —
# notably api_views_round3, which imports _singleton from this module —
# keep working.
from core.services_common import (  # noqa: F401  (re-exported for existing importers)
    ServicesError,
    _configured,
    _enc,
    _singleton,
    parse_dt,
    uuid_bytes,
    uuid_str,
)

HEX_RE = re.compile(r"^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$")

# The 40 preset ids from frontend/src/theme.ts THEME_PRESETS, plus "custom".
THEME_PRESET_IDS = (
    "default", "ocean", "forest", "sunset", "graphite", "rose", "teal",
    "amber", "lime", "ruby", "midnight", "coral", "mint", "sky", "plum",
    "gold", "crimson", "azure", "lavender", "slate", "citrine", "cyan",
    "pink", "fuchsia", "iris", "tangerine", "olive", "berry", "navy",
    "wine", "jade", "aqua", "magenta", "brick", "bronze", "steel",
    "blush", "moss", "apricot", "cobalt", "custom",
)
THEME_MODES = ("light", "dark", "auto")
# Header calendar popover (user, 2026-11-30): the persisted calendar
# system per admin; default Jalali.
CALENDAR_SYSTEMS = ("jalali", "gregorian", "hijri")
# Animation settings (user, 2026-12-04): the canonical animation
# parts (animation-parts audit) — one boolean per part, all default
# ON. Must stay in sync with frontend/src/animationPrefs.ts
# ANIMATION_PARTS and the i18n animationPart* keys.
ANIMATION_PART_IDS = ("sway", "clouds", "particles", "precipitation",
                      "aurora", "celestial", "accents", "accentCycle",
                      "loginOrbs", "loginHero")
DEFAULT_ANIMATION_PARTS = {part: True for part in ANIMATION_PART_IDS}
# Animation scope (user, 2026-12-06): whether the animation_parts
# toggles apply to EVERYONE ("global", the default — his words:
# «برای همه باشه») or per admin ("per_admin", the old behaviour).
# Stored on the SiteSettings singleton; only a settings.manage admin
# may change it. Both configs are preserved across flips.
ANIMATION_SCOPES = ("global", "per_admin")
DEFAULT_ANIMATION_SCOPE = "global"
CUSTOM_THEME_FIELDS = ("accent", "accent2", "bg", "surface")

# Seasonal/live-weather background (user, 2026-12-02): Tehran, Iran is
# the default city when no city is set anywhere (profile or Settings).
TEHRAN_WEATHER_CITY = "Tehran"
TEHRAN_WEATHER_COUNTRY = "Iran"
TEHRAN_WEATHER_LATITUDE = 35.6892
TEHRAN_WEATHER_LONGITUDE = 51.389


def validate_weather_location(city, country, latitude, longitude):
    """A weather location always carries coordinates (the picker only
    offers geocoding suggestions): a non-empty city requires a latitude
    in -90..90 and a longitude in -180..180. Returns the cleaned
    (city, country, latitude, longitude); an empty city clears the
    location (coordinates become None). Raises ServicesError(400)."""
    city = str(city or "").strip()
    country = str(country or "").strip()
    if not city:
        return "", "", None, None
    try:
        latitude = float(latitude)
        longitude = float(longitude)
    except (TypeError, ValueError):
        raise ServicesError(
            "weather_city requires weather_latitude and weather_longitude", 400)
    if not (-90 <= latitude <= 90):
        raise ServicesError("weather_latitude must be -90..90", 400)
    if not (-180 <= longitude <= 180):
        raise ServicesError("weather_longitude must be -180..180", 400)
    return city, country, latitude, longitude


# ---------------------------------------------------------------------------
# §4 — sent-notification log
# ---------------------------------------------------------------------------

def record_notification_delivery(service, channel, title="", status="sent"):
    """Persist one actually-sent notification for the §4 sent-log.

    Called by the dispatch path (phase6_services.dispatch_notifications
    records Mock/SMTP deliveries through this helper). ``customer`` is the
    service's owner at send time."""
    if channel not in ("email", "sms"):
        raise ServicesError("channel must be email or sms", 400)
    return NotificationDelivery.objects.create(
        service=service,
        customer=service.customer_id,
        channel=channel,
        title=(title or "")[:200],
        status=status,
        is_active=True,
    )


def sent_notifications(filters=None):
    """Active sent deliveries only — deactivated rows never appear."""
    filters = filters or {}
    qs = NotificationDelivery.objects.filter(is_active=True).select_related(
        "service", "customer").order_by("-sent_at")
    if filters.get("service_id"):
        raw = uuid_bytes(filters["service_id"])
        if raw is not None:
            from core.models_generated import Services
            svc = Services.objects.filter(uuid=raw).first()
            if svc is not None:
                qs = qs.filter(service=svc)
    if filters.get("channel"):
        qs = qs.filter(channel=filters["channel"])
    if filters.get("status"):
        qs = qs.filter(status=filters["status"])
    # Round 3 (§3): filter by type and by customer. "type" is the
    # notification channel when it is email/sms, else a title substring;
    # "customer" is a customer id, else a name substring.
    if filters.get("type"):
        if filters["type"] in ("email", "sms"):
            qs = qs.filter(channel=filters["type"])
        else:
            qs = qs.filter(title__icontains=filters["type"])
    if filters.get("customer"):
        raw = str(filters["customer"]).strip()
        if raw.isdigit():
            qs = qs.filter(customer_id=int(raw))
        else:
            qs = qs.filter(customer__display_name__icontains=raw)
    if filters.get("date_from"):
        qs = qs.filter(sent_at__gte=filters["date_from"])
    if filters.get("date_to"):
        qs = qs.filter(sent_at__lte=filters["date_to"])
    return list(qs[:500])


def notification_delivery_out(row):
    return {
        "id": row.id,
        "service_id": uuid_str(row.service.uuid) if row.service_id else None,
        "service_public_id": row.service.public_id if row.service_id else None,
        "owner": row.customer.display_name if row.customer_id else None,
        "owner_id": row.customer_id,
        "channel": row.channel,
        "title": row.title,
        "status": row.status,
        "sent_at": row.sent_at,
    }


# ---------------------------------------------------------------------------
# §5 — merged activity history (AuditLogs + SystemLogs)
# ---------------------------------------------------------------------------

def activity_log(filters=None):
    """Merged audit + system log, newest first. ``type`` filters to
    'audit' or 'system'; ``user`` filters audit actor_id; ``q`` is a
    case-insensitive text search over action / object / message — and,
    round 17 group B item 3, over the audit ACTOR's username (resolved
    via the Admin table, since AuditLogs.actor_id carries no FK) and
    the system-log LEVEL, so searching for the actor or level shown in
    the table actually finds rows instead of silently returning none."""
    filters = filters or {}
    date_from = parse_dt(filters.get("from")) if filters.get("from") else None
    date_to = parse_dt(filters.get("to")) if filters.get("to") else None
    want = filters.get("type")
    q = (filters.get("q") or "").strip()
    user = filters.get("user")
    rows = []
    if want in (None, "", "audit"):
        qs = AuditLogs.objects.all()
        if user:
            try:
                qs = qs.filter(actor_id=int(user))
            except (TypeError, ValueError):
                qs = qs.none()
        if date_from:
            qs = qs.filter(created_at__gte=date_from)
        if date_to:
            qs = qs.filter(created_at__lte=date_to)
        if q:
            from django.db.models import Q
            # Actor usernames live in the Admin table; AuditLogs.actor_id
            # is a bare bigint, so resolve matching admins first (an
            # empty id list matches nothing — no accidental full table).
            from core.models import Admin
            actor_ids = list(Admin.objects.filter(
                username__icontains=q).values_list("id", flat=True))
            qs = qs.filter(Q(action__icontains=q) | Q(object_type__icontains=q)
                           | Q(object_id__icontains=q)
                           | Q(actor_id__in=actor_ids))
        for r in qs.order_by("-created_at")[:500]:
            rows.append({
                "id": r.id, "type": "audit", "level": None,
                "actor_type": r.actor_type, "actor_id": r.actor_id,
                "action": r.action, "object_type": r.object_type,
                "object_id": r.object_id,
                "message": "%s %s %s" % (r.action, r.object_type or "", r.object_id or ""),
                "created_at": r.created_at,
            })
    if want in (None, "", "system"):
        qs = SystemLogs.objects.all()
        if date_from:
            qs = qs.filter(created_at__gte=date_from)
        if date_to:
            qs = qs.filter(created_at__lte=date_to)
        if q:
            from django.db.models import Q
            qs = qs.filter(Q(message__icontains=q) | Q(component__icontains=q)
                           | Q(level__icontains=q))
        for r in qs.order_by("-created_at")[:500]:
            rows.append({
                "id": r.id, "type": "system", "level": r.level,
                "actor_type": None, "actor_id": None,
                "action": None, "object_type": None, "object_id": None,
                "message": r.message, "component": r.component,
                "created_at": r.created_at,
            })
    rows.sort(key=lambda r: r["created_at"] or timezone.now(), reverse=True)
    return rows[:500]


# ---------------------------------------------------------------------------
# §9 — shell templates per device model + action
# ---------------------------------------------------------------------------

def template_out(template):
    return {
        "id": template.id,
        "name": template.name,
        "device_type": template.device_type,
        "device_model": template.device_model,
        "action": template.action,
        "purpose": template.purpose,
        "is_active": bool(template.is_active),
    }


def templates_for_device(device, action=None):
    """Templates applicable to a device: same device_type, active, not
    deleted, and (device_model empty OR matching the router profile model)
    and (action empty OR matching the requested action)."""
    from core.models import RouterProfile
    model = ""
    profile = RouterProfile.objects.filter(device_id=device.id).first()
    if profile is not None:
        model = profile.model or ""
    qs = CommandTemplates.objects.filter(
        device_type=device.device_type, is_active=True,
        deleted_at__isnull=True).order_by("id")
    out = []
    for t in qs:
        if t.device_model and model and t.device_model != model:
            continue
        if action and t.action and t.action != action:
            continue
        out.append(template_out(t))
    return out


def templates_lookup(filters=None):
    """Filter templates by device model / action / device_type (for
    GET /command-templates?model=&action=)."""
    filters = filters or {}
    qs = CommandTemplates.objects.filter(deleted_at__isnull=True).order_by("id")
    if filters.get("model"):
        qs = qs.filter(device_model=filters["model"])
    if filters.get("action"):
        qs = qs.filter(action=filters["action"])
    if filters.get("device_type"):
        qs = qs.filter(device_type=filters["device_type"])
    if filters.get("is_active") is not None:
        qs = qs.filter(is_active=filters["is_active"])
    return [template_out(t) for t in qs]


# ---------------------------------------------------------------------------
# §11 — roles CRUD + permission gating helper
# ---------------------------------------------------------------------------

def admin_has_perm(admin, code):
    """Permission-gating helper used by the views. Returns True when the
    admin holds ``code`` through any of their roles."""
    if admin is None or not getattr(admin, "id", None):
        return False
    return RolePermissions.objects.filter(
        role_id__admin_roles_role_id_set__admin_id=admin.id,
        permission_id__code=code,
    ).exists()


def role_out(role):
    codes = list(Permissions.objects.filter(
        role_permissions_permission_id_set__role_id=role,
    ).order_by("code").values_list("code", flat=True))
    return {
        "id": role.id, "code": role.code,
        "name_en": role.name_en, "name_fa": role.name_fa,
        "permissions": codes,
        "created_at": role.created_at, "updated_at": role.updated_at,
    }


def roles_list():
    return [role_out(r) for r in Roles.objects.all().order_by("id")]


def permissions_list():
    return [{"id": p.id, "code": p.code, "description": p.description}
            for p in Permissions.objects.all().order_by("code")]


def role_create(data, admin=None):
    from core.services_audit import Audit
    code = data["code"]
    if Roles.objects.filter(code=code).exists():
        raise ServicesError("role code already exists", 409)
    role = Roles.objects.create(
        code=code, name_en=data.get("name_en", code),
        name_fa=data.get("name_fa", code),
    )
    _assign_permissions(role, data.get("permissions") or [])
    Audit("admin", getattr(admin, "id", None), "role.created",
          object_type="role", object_id=str(role.id),
          after={"code": code})
    return role


def role_update(role, data, admin=None):
    from core.services_audit import Audit
    before = {"name_en": role.name_en, "name_fa": role.name_fa}
    if "name_en" in data:
        role.name_en = data["name_en"]
    if "name_fa" in data:
        role.name_fa = data["name_fa"]
    role.save()
    if "permissions" in data:
        _assign_permissions(role, data["permissions"])
    Audit("admin", getattr(admin, "id", None), "role.updated",
          object_type="role", object_id=str(role.id), before=before,
          after={"name_en": role.name_en, "name_fa": role.name_fa})
    return role


def role_delete(role, admin=None):
    from core.services_audit import Audit
    from core.models_generated import AdminRoles
    if AdminRoles.objects.filter(role_id=role).exists():
        raise ServicesError("role is assigned to admins", 409)
    if role.code == "super_admin":
        raise ServicesError("the super_admin role cannot be deleted", 403)
    RolePermissions.objects.filter(role_id=role).delete()
    role.delete()
    Audit("admin", getattr(admin, "id", None), "role.deleted",
          object_type="role", object_id=str(role.id))


def _assign_permissions(role, codes):
    RolePermissions.objects.filter(role_id=role).delete()
    for code in codes:
        perm, _ = Permissions.objects.get_or_create(
            code=code, defaults={"description": code})
        RolePermissions.objects.get_or_create(role_id=role, permission_id=perm)


# ---------------------------------------------------------------------------
# §12 — integration settings (secrets encrypted, never returned)
# ---------------------------------------------------------------------------

def _secret_out(blob):
    return None  # secrets are never returned; only *_configured flags


def telegram_settings_out(cfg):
    return {"enabled": bool(cfg.enabled), "chat_id": cfg.chat_id,
            "bot_token_configured": _configured(cfg.bot_token_enc)}


def update_telegram_settings(data, admin=None):
    cfg = _singleton(TelegramSettings)
    if "enabled" in data:
        cfg.enabled = bool(data["enabled"])
    if "chat_id" in data:
        cfg.chat_id = str(data["chat_id"])[:64]
    if data.get("bot_token"):
        cfg.bot_token_enc = _enc(data["bot_token"])
    cfg.updated_by_id = getattr(admin, "id", None)
    cfg.save()
    return cfg


def sms_settings_out(cfg):
    return {"enabled": bool(cfg.enabled), "provider": cfg.provider,
            "sender": cfg.sender,
            "api_key_configured": _configured(cfg.api_key_enc)}


def update_sms_settings(data, admin=None):
    cfg = _singleton(SmsSettings)
    if "enabled" in data:
        cfg.enabled = bool(data["enabled"])
    if "provider" in data:
        cfg.provider = str(data["provider"])[:40]
    if "sender" in data:
        cfg.sender = str(data["sender"])[:40]
    if data.get("api_key"):
        cfg.api_key_enc = _enc(data["api_key"])
    cfg.updated_by_id = getattr(admin, "id", None)
    cfg.save()
    return cfg


def webhook_settings_out(cfg):
    return {"enabled": bool(cfg.enabled), "url": cfg.url,
            "events": list(cfg.events or []),
            "secret_configured": _configured(cfg.secret_enc)}


def update_webhook_settings(data, admin=None):
    cfg = _singleton(WebhookSettings)
    if "enabled" in data:
        cfg.enabled = bool(data["enabled"])
    if "url" in data:
        url = str(data["url"])[:500]
        if url and not (url.startswith("https://") or url.startswith("http://")):
            raise ServicesError("webhook url must start with http:// or https://", 400)
        cfg.url = url
    if "events" in data:
        if not isinstance(data["events"], list):
            raise ServicesError("events must be a list", 400)
        cfg.events = [str(e)[:60] for e in data["events"]]
    if data.get("secret"):
        cfg.secret_enc = _enc(data["secret"])
    cfg.updated_by_id = getattr(admin, "id", None)
    cfg.save()
    return cfg


def social_login_settings_out(cfg):
    return {
        "telegram_enabled": bool(cfg.telegram_enabled),
        "telegram_bot_username": cfg.telegram_bot_username,
        "telegram_bot_token_configured": _configured(cfg.telegram_bot_token_enc),
        "google_enabled": bool(cfg.google_enabled),
        "google_client_id": cfg.google_client_id,
        "google_client_secret_configured": _configured(cfg.google_client_secret_enc),
    }


def update_social_login_settings(data, admin=None):
    cfg = _singleton(SocialLoginSettings)
    for field in ("telegram_enabled", "google_enabled"):
        if field in data:
            setattr(cfg, field, bool(data[field]))
    if "telegram_bot_username" in data:
        cfg.telegram_bot_username = str(data["telegram_bot_username"])[:64]
    if data.get("telegram_bot_token"):
        cfg.telegram_bot_token_enc = _enc(data["telegram_bot_token"])
    if "google_client_id" in data:
        cfg.google_client_id = str(data["google_client_id"])[:190]
    if data.get("google_client_secret"):
        cfg.google_client_secret_enc = _enc(data["google_client_secret"])
    cfg.updated_by_id = getattr(admin, "id", None)
    cfg.save()
    return cfg


def captcha_settings_out(cfg):
    return {
        "enabled": bool(cfg.enabled),
        "provider": cfg.provider,
        "recaptcha_site_key": cfg.recaptcha_site_key,
        "recaptcha_secret_configured": _configured(cfg.recaptcha_secret_enc),
        "custom_models": list(cfg.custom_models or []),
    }


def update_captcha_settings(data, admin=None):
    cfg = _singleton(CaptchaSettings)
    if "enabled" in data:
        cfg.enabled = bool(data["enabled"])
    if "provider" in data:
        if data["provider"] not in ("custom", "recaptcha_v2", "recaptcha_v3", "off"):
            raise ServicesError("provider must be custom, recaptcha_v2, recaptcha_v3 or off", 400)
        cfg.provider = data["provider"]
    if "recaptcha_site_key" in data:
        cfg.recaptcha_site_key = str(data["recaptcha_site_key"])[:190]
    if data.get("recaptcha_secret"):
        cfg.recaptcha_secret_enc = _enc(data["recaptcha_secret"])
    if "custom_models" in data:
        if not isinstance(data["custom_models"], list):
            raise ServicesError("custom_models must be a list", 400)
        cfg.custom_models = [str(m)[:60] for m in data["custom_models"]]
    cfg.updated_by_id = getattr(admin, "id", None)
    cfg.save()
    return cfg


def widget_settings_out(cfg):
    return {"rows_visible": int(cfg.rows_visible)}


def update_widget_settings(data, admin=None):
    cfg = _singleton(WidgetSettings)
    if "rows_visible" in data:
        cfg.rows_visible = max(1, min(20, int(data["rows_visible"])))
    cfg.updated_by_id = getattr(admin, "id", None)
    cfg.save()
    return cfg


def captcha_required():
    """Whether login must show a captcha. Default OFF (demo stays
    frictionless). NOT wired into the login view in this round — the
    settings are stored and reported here; enforcement is a follow-up
    once a verifier exists for the chosen provider."""
    cfg = _singleton(CaptchaSettings)
    return bool(cfg.enabled) and cfg.provider != "off"


def decrypt_secret(blob):
    """Test/admin helper: decrypt a stored secret blob. Never called by
    any view — secrets are never returned over the API."""
    if not blob:
        return None
    return decrypt(bytes(blob)).decode("utf-8")


# ---------------------------------------------------------------------------
# §13 — stored languages
# ---------------------------------------------------------------------------

def seed_languages():
    """Seed fa + en from the frontend i18n key set when the table is empty
    (or a seeded language is missing). Admin-edited rows are never
    overwritten."""
    if not StoredLanguage.objects.filter(code="fa").exists():
        StoredLanguage.objects.create(
            code="fa", name="فارسی", direction="rtl", strings=dict(SEED_FA))
    if not StoredLanguage.objects.filter(code="en").exists():
        StoredLanguage.objects.create(
            code="en", name="English", direction="ltr", strings=dict(SEED_EN))


def language_out(lang):
    return {"code": lang.code, "name": lang.name,
            "direction": lang.direction, "strings": lang.strings,
            "is_active": bool(lang.is_active)}


def languages_list():
    seed_languages()
    return [language_out(l) for l in StoredLanguage.objects.all().order_by("code")]


def language_create(data):
    if StoredLanguage.objects.filter(code=data["code"]).exists():
        raise ServicesError("language code already exists", 409)
    if data["direction"] not in ("rtl", "ltr"):
        raise ServicesError("direction must be rtl or ltr", 400)
    if not isinstance(data.get("strings") or {}, dict):
        raise ServicesError("strings must be an object", 400)
    return StoredLanguage.objects.create(
        code=data["code"], name=data["name"], direction=data["direction"],
        strings=data.get("strings") or {})


def language_update(lang, data):
    if "name" in data:
        lang.name = data["name"]
    if "direction" in data:
        if data["direction"] not in ("rtl", "ltr"):
            raise ServicesError("direction must be rtl or ltr", 400)
        lang.direction = data["direction"]
    if "strings" in data:
        if not isinstance(data["strings"], dict):
            raise ServicesError("strings must be an object", 400)
        lang.strings = data["strings"]
    if "is_active" in data:
        lang.is_active = bool(data["is_active"])
    lang.save()
    return lang


# ---------------------------------------------------------------------------
# §17 — per-admin theme preferences
# ---------------------------------------------------------------------------

def _clean_animation_parts(stored):
    """Stored parts merged over the all-true defaults; unknown keys /
    non-boolean values in an old row are dropped."""
    return {**DEFAULT_ANIMATION_PARTS,
            **{k: v for k, v in (stored or {}).items()
               if k in ANIMATION_PART_IDS and isinstance(v, bool)}}


def _resolve_animation_scope(site_cfg):
    """The effective scope from the SiteSettings singleton; anything
    unset/invalid degrades to the global default."""
    scope = getattr(site_cfg, "animation_scope", None)
    return scope if scope in ANIMATION_SCOPES else DEFAULT_ANIMATION_SCOPE


def preferences_out(pref, admin_id, global_cfg=None):
    scope = _resolve_animation_scope(global_cfg)
    if scope == "global":
        parts_source = getattr(global_cfg, "animation_parts_global", None)
    else:
        parts_source = pref.animation_parts if pref is not None else None
    if pref is None:
        return {"admin_id": admin_id, "theme_mode": "auto",
                "theme_preset": "default",
                "theme_custom": {"accent": "#6D5DF6", "accent2": "#5A48E8",
                                 "bg": "#FFFFFF", "surface": "#FFFFFF"},
                "calendar_system": "jalali",
                "animation_scope": scope,
                "animation_parts": _clean_animation_parts(parts_source),
                "weather_city": None, "weather_country": None,
                "weather_latitude": None, "weather_longitude": None}
    return {"admin_id": admin_id, "theme_mode": pref.theme_mode,
            "theme_preset": pref.theme_preset,
            "theme_custom": dict(pref.theme_custom or {}),
            "calendar_system": pref.calendar_system or "jalali",
            "animation_scope": scope,
            "animation_parts": _clean_animation_parts(parts_source),
            "weather_city": pref.weather_city or None,
            "weather_country": pref.weather_country or None,
            "weather_latitude": pref.weather_latitude,
            "weather_longitude": pref.weather_longitude}


def get_preferences(admin):
    pref = AdminPreference.objects.filter(admin=admin).first()
    site_cfg, _ = SiteSettings.objects.get_or_create(id=1, defaults={})
    return preferences_out(pref, admin.id, site_cfg)


def update_preferences(admin, data):
    if data.get("theme_mode") not in THEME_MODES:
        raise ServicesError("theme_mode must be light, dark or auto", 400)
    if data.get("theme_preset") not in THEME_PRESET_IDS:
        raise ServicesError("unknown theme_preset", 400)
    custom = data.get("theme_custom") or {}
    if not isinstance(custom, dict):
        raise ServicesError("theme_custom must be an object", 400)
    for key in CUSTOM_THEME_FIELDS:
        if key in custom and not HEX_RE.match(str(custom[key])):
            raise ServicesError("theme_custom.%s must be a #hex colour" % key, 400)
    pref, _ = AdminPreference.objects.get_or_create(admin=admin, defaults={})
    site_cfg, _ = SiteSettings.objects.get_or_create(id=1, defaults={})
    pref.theme_mode = data["theme_mode"]
    pref.theme_preset = data["theme_preset"]
    pref.theme_custom = {k: custom.get(k, "") for k in CUSTOM_THEME_FIELDS
                         if k in custom}
    # Header calendar popover (user, 2026-11-30): optional — the frontend
    # sends the full preferences object, so a calendar-only save still
    # carries theme_mode/theme_preset above.
    if "calendar_system" in data:
        if data["calendar_system"] not in CALENDAR_SYSTEMS:
            raise ServicesError(
                "calendar_system must be jalali, gregorian or hijri", 400)
        pref.calendar_system = data["calendar_system"]
    # Animation scope (user, 2026-12-06): optional — only when the
    # key is present. Must be "global" or "per_admin" (400 otherwise)
    # and only a settings.manage admin may change it (403 otherwise).
    # Validated (not yet applied) here so a bad payload changes
    # nothing; applied below, before the parts routing resolves.
    new_scope = None
    if "animation_scope" in data:
        if data["animation_scope"] not in ANIMATION_SCOPES:
            raise ServicesError(
                "animation_scope must be global or per_admin", 400)
        if not admin_has_perm(admin, "settings.manage"):
            raise ServicesError(
                "settings.manage is required to change animation_scope", 403)
        new_scope = data["animation_scope"]
    # Animation settings (user, 2026-12-04): optional — only when the
    # key is present. Must be a dict of known part ids to booleans;
    # unknown keys or non-boolean values are rejected (400), exactly
    # like an invalid calendar_system. Stored merged over the all-true
    # defaults, so the row is self-contained. Validated here, routed
    # (global store vs own row) below, after any scope change in the
    # same payload resolves.
    new_parts = None
    if "animation_parts" in data:
        parts = data["animation_parts"]
        if not isinstance(parts, dict):
            raise ServicesError("animation_parts must be an object", 400)
        for key, value in parts.items():
            if key not in ANIMATION_PART_IDS:
                raise ServicesError("unknown animation part: %s" % key, 400)
            if not isinstance(value, bool):
                raise ServicesError(
                    "animation_parts.%s must be a boolean" % key, 400)
        new_parts = {**DEFAULT_ANIMATION_PARTS, **parts}
    # Weather location (user, 2026-12-02): optional, same full-object
    # pattern — present only when the profile save carries it. A null /
    # empty city clears the profile location (falls back to the
    # Settings default, then Tehran).
    if any(k in data for k in ("weather_city", "weather_country",
                               "weather_latitude", "weather_longitude")):
        city, country, latitude, longitude = validate_weather_location(
            data.get("weather_city", pref.weather_city),
            data.get("weather_country", pref.weather_country),
            data.get("weather_latitude", pref.weather_latitude),
            data.get("weather_longitude", pref.weather_longitude))
        pref.weather_city = city
        pref.weather_country = country
        pref.weather_latitude = latitude
        pref.weather_longitude = longitude
    # Apply the scope change first, then route the parts: in global
    # scope a settings.manage admin writes the shared store (everyone
    # sees it); otherwise the parts go to the admin's own row, as
    # before. A scope change WITHOUT parts touches neither parts
    # store, so both configs survive flips.
    site_dirty = False
    if new_scope is not None:
        site_cfg.animation_scope = new_scope
        site_dirty = True
    resolved_scope = (new_scope if new_scope is not None
                      else _resolve_animation_scope(site_cfg))
    if new_parts is not None:
        if (resolved_scope == "global"
                and admin_has_perm(admin, "settings.manage")):
            site_cfg.animation_parts_global = new_parts
            site_dirty = True
        else:
            pref.animation_parts = new_parts
    if site_dirty:
        site_cfg.save()
    pref.save()
    return preferences_out(pref, admin.id, site_cfg)


# ---------------------------------------------------------------------------
# §18 — connected accounts (mock-backed)
# ---------------------------------------------------------------------------

def connected_accounts_out(admin):
    rows = ConnectedAccount.objects.filter(admin=admin).order_by("provider")
    by_provider = {r.provider: {"provider": r.provider, "linked": True,
                                "handle": r.handle, "linked_at": r.linked_at}
                   for r in rows}
    return [{"provider": p,
             "linked": by_provider[p]["linked"] if p in by_provider else False,
             "handle": by_provider[p]["handle"] if p in by_provider else None,
             "linked_at": by_provider[p]["linked_at"] if p in by_provider else None}
            for p in ConnectedAccount.PROVIDERS]


def link_connected_account(admin, provider, handle=""):
    if provider not in ConnectedAccount.PROVIDERS:
        raise ServicesError("provider must be telegram or google", 400)
    row, _ = ConnectedAccount.objects.update_or_create(
        admin=admin, provider=provider,
        defaults={"handle": (handle or "")[:190]})
    return {"provider": provider, "linked": True, "handle": row.handle,
            "linked_at": row.linked_at}


def unlink_connected_account(admin, provider):
    if provider not in ConnectedAccount.PROVIDERS:
        raise ServicesError("provider must be telegram or google", 400)
    deleted, _ = ConnectedAccount.objects.filter(
        admin=admin, provider=provider).delete()
    if not deleted:
        raise ServicesError("account is not linked", 404)
    return {"provider": provider, "linked": False}
