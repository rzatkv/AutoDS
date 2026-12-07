"""API views for the 2026-11-30 combined round (new systems).

Endpoints live under /api/v1/ (see core.round2_urls). Auth follows the
established shape: SessionAuthentication (Bearer token) + with_perm for
admin-only endpoints; the per-admin endpoints (§17/§18) need only an
authenticated admin, since they touch only the caller's own rows.
"""
from rest_framework import status
from rest_framework.decorators import (
    api_view, authentication_classes, permission_classes,
)
from rest_framework.response import Response

from core.api_serializers_new import (
    CaptchaSettingsSerializer,
    ConnectedAccountLinkSerializer,
    DeviceShellsQuerySerializer,
    LanguageCreateSerializer,
    LanguageUpdateSerializer,
    PreferencesSerializer,
    RoleCreateSerializer,
    RoleUpdateSerializer,
    SentNotificationsQuerySerializer,
    SmsSettingsSerializer,
    SocialLoginSettingsSerializer,
    TelegramSettingsSerializer,
    WebhookSettingsSerializer,
    WidgetSettingsSerializer,
)
from core.auth_permissions import SessionAuthentication, with_perm
from core.models import (
    CaptchaSettings,
    SmsSettings,
    SocialLoginSettings,
    StoredLanguage,
    TelegramSettings,
    WebhookSettings,
    WidgetSettings,
)
from core.models_generated import Roles
from core.services_common import ServicesError
from core.services_new import (
    activity_log,
    admin_has_perm,
    captcha_settings_out,
    connected_accounts_out,
    get_preferences,
    language_create,
    language_out,
    language_update,
    languages_list,
    link_connected_account,
    notification_delivery_out,
    permissions_list,
    role_create,
    role_delete,
    role_out,
    role_update,
    roles_list,
    sent_notifications,
    sms_settings_out,
    social_login_settings_out,
    telegram_settings_out,
    templates_for_device,
    unlink_connected_account,
    update_captcha_settings,
    update_preferences,
    update_sms_settings,
    update_social_login_settings,
    update_telegram_settings,
    update_webhook_settings,
    update_widget_settings,
    webhook_settings_out,
    widget_settings_out,
)
from core.services_services import get_device_by_uuid


def _admin(request):
    admin = request.user
    if admin is None or not getattr(admin, "id", None):
        return None
    return admin


def _unauthorized():
    return Response({"detail": "authentication required"},
                    status=status.HTTP_401_UNAUTHORIZED)


def _err(exc):
    if isinstance(exc, ServicesError):
        return Response({"detail": exc.message}, status=exc.status)
    return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)


def _not_found(what):
    return Response({"detail": what + " not found"},
                    status=status.HTTP_404_NOT_FOUND)


# ------------------------------------------------------- §4 sent log ----

@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("services.read")])
def notifications_sent(request):
    if _admin(request) is None:
        return _unauthorized()
    data = request.query_params.dict()
    if "from" in data:
        data["from_"] = data.pop("from")
    if "to" in data:
        data["to_"] = data.pop("to")
    ser = SentNotificationsQuerySerializer(data=data)
    ser.is_valid(raise_exception=True)
    values = ser.validated_data
    filters = {
        "service_id": values.get("service_id"),
        "channel": values.get("channel"),
        "status": values.get("status"),
        "type": values.get("type"),
        "customer": values.get("customer"),
        "date_from": values.get("from_"),
        "date_to": values.get("to_"),
    }
    filters = {k: v for k, v in filters.items() if v is not None}
    rows = sent_notifications(filters)
    return Response({"data": [notification_delivery_out(r) for r in rows]})


# ------------------------------------------------- §5 activity history ----

@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("audit.read")])
def activity_log_view(request):
    if _admin(request) is None:
        return _unauthorized()
    filters = {
        "type": request.query_params.get("type"),
        "user": request.query_params.get("user"),
        "from": request.query_params.get("from"),
        "to": request.query_params.get("to"),
        "q": request.query_params.get("q"),
    }
    return Response({"data": activity_log(filters)})


# -------------------------------------------------- §9 device shells ----

@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("services.read")])
def device_shells(request, device_id):
    """Applicable shell templates for one device's actions (§7/§9)."""
    if _admin(request) is None:
        return _unauthorized()
    dev = get_device_by_uuid(device_id)
    if dev is None:
        return _not_found("device")
    ser = DeviceShellsQuerySerializer(data=request.query_params)
    ser.is_valid(raise_exception=True)
    templates = templates_for_device(dev, ser.validated_data.get("action"))
    return Response({"device_id": device_id, "templates": templates})


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("nfsen.read")])
def nfsen_source_shells(request, source_id):
    """Per-source shell lookup (§8): templates applicable to the devices
    attached to this NfSen source (via their services' interfaces)."""
    if _admin(request) is None:
        return _unauthorized()
    from core.models_generated import NetworkInterfaces, Services
    from core.services_services import get_source_by_uuid
    source = get_source_by_uuid(source_id)
    if source is None:
        return _not_found("nfsen source")
    device_ids = set(NetworkInterfaces.objects.filter(
        service_id__nfsen_source_id=source).values_list("device_id_id", flat=True))
    from core.models_generated import Devices
    templates = []
    seen = set()
    for dev in Devices.objects.filter(id__in=device_ids, deleted_at__isnull=True):
        for t in templates_for_device(dev):
            if t["id"] not in seen:
                seen.add(t["id"])
                templates.append(t)
    return Response({"source_id": source_id, "templates": templates})


# ----------------------------------------------------------- §11 roles ----

def _roles_perm(code):
    """with_perm(...) that also accepts the super_admin role directly, so
    role management works even before the new permission rows are seeded
    in an older database (the data migration seeds them)."""
    base = with_perm(code)

    class _P(base):
        def has_permission(self, request, view):
            if super().has_permission(request, view):
                return True
            admin = request.user
            if admin is None or not getattr(admin, "id", None):
                return False
            from core.models_generated import AdminRoles
            return AdminRoles.objects.filter(
                admin_id=admin, role_id__code="super_admin").exists()

    return _P


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([_roles_perm("roles.read")])
def roles_list_view(request):
    if _admin(request) is None:
        return _unauthorized()
    return Response({"roles": roles_list()})


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([_roles_perm("roles.read")])
def permissions_list_view(request):
    if _admin(request) is None:
        return _unauthorized()
    return Response({"permissions": permissions_list()})


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([_roles_perm("roles.write")])
def role_create_view(request):
    admin = _admin(request)
    if admin is None:
        return _unauthorized()
    ser = RoleCreateSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        role = role_create(ser.validated_data, admin)
    except ServicesError as exc:
        return _err(exc)
    return Response(role_out(role), status=status.HTTP_201_CREATED)


@api_view(["GET", "PUT", "PATCH"])
@authentication_classes([SessionAuthentication])
@permission_classes([_roles_perm("roles.read")])
def role_detail_view(request, role_id):
    admin = _admin(request)
    if admin is None:
        return _unauthorized()
    role = Roles.objects.filter(id=role_id).first()
    if role is None:
        return _not_found("role")
    if request.method == "GET":
        return Response(role_out(role))
    if not admin_has_perm(admin, "roles.write"):
        from core.models_generated import AdminRoles
        if not AdminRoles.objects.filter(
                admin_id=admin, role_id__code="super_admin").exists():
            return Response({"detail": "permission denied"},
                            status=status.HTTP_403_FORBIDDEN)
    ser = RoleUpdateSerializer(data=request.data, partial=True)
    ser.is_valid(raise_exception=True)
    try:
        role = role_update(role, ser.validated_data, admin)
    except ServicesError as exc:
        return _err(exc)
    return Response(role_out(role))


@api_view(["DELETE"])
@authentication_classes([SessionAuthentication])
@permission_classes([_roles_perm("roles.write")])
def role_delete_view(request, role_id):
    admin = _admin(request)
    if admin is None:
        return _unauthorized()
    role = Roles.objects.filter(id=role_id).first()
    if role is None:
        return _not_found("role")
    try:
        role_delete(role, admin)
    except ServicesError as exc:
        return _err(exc)
    return Response({"status": "deleted"})


# ----------------------------------------------------- §12 settings ----

def _settings_get(request, model, out_fn):
    if _admin(request) is None:
        return _unauthorized()
    obj, _ = model.objects.get_or_create(id=1, defaults={})
    return Response(out_fn(obj))


def _settings_put(request, serializer_cls, update_fn, out_fn):
    admin = _admin(request)
    if admin is None:
        return _unauthorized()
    ser = serializer_cls(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        cfg = update_fn(ser.validated_data, admin)
    except ServicesError as exc:
        return _err(exc)
    return Response(out_fn(cfg))


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def telegram_settings_get(request):
    return _settings_get(request, TelegramSettings, telegram_settings_out)


@api_view(["PUT"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def telegram_settings_put(request):
    return _settings_put(request, TelegramSettingsSerializer,
                         update_telegram_settings, telegram_settings_out)


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def sms_settings_get(request):
    return _settings_get(request, SmsSettings, sms_settings_out)


@api_view(["PUT"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def sms_settings_put(request):
    return _settings_put(request, SmsSettingsSerializer,
                         update_sms_settings, sms_settings_out)


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def webhook_settings_get(request):
    return _settings_get(request, WebhookSettings, webhook_settings_out)


@api_view(["PUT"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def webhook_settings_put(request):
    return _settings_put(request, WebhookSettingsSerializer,
                         update_webhook_settings, webhook_settings_out)


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def social_login_settings_get(request):
    return _settings_get(request, SocialLoginSettings, social_login_settings_out)


@api_view(["PUT"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def social_login_settings_put(request):
    return _settings_put(request, SocialLoginSettingsSerializer,
                         update_social_login_settings, social_login_settings_out)


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def captcha_settings_get(request):
    return _settings_get(request, CaptchaSettings, captcha_settings_out)


@api_view(["PUT"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def captcha_settings_put(request):
    return _settings_put(request, CaptchaSettingsSerializer,
                         update_captcha_settings, captcha_settings_out)


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def widget_settings_get(request):
    return _settings_get(request, WidgetSettings, widget_settings_out)


@api_view(["PUT"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def widget_settings_put(request):
    return _settings_put(request, WidgetSettingsSerializer,
                         update_widget_settings, widget_settings_out)


# ------------------------------------------------------- §13 languages ----

@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def languages_list_view(request):
    if _admin(request) is None:
        return _unauthorized()
    return Response({"languages": languages_list()})


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def language_create_view(request):
    admin = _admin(request)
    if admin is None:
        return _unauthorized()
    ser = LanguageCreateSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        lang = language_create(ser.validated_data)
    except ServicesError as exc:
        return _err(exc)
    return Response(language_out(lang), status=status.HTTP_201_CREATED)


@api_view(["GET", "PUT", "DELETE"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def language_detail_view(request, code):
    admin = _admin(request)
    if admin is None:
        return _unauthorized()
    lang = StoredLanguage.objects.filter(code=code).first()
    if lang is None:
        return _not_found("language")
    if request.method == "GET":
        return Response(language_out(lang))
    if request.method == "DELETE":
        if code in ("fa", "en"):
            return Response({"detail": "built-in languages cannot be deleted"},
                            status=status.HTTP_403_FORBIDDEN)
        lang.delete()
        return Response({"status": "deleted"})
    ser = LanguageUpdateSerializer(data=request.data, partial=True)
    ser.is_valid(raise_exception=True)
    try:
        lang = language_update(lang, ser.validated_data)
    except ServicesError as exc:
        return _err(exc)
    return Response(language_out(lang))


# -------------------------------------------------- §17 preferences ----

@api_view(["GET", "PUT"])
@authentication_classes([SessionAuthentication])
@permission_classes([])
def my_preferences(request):
    """GET/PUT /users/me/preferences — per-admin theme. Any authenticated
    admin may read/write only their own row (keyed by the session admin)."""
    admin = _admin(request)
    if admin is None:
        return _unauthorized()
    if request.method == "GET":
        return Response(get_preferences(admin))
    ser = PreferencesSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        # Animation settings REMOVED from the API (user, 2026-12-07):
        # a PUT carrying animation_scope / animation_parts is rejected
        # with 400, like any other invalid preferences key. DRF drops
        # undeclared fields from validated_data, so the raw payload
        # must be checked here.
        for key in ("animation_scope", "animation_parts"):
            if key in request.data:
                raise ServicesError(
                    "animation settings are no longer supported: %s" % key,
                    400)
        data = dict(ser.validated_data)
        return Response(update_preferences(admin, data))
    except ServicesError as exc:
        return _err(exc)


# --------------------------------------------- §18 connected accounts ----

@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([])
def my_connected_accounts(request):
    admin = _admin(request)
    if admin is None:
        return _unauthorized()
    return Response({"accounts": connected_accounts_out(admin)})


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([])
def link_connected_account_view(request, provider):
    admin = _admin(request)
    if admin is None:
        return _unauthorized()
    ser = ConnectedAccountLinkSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        row = link_connected_account(admin, provider,
                                     ser.validated_data.get("handle") or "")
    except ServicesError as exc:
        return _err(exc)
    return Response(row, status=status.HTTP_201_CREATED)


@api_view(["DELETE"])
@authentication_classes([SessionAuthentication])
@permission_classes([])
def unlink_connected_account_view(request, provider):
    admin = _admin(request)
    if admin is None:
        return _unauthorized()
    try:
        return Response(unlink_connected_account(admin, provider))
    except ServicesError as exc:
        return _err(exc)
