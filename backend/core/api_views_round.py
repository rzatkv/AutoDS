"""API views for the 2026-11-29 round: email/site settings, sources
(NfSen + Cisco routers), service groups, policy steps, customers
(read-only), effective exhaustion actions, identifier-only create.

Permission codes reuse the existing set (no new codes): settings.manage
for the settings pages, nfsen.read/write for sources and routers,
policies.read/write for groups and steps, services.read for customers,
services.write for identifier-only create.
"""
from rest_framework import status
from rest_framework.decorators import (
    api_view, authentication_classes, permission_classes,
)
from rest_framework.response import Response

from core.api_serializers_round import (
    EmailSettingsSerializer,
    EmailTestSerializer,
    GeneralSettingsSerializer,
    GroupMemberSerializer,
    IdentifierCreateSerializer,
    PolicyStepCreateSerializer,
    PolicyStepUpdateSerializer,
    RouterDeviceCreateSerializer,
    RouterProfileSerializer,
    ServiceGroupCreateSerializer,
    ServiceGroupUpdateSerializer,
    SiteSettingsSerializer,
    WeatherProviderSerializer,
    WeatherSettingsSerializer,
)
from core.auth_permissions import SessionAuthentication, with_perm
from core.models import PolicyStep
from core.phase3_services import policy_get
from core.services_new import admin_has_perm
from core.services_round import (
    RoundError,
    customer_get,
    customer_list,
    customer_out,
    device_create_router,
    effective_exhaustion_action,
    email_settings_out,
    get_email_settings,
    get_general_settings,
    get_site_settings,
    group_add_member,
    group_create,
    group_delete,
    group_get,
    group_list,
    group_out,
    group_remove_member,
    group_update,
    panel_base_url,
    panel_name_out,
    proxy_current_weather,
    router_list,
    router_profile_out,
    router_profile_upsert,
    send_email,
    site_settings_out,
    sources_combined,
    step_create,
    step_delete,
    step_list,
    step_out,
    step_update,
    test_weather_provider,
    update_email_settings,
    update_general_settings,
    update_site_settings,
    update_weather_provider,
    update_weather_settings,
    weather_provider_out,
    weather_settings_out,
)
from core.services_services import (
    ServicesError,
    create_service_identifier,
    device_to_dict,
    get_device_by_uuid,
    get_service_by_uuid,
    get_service_by_uuid_or_id,
    service_to_dict,
)


def _admin(request):
    admin = request.user
    if admin is None or not getattr(admin, "id", None):
        return None
    return admin


def _need_auth(request):
    admin = _admin(request)
    if admin is None:
        return None
    return admin


def _err(exc):
    if isinstance(exc, (RoundError, ServicesError)):
        return Response({"detail": str(exc)}, status=exc.status)
    return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)


def _not_found(what):
    return Response({"detail": what + " not found"},
                    status=status.HTTP_404_NOT_FOUND)


def _unauthorized():
    return Response({"detail": "authentication required"},
                    status=status.HTTP_401_UNAUTHORIZED)


# --------------------------------------------------------------- settings --

@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def email_settings_get(request):
    if _need_auth(request) is None:
        return _unauthorized()
    return Response(email_settings_out(get_email_settings()))


@api_view(["PUT"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def email_settings_put(request):
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    ser = EmailSettingsSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        cfg = update_email_settings(ser.validated_data, admin)
    except RoundError as exc:
        return _err(exc)
    return Response(email_settings_out(cfg))


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def email_test(request):
    """Send a test email. `to` defaults to the requesting admin's email.
    Returns 200 {"status": "sent"} on success, 400 when SMTP is not
    configured, 502 with the SMTP error text on delivery failure. The
    password is never in any response."""
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    ser = EmailTestSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    to = (ser.validated_data.get("to") or "").strip() or admin.email
    cfg = get_email_settings()
    if not cfg.smtp_host or not cfg.from_address:
        return Response({"detail": "smtp not configured"},
                        status=status.HTTP_400_BAD_REQUEST)
    sent, error = send_email(
        to,
        "AutoDS — test email",
        "This is a test email from AutoDS (panel: %s).\n"
        "If you received it, SMTP is configured correctly."
        % panel_base_url(request),
    )
    if sent:
        return Response({"status": "sent", "to": to})
    return Response({"detail": error or "smtp delivery failed"},
                    status=status.HTTP_502_BAD_GATEWAY)


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def site_settings_get(request):
    if _need_auth(request) is None:
        return _unauthorized()
    return Response(site_settings_out(get_site_settings()))


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def weather_settings_get(request):
    """GET /settings/weather — the default weather location (main
    admin). Tehran when nothing was ever set (model defaults)."""
    if _need_auth(request) is None:
        return _unauthorized()
    return Response(weather_settings_out(get_site_settings()))


@api_view(["PUT"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def weather_settings_put(request):
    """PUT /settings/weather/update — set the default weather location
    (main admin, settings.manage)."""
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    ser = WeatherSettingsSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        cfg = update_weather_settings(ser.validated_data, admin)
    except RoundError as exc:
        return _err(exc)
    return Response(weather_settings_out(cfg))


@api_view(["GET", "PUT"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def weather_provider_view(request):
    """GET/PUT /settings/weather/provider — the system-level weather
    provider + API key (main admin). The key is write-only: GET returns
    only has_key + the last-4 hint, never the key itself."""
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    if request.method == "GET":
        return Response(weather_provider_out(get_site_settings()))
    ser = WeatherProviderSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        cfg = update_weather_provider(ser.validated_data, admin)
    except RoundError as exc:
        return _err(exc)
    return Response(weather_provider_out(cfg))


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def weather_test_view(request):
    """POST /settings/weather/test — connection test for the SELECTED
    provider (no fallback): calls it server-side for the configured
    default city and reports success or the failure reason."""
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    return Response(test_weather_provider(get_site_settings()))


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([])
def weather_current_view(request):
    """GET /weather/current?latitude=..&longitude=.. — the backend
    proxy the background uses instead of calling a keyed provider
    from the browser. Any authenticated admin may call it (the key
    never leaves the server); the fallback chain is selected provider
    -> Open-Meteo -> season-only marker."""
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    try:
        latitude = float(request.query_params.get("latitude", ""))
        longitude = float(request.query_params.get("longitude", ""))
    except (TypeError, ValueError):
        return Response({"detail": "latitude and longitude query params are required"},
                        status=status.HTTP_400_BAD_REQUEST)
    if not (-90 <= latitude <= 90) or not (-180 <= longitude <= 180):
        return Response({"detail": "latitude must be -90..90 and longitude -180..180"},
                        status=status.HTTP_400_BAD_REQUEST)
    return Response(proxy_current_weather(get_site_settings(), latitude, longitude))


@api_view(["GET"])
@authentication_classes([])
@permission_classes([])
def panel_name_get(request):
    """Public (no session): the panel display name only, resolved against
    the built-in defaults. The login page and browser title need the name
    before anyone signs in, and the name itself is public — no other
    setting is returned here."""
    return Response(panel_name_out(get_site_settings()))


@api_view(["PUT"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def site_settings_put(request):
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    ser = SiteSettingsSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        cfg = update_site_settings(ser.validated_data, admin)
    except RoundError as exc:
        return _err(exc)
    return Response(site_settings_out(cfg))


@api_view(["GET", "POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def settings_general(request):
    """General tab (GET/POST /settings): the one settings page the
    frontend calls at the bare path. GET returns the stored values
    (defaults when never saved); POST merges the posted fields."""
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    if request.method == "GET":
        return Response(get_general_settings())
    ser = GeneralSettingsSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    return Response(update_general_settings(ser.validated_data, admin))


# ---------------------------------------------------------------- sources --

@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("nfsen.read")])
def sources_list(request):
    if _need_auth(request) is None:
        return _unauthorized()
    return Response(sources_combined())


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("nfsen.read")])
def routers_list(request):
    if _need_auth(request) is None:
        return _unauthorized()
    return Response({"routers": router_list()})


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("nfsen.write")])
def device_create(request):
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    ser = RouterDeviceCreateSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        device, profile = device_create_router(ser.validated_data, admin)
    except RoundError as exc:
        return _err(exc)
    row = device_to_dict(device)
    row["router_profile"] = router_profile_out(profile)
    return Response(row, status=status.HTTP_201_CREATED)


@api_view(["PUT"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("nfsen.write")])
def router_profile_put(request, device_id):
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    device = get_device_by_uuid(device_id)
    if device is None:
        return _not_found("device")
    ser = RouterProfileSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        profile = router_profile_upsert(device, ser.validated_data, admin)
    except RoundError as exc:
        return _err(exc)
    return Response(router_profile_out(profile))


# ----------------------------------------------------------- service groups --

@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("policies.read")])
def service_groups_list(request):
    if _need_auth(request) is None:
        return _unauthorized()
    return Response({"groups": group_list()})


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("policies.write")])
def service_group_create(request):
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    ser = ServiceGroupCreateSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        group = group_create(ser.validated_data, admin)
    except RoundError as exc:
        return _err(exc)
    return Response(group_out(group), status=status.HTTP_201_CREATED)


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("policies.read")])
def service_group_detail(request, group_id):
    if _need_auth(request) is None:
        return _unauthorized()
    group = group_get(group_id)
    if group is None:
        return _not_found("service group")
    # Wrapped like the demo mock: the panel reads detail.data.group.
    return Response({"group": group_out(group)})


@api_view(["PATCH"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("policies.write")])
def service_group_update(request, group_id):
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    group = group_get(group_id)
    if group is None:
        return _not_found("service group")
    ser = ServiceGroupUpdateSerializer(data=request.data, partial=True)
    ser.is_valid(raise_exception=True)
    try:
        group = group_update(group, ser.validated_data, admin)
    except RoundError as exc:
        return _err(exc)
    return Response(group_out(group))


@api_view(["DELETE"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("policies.write")])
def service_group_delete(request, group_id):
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    group = group_get(group_id)
    if group is None:
        return _not_found("service group")
    group_delete(group, admin)
    return Response({"status": "deleted"})


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("policies.write")])
def service_group_add_member(request, group_id):
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    group = group_get(group_id)
    if group is None:
        return _not_found("service group")
    ser = GroupMemberSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    service = get_service_by_uuid_or_id(ser.validated_data["service_id"])
    if service is None:
        return _not_found("service")
    try:
        group_add_member(group, service, admin)
    except RoundError as exc:
        return _err(exc)
    return Response(group_out(group))


@api_view(["DELETE"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("policies.write")])
def service_group_remove_member(request, group_id, service_id):
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    group = group_get(group_id)
    if group is None:
        return _not_found("service group")
    service = get_service_by_uuid_or_id(service_id)
    if service is None:
        return _not_found("service")
    try:
        group_remove_member(group, service, admin)
    except RoundError as exc:
        return _err(exc)
    return Response(group_out(group))


# ------------------------------------------------------------- policy steps --

def _policy_or_404(policy_id):
    policy = policy_get(policy_id)
    if policy is None:
        return None, _not_found("policy")
    return policy, None


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("policies.read")])
def policy_steps_list(request, policy_id):
    if _need_auth(request) is None:
        return _unauthorized()
    policy, error = _policy_or_404(policy_id)
    if error is not None:
        return error
    return Response({"steps": step_list(policy)})


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("policies.write")])
def policy_step_create(request, policy_id):
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    policy, error = _policy_or_404(policy_id)
    if error is not None:
        return error
    ser = PolicyStepCreateSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        step = step_create(policy, ser.validated_data, admin)
    except RoundError as exc:
        return _err(exc)
    return Response(step_out(step), status=status.HTTP_201_CREATED)


@api_view(["PATCH"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("policies.write")])
def policy_step_update(request, policy_id, step_id):
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    policy, error = _policy_or_404(policy_id)
    if error is not None:
        return error
    step = PolicyStep.objects.filter(id=step_id, policy_id=policy).first()
    if step is None:
        return _not_found("policy step")
    ser = PolicyStepUpdateSerializer(data=request.data, partial=True)
    ser.is_valid(raise_exception=True)
    try:
        step = step_update(step, ser.validated_data, admin)
    except RoundError as exc:
        return _err(exc)
    return Response(step_out(step))


@api_view(["DELETE"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("policies.write")])
def policy_step_delete(request, policy_id, step_id):
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    policy, error = _policy_or_404(policy_id)
    if error is not None:
        return error
    step = PolicyStep.objects.filter(id=step_id, policy_id=policy).first()
    if step is None:
        return _not_found("policy step")
    step_delete(step, admin)
    return Response({"status": "deleted"})


# ---------------------------------------------------------------- customers --

@api_view(["GET", "POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("services.read")])
def customers_list(request):
    """Round 3 (§3): manual add + full search (?q= over name/email/mobile/
    WHMCS id) + filters. The read shape is unchanged (customer_out)."""
    if _need_auth(request) is None:
        return _unauthorized()
    if request.method == "POST":
        if not admin_has_perm(_admin(request), "services.write"):
            return Response({"detail": "permission denied"},
                            status=status.HTTP_403_FORBIDDEN)
        from core.api_serializers_round3 import CustomerCreateSerializer
        from core.services_round3 import customer_create
        ser = CustomerCreateSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        try:
            customer = customer_create(ser.validated_data, _admin(request))
        except (RoundError, ServicesError) as exc:
            return _err(exc)
        return Response(customer_out(customer), status=status.HTTP_201_CREATED)
    q = request.query_params.get("q")
    filters = {
        "customer_type": request.query_params.get("type"),
        "customer_group_id": request.query_params.get("group"),
        "whmcs_user_id": request.query_params.get("whmcs_user_id"),
    }
    filters = {k: v for k, v in filters.items() if v is not None}
    if q or filters:
        from core.services_round3 import customer_search
        return Response({"customers": [
            customer_out(c) for c in customer_search(q, filters)]})
    return Response({"customers": customer_list()})


@api_view(["GET", "PUT", "DELETE"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("services.read")])
def customer_detail(request, customer_id):
    if _need_auth(request) is None:
        return _unauthorized()
    customer = customer_get(customer_id)
    if customer is None:
        return _not_found("customer")
    if request.method == "GET":
        # Wrapped like the list endpoint ({"customers": [...]}) and like the
        # demo mock: the panel reads detail.data.customer.
        return Response({"customer": customer_out(customer, with_services=True)})
    if not admin_has_perm(_admin(request), "services.write"):
        return Response({"detail": "permission denied"},
                        status=status.HTTP_403_FORBIDDEN)
    if request.method == "DELETE":
        # Round 3 (§3): real delete (frontend confirms via popup). Fails
        # with 409 while the customer still has services (RESTRICT).
        from core.services_round3 import customer_delete
        try:
            customer_delete(customer)
        except (RoundError, ServicesError) as exc:
            return _err(exc)
        return Response({"status": "deleted"})
    from core.api_serializers_round3 import CustomerUpdateSerializer
    from core.services_round3 import customer_update
    ser = CustomerUpdateSerializer(data=request.data, partial=True)
    ser.is_valid(raise_exception=True)
    try:
        customer = customer_update(customer, ser.validated_data)
    except (RoundError, ServicesError) as exc:
        return _err(exc)
    return Response(customer_out(customer))


# ------------------------------------------------------- effective action --

@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("policies.read")])
def service_effective_action(request, service_id):
    if _need_auth(request) is None:
        return _unauthorized()
    service = get_service_by_uuid_or_id(service_id)
    if service is None:
        return _not_found("service")
    # Flat {level, policy, steps} like the demo mock: the panel reads
    # effective.data.level/policy/steps directly. No policy at any level
    # resolves to level "none" (the mock's shape), not null.
    effective = effective_exhaustion_action(service)
    body = {"service_id": service_id, "public_id": service.public_id}
    if effective is not None:
        body.update(effective)
    else:
        body.update({"level": "none", "policy": None, "steps": []})
    return Response(body)


# ----------------------------------------------------- identifier-only create --

@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("services.write")])
def service_identifier_create(request):
    """Create a service by identifier ONLY: the system generates the
    public_id; the admin fills in router/source, quota, actions and group
    afterwards (PATCH). See core.services_services.create_service_identifier."""
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    ser = IdentifierCreateSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        svc = create_service_identifier(ser.validated_data, admin)
    except ServicesError as exc:
        return _err(exc)
    return Response(service_to_dict(svc), status=status.HTTP_201_CREATED)
