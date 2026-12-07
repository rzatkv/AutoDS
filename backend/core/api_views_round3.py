"""API views for the 2026-11-30 round 3 (dashboard widgets / menus /
WHMCS module rework + §9 items 16–18).

Auth follows the established shape: SessionAuthentication (Bearer token)
+ with_perm, per endpoint. Three exceptions: the customer usage endpoint
(GET /whmcs/services/<id>/usage) also accepts the WHMCS SSO/HMAC auth
the iframe client area already uses (the old summary shape is preserved
when no ?range= is given), the shape-check endpoint
(POST /whmcs/services/<id>/shape-check) also accepts the WHMCS module's
HMAC auth (the module calls it with {bandwidth_mbps, type} and its
WHMCS service id; without HMAC the module's check silently fell back
to its mock and the shape-apply endpoint was never reached), and the
inbound webhook endpoint (POST /api/v1/webhooks/inbound) is public and
HMAC-verified instead.

Customer-facing WHMCS responses NEVER include the Shape value (or any
admin-only service field): they go through ``service_usage_points`` /
``service_logs`` only.
"""
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import (
    api_view, authentication_classes, permission_classes,
)
from rest_framework.response import Response

from core.api_serializers_round3 import (
    ApiKeyCreateSerializer,
    CustomerActionSerializer,
    CustomerGroupSerializer,
    CustomerGroupUpdateSerializer,
    DashboardLayoutSerializer,
    DeviceActionShellSerializer,
    DeviceActionShellUpdateSerializer,
    ModuleSettingsSerializer,
    ServiceGroupActionSerializer,
    ShapeCheckSerializer,
    SyncIntervalSerializer,
    TestSendSerializer,
    TrafficPackageSerializer,
    TrafficPackageUpdateSerializer,
    WebhookSettingsSerializer,
)
from core.auth_permissions import SessionAuthentication, with_perm
from core.models import (
    TrafficPackage,
    WebhookSettings,
    WidgetSettings,
)
from core.models_generated import ApiKeys, CustomerGroups, Services
from core.services_common import ServicesError
from core.services_new import (
    admin_has_perm,
    update_widget_settings,
    widget_settings_out,
)
from core.services_round import (
    customer_get,
    group_get,
)
from core.services_round3 import (
    action_logs_list,
    action_shell_create,
    action_shell_out,
    action_shell_update,
    action_shells_list,
    active_devices,
    api_key_create,
    api_key_revoke,
    api_keys_list,
    apply_inbound_event,
    assign_action_to_customer,
    assign_action_to_customer_group,
    assign_action_to_service,
    assign_action_to_service_group,
    customer_group_create,
    customer_group_out,
    customer_group_update,
    dashboard_layout_get,
    dashboard_layout_put,
    dashboard_stats,
    get_sync_interval,
    high_usage_services,
    hourly_traffic,
    inbound_accepted_events,
    last_activated_packages,
    log_module,
    module_logs_list,
    module_settings,
    module_settings_out,
    nfsen_consumed,
    package_create,
    package_out,
    package_update,
    recent_customers,
    resolve_device,
    service_logs,
    service_usage_points,
    shape_check,
    shape_policy_for_bandwidth,
    test_send_webhook,
    traffic_records_for_service,
    purchased_traffic_list,
    update_module_settings,
    update_sync_settings,
    update_webhook_settings2,
    verify_inbound_signature,
    webhook_deliveries_list,
    webhook_settings_out2,
)
from core.services_new import _singleton as _get_singleton
from core.services_round3 import _dec as _decrypt_secret
from core.services_services import get_service_by_uuid_or_id


def _admin(request):
    admin = request.user
    if admin is None or not getattr(admin, "id", None):
        return None
    return admin


def _need_auth(request):
    return _admin(request)


def _err(exc):
    if isinstance(exc, ServicesError):
        return Response({"detail": exc.message}, status=exc.status)
    return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)


def _not_found(what):
    return Response({"detail": what + " not found"},
                    status=status.HTTP_404_NOT_FOUND)


def _unauthorized():
    return Response({"detail": "authentication required"},
                    status=status.HTTP_401_UNAUTHORIZED)


def _resolve_service(value):
    svc = get_service_by_uuid_or_id(value)
    if svc is not None:
        return svc
    return Services.objects.filter(public_id=str(value or "").strip()).first()


def _limit(request, default=10, maximum=50):
    try:
        limit = int(request.query_params.get("limit", default))
    except (TypeError, ValueError):
        limit = default
    return max(1, min(maximum, limit))


# --------------------------------------------------------------- dashboard --

@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("services.read")])
def dashboard_stats_view(request):
    if _need_auth(request) is None:
        return _unauthorized()
    return Response(dashboard_stats())


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("services.read")])
def dashboard_recent_customers(request):
    if _need_auth(request) is None:
        return _unauthorized()
    return Response({"customers": recent_customers(_limit(request))})


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("services.read")])
def dashboard_high_usage(request):
    if _need_auth(request) is None:
        return _unauthorized()
    return Response({"services": high_usage_services(_limit(request))})


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("services.read")])
def dashboard_active_devices(request):
    if _need_auth(request) is None:
        return _unauthorized()
    return Response({"devices": active_devices()})


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("services.read")])
def dashboard_last_packages(request):
    if _need_auth(request) is None:
        return _unauthorized()
    return Response({"packages": last_activated_packages(_limit(request))})


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("services.read")])
def dashboard_hourly_traffic_view(request):
    if _need_auth(request) is None:
        return _unauthorized()
    return Response({"hours": hourly_traffic()})


@api_view(["GET", "PUT"])
@authentication_classes([SessionAuthentication])
@permission_classes([])
def dashboard_layout(request):
    """Per-admin layout: any authenticated admin, own row only."""
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    if request.method == "GET":
        return Response(dashboard_layout_get(admin))
    ser = DashboardLayoutSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        return Response(dashboard_layout_put(admin, ser.validated_data))
    except ServicesError as exc:
        return _err(exc)


# --------------------------------------------------------------- customers --

@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("services.write")])
def customer_action_assign(request, customer_id):
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    customer = customer_get(customer_id)
    if customer is None:
        return _not_found("customer")
    ser = CustomerActionSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        policy = assign_action_to_customer(
            customer, ser.validated_data.get("action_id"),
            ser.validated_data.get("action_type"))
    except ServicesError as exc:
        return _err(exc)
    return Response({"customer_id": customer.id, "action_id": policy.id,
                     "action_type": policy.action})


# ---------------------------------------------------------- customer groups --

@api_view(["GET", "POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("policies.read")])
def customer_groups_list_create(request):
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    if request.method == "GET":
        return Response({"groups": [
            customer_group_out(g) for g in CustomerGroups.objects.filter(
                deleted_at__isnull=True).order_by("name")]})
    if not admin_has_perm(admin, "policies.write"):
        return Response({"detail": "permission denied"},
                        status=status.HTTP_403_FORBIDDEN)
    ser = CustomerGroupSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        group = customer_group_create(ser.validated_data, admin)
    except ServicesError as exc:
        return _err(exc)
    return Response(customer_group_out(group), status=status.HTTP_201_CREATED)


@api_view(["GET", "PUT", "DELETE"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("policies.read")])
def customer_group_detail(request, group_id):
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    group = CustomerGroups.objects.filter(
        id=group_id, deleted_at__isnull=True).first()
    if group is None:
        return _not_found("customer group")
    if request.method == "GET":
        return Response(customer_group_out(group))
    if not admin_has_perm(admin, "policies.write"):
        return Response({"detail": "permission denied"},
                        status=status.HTTP_403_FORBIDDEN)
    if request.method == "DELETE":
        group.deleted_at = timezone.now()
        group.save(update_fields=["deleted_at"])
        return Response({"status": "deleted"})
    ser = CustomerGroupUpdateSerializer(data=request.data, partial=True)
    ser.is_valid(raise_exception=True)
    try:
        group = customer_group_update(group, ser.validated_data)
    except ServicesError as exc:
        return _err(exc)
    return Response(customer_group_out(group))


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("policies.write")])
def customer_group_actions(request, group_id):
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    group = CustomerGroups.objects.filter(
        id=group_id, deleted_at__isnull=True).first()
    if group is None:
        return _not_found("customer group")
    ser = CustomerActionSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        policy = assign_action_to_customer_group(
            group, ser.validated_data.get("action_id"),
            ser.validated_data.get("action_type"))
    except ServicesError as exc:
        return _err(exc)
    return Response({"group_id": group.id, "action_id": policy.id,
                     "action_type": policy.action})


# ----------------------------------------------------------------- traffic --

@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("services.read")])
def traffic_purchased(request):
    if _need_auth(request) is None:
        return _unauthorized()
    return Response({"items": purchased_traffic_list(_limit(request, 100, 500))})


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("services.read")])
def traffic_records(request):
    if _need_auth(request) is None:
        return _unauthorized()
    service_id = request.query_params.get("service_id")
    if not service_id:
        return Response({"detail": "service_id is required"},
                        status=status.HTTP_400_BAD_REQUEST)
    svc = _resolve_service(service_id)
    if svc is None:
        return _not_found("service")
    return Response({"records": traffic_records_for_service(svc)})


# ------------------------------------------------------------ device shells --

@api_view(["GET", "POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("services.read")])
def device_action_shells(request, device_id):
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    dev = resolve_device(device_id)
    if dev is None:
        return _not_found("device")
    if request.method == "GET":
        return Response({"shells": action_shells_list(dev)})
    if not admin_has_perm(admin, "services.write"):
        return Response({"detail": "permission denied"},
                        status=status.HTTP_403_FORBIDDEN)
    ser = DeviceActionShellSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        row = action_shell_create(dev, ser.validated_data)
    except ServicesError as exc:
        return _err(exc)
    return Response(action_shell_out(row), status=status.HTTP_201_CREATED)


@api_view(["GET", "PUT", "DELETE"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("services.read")])
def device_action_shell_detail(request, device_id, shell_id):
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    dev = resolve_device(device_id)
    if dev is None:
        return _not_found("device")
    from core.models import DeviceActionShell
    row = DeviceActionShell.objects.filter(id=shell_id, device=dev).first()
    if row is None:
        return _not_found("action shell")
    if request.method == "GET":
        return Response(action_shell_out(row))
    if not admin_has_perm(admin, "services.write"):
        return Response({"detail": "permission denied"},
                        status=status.HTTP_403_FORBIDDEN)
    if request.method == "DELETE":
        row.delete()
        return Response({"status": "deleted"})
    ser = DeviceActionShellUpdateSerializer(data=request.data, partial=True)
    ser.is_valid(raise_exception=True)
    try:
        row = action_shell_update(row, ser.validated_data)
    except ServicesError as exc:
        return _err(exc)
    return Response(action_shell_out(row))


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("nfsen.read")])
def nfsen_consumed_view(request):
    if _need_auth(request) is None:
        return _unauthorized()
    try:
        return Response(nfsen_consumed({
            "interface": request.query_params.get("interface"),
            "ip": request.query_params.get("ip"),
            "ip_start": request.query_params.get("ip_start"),
            "ip_end": request.query_params.get("ip_end"),
        }))
    except ServicesError as exc:
        return _err(exc)


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("services.read")])
def actions_log_view(request):
    if _need_auth(request) is None:
        return _unauthorized()
    return Response({"items": action_logs_list(_limit(request, 100, 500))})


# ------------------------------------------------------------ service actions --

@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("services.write")])
def service_action_assign(request, service_id):
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    svc = _resolve_service(service_id)
    if svc is None:
        return _not_found("service")
    ser = CustomerActionSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        policy = assign_action_to_service(
            svc, ser.validated_data.get("action_id"),
            ser.validated_data.get("action_type"))
    except ServicesError as exc:
        return _err(exc)
    return Response({"service_id": svc.id, "public_id": svc.public_id,
                     "action_id": policy.id, "action_type": policy.action})


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("policies.write")])
def service_group_action_assign(request, group_id):
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    group = group_get(group_id)
    if group is None:
        return _not_found("service group")
    ser = ServiceGroupActionSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        policy = assign_action_to_service_group(
            group, ser.validated_data.get("action_id"),
            ser.validated_data.get("action_type"))
    except ServicesError as exc:
        return _err(exc)
    return Response({"group_id": group.id, "action_id": policy.id,
                     "action_type": policy.action})


# ----------------------------------------------------------- WHMCS: packages --

@api_view(["GET", "POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("services.read")])
def module_packages(request):
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    if request.method == "GET":
        return Response({"packages": [
            package_out(p) for p in TrafficPackage.objects.all().order_by("id")]})
    if not admin_has_perm(admin, "services.write"):
        return Response({"detail": "permission denied"},
                        status=status.HTTP_403_FORBIDDEN)
    ser = TrafficPackageSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        pkg = package_create(ser.validated_data, admin)
    except ServicesError as exc:
        return _err(exc)
    return Response(package_out(pkg), status=status.HTTP_201_CREATED)


@api_view(["GET", "PUT", "DELETE"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("services.read")])
def module_package_detail(request, package_id):
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    pkg = TrafficPackage.objects.filter(id=package_id).first()
    if pkg is None:
        return _not_found("package")
    if request.method == "GET":
        return Response(package_out(pkg))
    if not admin_has_perm(admin, "services.write"):
        return Response({"detail": "permission denied"},
                        status=status.HTTP_403_FORBIDDEN)
    if request.method == "DELETE":
        pkg.delete()
        return Response({"status": "deleted"})
    ser = TrafficPackageUpdateSerializer(data=request.data, partial=True)
    ser.is_valid(raise_exception=True)
    try:
        pkg = package_update(pkg, ser.validated_data)
    except ServicesError as exc:
        return _err(exc)
    return Response(package_out(pkg))


# ----------------------------------------------------------- WHMCS: settings --

@api_view(["GET", "PUT"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def module_settings_view(request):
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    if request.method == "GET":
        return Response(module_settings_out(module_settings()))
    ser = ModuleSettingsSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        cfg = update_module_settings(ser.validated_data, admin)
    except ServicesError as exc:
        return _err(exc)
    return Response(module_settings_out(cfg))


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def whmcs_module_info(request):
    """About/Downloads pages (GET /whmcs/module/info): the SHIPPED module
    version + ZIP filename. The module moved to its own repo
    (rzatkv/AutoDS-WHMCS, restructure 1.1.4) and is no longer built by
    the panel — bump this only together with a shipped module version
    from that repo, or the Downloads link 404s."""
    if _need_auth(request) is None:
        return _unauthorized()
    return Response({
        "version": "1.1.4",
        "filename": "autods-whmcs-module-1.1.4.zip",
        "name": "AutoDS Traffic WHMCS Module",
    })


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("services.read")])
def module_logs_view(request):
    if _need_auth(request) is None:
        return _unauthorized()
    try:
        return Response({"items": module_logs_list(
            request.query_params.get("category"))})
    except ServicesError as exc:
        return _err(exc)


# ------------------------------------------------- WHMCS: customer-facing --

def _whmcs_customer_auth(request, service_id):
    """Admin session first; else the WHMCS SSO/HMAC auth the iframe
    client area already uses. Returns (admin_or_None, error_response)."""
    admin = None
    try:
        result = SessionAuthentication().authenticate(request)
        if result is not None:
            admin = result[0]
    except Exception:
        admin = None
    if admin is not None:
        if not admin_has_perm(admin, "services.read"):
            return None, Response({"detail": "permission denied"},
                                  status=status.HTTP_403_FORBIDDEN)
        return admin, None
    try:
        from api_security.whmcs_views import _sso_usage_auth
        _sso_usage_auth(request, int(service_id))
    except Exception as exc:
        from api_security.whmcs_verify import AutoDSApiError
        if isinstance(exc, AutoDSApiError):
            return None, Response({"detail": exc.detail}, status=exc.status)
        return None, Response({"detail": "authentication required"},
                              status=status.HTTP_401_UNAUTHORIZED)
    return None, None


@api_view(["GET"])
@authentication_classes([])
@permission_classes([])
def whmcs_service_usage(request, service_id):
    """Customer usage graph. ?range=6h|daily|2d|1m|3m returns points; with
    no range the legacy summary shape is preserved for the WHMCS iframe.
    Enforced (§9 item 18): 403 {"error": "hidden_by_admin"} when the admin
    turned the usage graph off. No Shape data in any response.
    The WHMCS module calls this endpoint with its WHMCS service id,
    which _resolve_service does not know (UUID / DB id / public id
    only) — so a numeric id that resolves nothing falls back to a
    whmcs_service_id lookup. Panel callers are unaffected: the
    fallback only runs when the normal resolution already failed."""
    svc = _resolve_service(service_id)
    if svc is None and str(service_id or "").strip().isdigit():
        svc = Services.objects.filter(
            whmcs_service_id=int(str(service_id).strip())).first()
    if svc is None:
        return _not_found("service")
    _admin_or_none, error = _whmcs_customer_auth(request, svc.id)
    if error is not None:
        return error
    if not module_settings().show_usage_graph:
        return Response({"error": "hidden_by_admin"},
                        status=status.HTTP_403_FORBIDDEN)
    range_name = request.query_params.get("range")
    if not range_name:
        from core.services_whmcs import usage_summary
        return Response(usage_summary(int(svc.id)))
    try:
        return Response({"points": service_usage_points(svc, range_name)})
    except ServicesError as exc:
        return _err(exc)


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("services.read")])
def whmcs_service_logs(request, service_id):
    """Customer usage + purchase logs. Enforced (§9 item 18): a section
    whose toggle is off is OMITTED entirely (key absent, not empty)."""
    if _need_auth(request) is None:
        return _unauthorized()
    svc = _resolve_service(service_id)
    if svc is None:
        return _not_found("service")
    cfg = module_settings()
    logs = service_logs(svc)
    out = {}
    if cfg.show_usage_log:
        out["usage_log"] = logs["usage_log"]
    if cfg.show_purchase_log:
        out["purchase_log"] = logs["purchase_log"]
    return Response(out)


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([])
def whmcs_service_shape_check(request, service_id):
    """Shape check for one service. Two callers, both kept working:

    * The panel (admin session + "services.write", {policy,
      direction} body, service resolved by UUID / DB id / public
      id as before).
    * The WHMCS module (HMAC + X-API-Key, {bandwidth_mbps, type}
      body, service resolved by WHMCS service id like the other
      module routes). The module's check used to fail BOTH the auth
      (admin session required) and the fields (policy/direction
      expected) — so it silently fell back to its mock device check
      and the shape-apply endpoint was never reached. The module
      form maps to the same policy string shape-apply uses, so the
      already-configured detection agrees across the two calls.
    """
    # HMAC first (module); any failure falls through to the admin
    # session branch, which 401s when there is no session either.
    hmac_ok = False
    try:
        from api_security.whmcs_verify import verify_request

        verify_request(request, "POST", request.path, request.body or b"")
        hmac_ok = True
    except Exception:
        hmac_ok = False
    if hmac_ok:
        try:
            svc = Services.objects.filter(
                whmcs_service_id=int(str(service_id).strip())).first()
        except (TypeError, ValueError):
            svc = None
    else:
        admin = _need_auth(request)
        if admin is None:
            return _unauthorized()
        if not admin_has_perm(admin, "services.write"):
            return Response({"detail": "permission denied"},
                            status=status.HTTP_403_FORBIDDEN)
        svc = _resolve_service(service_id)
    if svc is None:
        return _not_found("service")
    data = request.data if isinstance(request.data, dict) else {}
    if "bandwidth_mbps" in data or "type" in data:
        direction = str(data.get("type") or "").strip().lower()
        try:
            policy = shape_policy_for_bandwidth(
                data.get("bandwidth_mbps"), direction)
        except ValueError as exc:
            return _err(ServicesError(str(exc), 400))
    else:
        ser = ShapeCheckSerializer(data=data)
        ser.is_valid(raise_exception=True)
        policy = ser.validated_data["policy"]
        direction = ser.validated_data["direction"]
    try:
        return Response(shape_check(svc, policy, direction))
    except ServicesError as exc:
        return _err(exc)


# ---------------------------------------------------------------- settings --

@api_view(["GET", "PUT"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def widget_settings_view(request):
    """GET/PUT /settings/widgets — {"rows_visible": int}, default 5,
    clamped 1..20. (The news_items control is dropped: no news widget.)"""
    if request.method == "GET":
        if _need_auth(request) is None:
            return _unauthorized()
        cfg, _ = WidgetSettings.objects.get_or_create(id=1, defaults={})
        return Response(widget_settings_out(cfg))
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    from core.api_serializers_new import WidgetSettingsSerializer
    ser = WidgetSettingsSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        cfg = update_widget_settings(ser.validated_data, admin)
    except ServicesError as exc:
        return _err(exc)
    return Response(widget_settings_out(cfg))


@api_view(["GET", "POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def api_keys_view(request):
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    if request.method == "GET":
        return Response({"keys": api_keys_list()})
    ser = ApiKeyCreateSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        out = api_key_create(
            ser.validated_data, admin,
            rotate_from=ser.validated_data.get("rotate_from"))
    except ServicesError as exc:
        return _err(exc)
    return Response(out, status=status.HTTP_201_CREATED)


@api_view(["DELETE"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def api_key_delete(request, key_id):
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    row = ApiKeys.objects.filter(id=key_id).first()
    if row is None:
        return _not_found("api key")
    api_key_revoke(row)
    return Response({"status": "deleted"})


@api_view(["GET", "PUT"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def sync_interval_view(request):
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    if request.method == "GET":
        return Response({"interval_minutes": get_sync_interval()})
    ser = SyncIntervalSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        cfg = update_sync_settings(ser.validated_data, admin)
    except ServicesError as exc:
        return _err(exc)
    return Response({"interval_minutes": int(cfg.interval_minutes)})


# ------------------------------------------------------- webhooks (§9.17) --

@api_view(["GET", "PUT"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def webhook_settings_view(request):
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    cfg = _get_singleton(WebhookSettings)
    if request.method == "GET":
        return Response(webhook_settings_out2(cfg, request))
    ser = WebhookSettingsSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        cfg = update_webhook_settings2(ser.validated_data, admin)
    except ServicesError as exc:
        return _err(exc)
    return Response(webhook_settings_out2(cfg, request))


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def webhook_test_send(request):
    admin = _need_auth(request)
    if admin is None:
        return _unauthorized()
    ser = TestSendSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        return Response(test_send_webhook(ser.validated_data["event"]))
    except ServicesError as exc:
        return _err(exc)


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def webhook_deliveries_view(request):
    if _need_auth(request) is None:
        return _unauthorized()
    try:
        return Response({"items": webhook_deliveries_list({
            "direction": request.query_params.get("direction"),
            "event": request.query_params.get("event"),
            "status": request.query_params.get("status"),
        })})
    except ServicesError as exc:
        return _err(exc)


@api_view(["POST"])
@authentication_classes([])
@permission_classes([])
def webhook_inbound(request):
    """Inbound receiving endpoint (item 17c): HMAC-verified, fail closed.
    401 bad/missing signature (logged), 403 inbound disabled, 404 event
    not accepted. Applies the event and logs the receipt."""
    from core.models import WebhookDelivery
    cfg = _get_singleton(WebhookSettings)
    body = request.body or b""
    headers = {k: v for k, v in request.headers.items()}
    try:
        import json as _json
        payload = _json.loads(body.decode("utf-8")) if body else {}
        if not isinstance(payload, dict):
            raise ValueError("payload must be an object")
    except ValueError:
        WebhookDelivery.objects.create(
            direction="inbound", event="unknown",
            target_or_source="whmcs", status="failed",
            attempts=0, error="invalid JSON body")
        return Response({"detail": "invalid JSON body"},
                        status=status.HTTP_400_BAD_REQUEST)
    event = str(payload.get("event") or "")
    secret = _decrypt_secret(cfg.inbound_secret_enc)
    ok, reason = verify_inbound_signature(body, headers, secret)
    if not ok:
        WebhookDelivery.objects.create(
            direction="inbound", event=event or "unknown",
            target_or_source="whmcs", status="failed",
            attempts=0, error=reason)
        log_module("webhook", "Inbound webhook rejected: %s" % reason)
        return Response({"detail": reason}, status=status.HTTP_401_UNAUTHORIZED)
    if not cfg.inbound_enabled:
        WebhookDelivery.objects.create(
            direction="inbound", event=event, target_or_source="whmcs",
            status="failed", attempts=0, error="inbound webhooks disabled")
        return Response({"detail": "inbound webhooks disabled"},
                        status=status.HTTP_403_FORBIDDEN)
    if event not in inbound_accepted_events(cfg):
        WebhookDelivery.objects.create(
            direction="inbound", event=event, target_or_source="whmcs",
            status="failed", attempts=0, error="event not accepted")
        return Response({"detail": "event not accepted"},
                        status=status.HTTP_404_NOT_FOUND)
    applied, detail = apply_inbound_event(event, payload)
    WebhookDelivery.objects.create(
        direction="inbound", event=event, target_or_source="whmcs",
        status="delivered", attempts=1,
        delivered_at=timezone.now())
    log_module("webhook", "Inbound %s received (%s)" % (event, detail))
    return Response({"ok": True, "event": event, "applied": applied,
                     "detail": detail})
