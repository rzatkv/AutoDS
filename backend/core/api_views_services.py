"""Phase-5 API views — services, operations, usage, reports, devices, NfSen health.

Auth follows ``core.api_views_phase4`` exactly in shape: ``@api_view`` +
``@authentication_classes([...])`` + ``@permission_classes([...])`` with
``with_perm(...)`` from ``core.auth_permissions``. Two deliberate deviations,
both required by the error contract of this task (401 unauthenticated vs 403
without permission):

* Phase4's plain ``SessionAuthentication`` + ``with_perm`` answers 403 for
  anonymous requests: DRF 3.16 coerces ``NotAuthenticated`` to 403 when no
  authenticator supplies a ``WWW-Authenticate`` challenge, and
  ``SessionAuthentication`` defines no ``authenticate_header``. The
  ``BearerSessionAuthentication`` subclass below adds ``Bearer`` as the
  challenge, so unauthenticated requests get a real 401.
* The ``_perm`` wrapper subclasses the ``with_perm`` class and raises
  ``NotAuthenticated`` (401) for anonymous requests while keeping 403 for
  authenticated admins that lack the permission.
"""
import ipaddress

from rest_framework.decorators import (
    api_view, authentication_classes, permission_classes,
)
from rest_framework.exceptions import NotAuthenticated
from rest_framework.permissions import BasePermission
from rest_framework.response import Response

from core.api_serializers_services import (
    ChangePackageSerializer,
    DeviceUpdateSerializer,
    ManualServiceCreateSerializer,
    PolicyRequestSerializer,
    RenewSerializer,
    ReportExportSerializer,
    ResetQuotaSerializer,
    ServiceCreateSerializer,
    ServicePatchSerializer,
    ServiceSerializer,
    UsageCorrectionSerializer,
)
from core.auth_permissions import SessionAuthentication, with_perm
from core.models_generated import (
    Devices,
    RolePermissions,
    Services,
)
from core.services_services import (
    SYSTEM_DEFAULT_TRAFFIC_BASIS_CHOICES,
    ServicesError,
    alerts_list,
    apply_policy_service,
    change_package_service,
    change_service_status,
    check_quota_and_fire,
    create_correction,
    create_manual_service,
    create_operation,
    create_service,
    delete_device,
    delete_service,
    device_to_dict,
    export_report,
    get_default_traffic_basis,
    get_device_by_uuid,
    get_operation,
    get_service_by_uuid,
    get_source_by_uuid,
    near_quota_services,
    nfsen_health,
    patch_service,
    provision_service,
    release_service,
    set_default_traffic_basis,
    update_device,
    peak_analysis,
    rank_consumers,
    renew_service,
    report_traffic,
    reset_quota_service,
    restricted_services,
    service_to_dict,
    suspend_service,
    terminate_service,
    test_device_connection,
    unsuspend_service,
    usage_buckets,
    usage_summary_for,
    _parse_dt,
)


class BearerSessionAuthentication(SessionAuthentication):
    """SessionAuthentication with a WWW-Authenticate challenge. DRF coerces
    NotAuthenticated to 403 when no authenticator supplies a challenge; the
    Bearer challenge keeps unauthenticated requests at a real 401."""

    def authenticate_header(self, request):
        return "Bearer"


def _perm(code):
    """with_perm(...) that answers 401 (not 403) for anonymous requests."""

    base = with_perm(code)

    class _P(base):
        def has_permission(self, request, view):
            if request.user is None or not getattr(request.user, "id", None):
                raise NotAuthenticated("authentication required")
            return super().has_permission(request, view)

    return _P


class _MethodPerm(BasePermission):
    """services.read for safe methods, services.write for writes (used by the
    combined GET+POST /services and GET+PATCH /services/{id} views)."""

    def has_permission(self, request, view):
        if request.user is None or not getattr(request.user, "id", None):
            raise NotAuthenticated("authentication required")
        code = "services.write" if request.method in ("POST", "PATCH", "PUT", "DELETE") \
            else "services.read"
        return RolePermissions.objects.filter(
            role_id__admin_roles_role_id_set__admin_id=request.user.id,
            permission_id__code=code,
        ).exists()


def _admin(request):
    admin = request.user
    return admin if admin is not None and getattr(admin, "id", None) else None


def _auth_error():
    return Response({"detail": "authentication required"}, status=401)


def _missing(what):
    return Response({"detail": what + " not found"}, status=404)


def _err(exc):
    if isinstance(exc, ServicesError):
        return Response({"detail": exc.message}, status=exc.status)
    return Response({"detail": str(exc)}, status=400)


def _service_or_404(service_id):
    svc = get_service_by_uuid(service_id)
    if svc is None:
        return None, _missing("service")
    return svc, None


def _limit(request):
    raw = request.query_params.get("limit", "50")
    try:
        limit = int(raw)
    except (TypeError, ValueError):
        raise ServicesError("limit must be an integer", 400)
    if limit < 1 or limit > 200:
        raise ServicesError("limit must be between 1 and 200", 400)
    return limit


def _cursor(request):
    raw = request.query_params.get("cursor")
    if raw is None:
        return 0
    try:
        offset = int(raw)
    except (TypeError, ValueError):
        raise ServicesError("cursor must be an integer offset", 400)
    if offset < 0:
        raise ServicesError("cursor must be >= 0", 400)
    return offset


def _date_range(request):
    date_from = _parse_dt(request.query_params.get("from"))
    date_to = _parse_dt(request.query_params.get("to"))
    if request.query_params.get("from") and date_from is None:
        raise ServicesError("invalid 'from' date-time", 400)
    if request.query_params.get("to") and date_to is None:
        raise ServicesError("invalid 'to' date-time", 400)
    if date_from and date_to and date_to < date_from:
        raise ServicesError("'to' must not be before 'from'", 400)
    return date_from, date_to


# ---------------------------------------------------------------------------
# Services
# ---------------------------------------------------------------------------

@api_view(["GET", "POST"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([_MethodPerm])
def services_list_create(request):
    if _admin(request) is None:
        return _auth_error()
    if request.method == "POST":
        # Manual create (§6 follow-up): origin="manual" takes the manual
        # path (package + quota + customer only; ids/period generated
        # server-side). Anything else is the WHMCS-identified create.
        if isinstance(request.data, dict) and request.data.get("origin") == "manual":
            ser = ManualServiceCreateSerializer(data=request.data)
            ser.is_valid(raise_exception=True)
            try:
                svc = create_manual_service(ser.validated_data, _admin(request))
            except ServicesError as exc:
                return _err(exc)
            return Response(ServiceSerializer(svc).data, status=201)
        ser = ServiceCreateSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        try:
            svc = create_service(ser.validated_data, _admin(request))
        except ServicesError as exc:
            return _err(exc)
        return Response(ServiceSerializer(svc).data, status=201)

    try:
        limit = _limit(request)
        offset = _cursor(request)
    except ServicesError as exc:
        return _err(exc)
    qs = Services.objects.all().order_by("id")
    status = request.query_params.get("status")
    if status:
        if status not in ("pending", "active", "suspended", "inactive",
                          "seized", "expired", "terminated", "action_failed"):
            return Response({"detail": "invalid status"}, status=400)
        qs = qs.filter(status=status)
    if request.query_params.get("client_id"):
        try:
            client_id = int(request.query_params["client_id"])
        except ValueError:
            return Response({"detail": "client_id must be an integer"}, status=400)
        qs = qs.filter(customer_id__whmcs_client_id=client_id)
    if request.query_params.get("public_id"):
        qs = qs.filter(public_id=request.query_params["public_id"])
    if request.query_params.get("nfsen_source_id"):
        raw = get_source_by_uuid(request.query_params["nfsen_source_id"])
        if raw is None:
            return Response({"detail": "nfsen_source_id not found"}, status=400)
        qs = qs.filter(nfsen_source_id=raw)
    rows = list(qs)
    if request.query_params.get("ip"):
        try:
            ip = ipaddress.ip_address(request.query_params["ip"])
        except ValueError:
            return Response({"detail": "ip must be a valid IP address"}, status=400)
        from core.models_generated import IpRanges
        wanted = set()
        for rng in IpRanges.objects.all():
            try:
                network = ipaddress.ip_network(rng.cidr, strict=False)
            except ValueError:
                continue
            if ip.version == network.version and ip in network:
                wanted.add(rng.service_id_id)
        rows = [s for s in rows if s.id in wanted]
    page = rows[offset:offset + limit]
    next_cursor = str(offset + limit) if offset + limit < len(rows) else None
    return Response({
        "data": [service_to_dict(s) for s in page],
        "next_cursor": next_cursor,
    })


@api_view(["GET", "PUT", "PATCH", "DELETE"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([_MethodPerm])
def service_detail(request, service_id):
    if _admin(request) is None:
        return _auth_error()
    svc, error = _service_or_404(service_id)
    if error is not None:
        return error
    if request.method == "GET":
        return Response(service_to_dict(svc))
    if request.method == "DELETE":
        # §6: admin delete archives the service (never hard-deleted).
        try:
            svc = delete_service(svc, _admin(request))
        except ServicesError as exc:
            return _err(exc)
        return Response({"status": "deleted", "service_id": service_id})
    ser = ServicePatchSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    values = dict(ser.validated_data)
    try:
        # Round 3 (service statuses): a status change goes through
        # change_service_status — suspend/unsuspend keep their WHMCS
        # action + outbox sync, seized requires a reason, and leaving
        # 'seized' clears the stored reason. A bare seized_reason only
        # updates the reason of an already-seized service.
        target = values.pop("status", None)
        reason = values.pop("seized_reason", None)
        if target is not None:
            svc = change_service_status(svc, target, reason, _admin(request))
        elif reason is not None:
            if svc.status != "seized":
                return Response(
                    {"detail": "seized_reason only applies to a seized service"},
                    status=400)
            svc = change_service_status(svc, "seized", reason, _admin(request))
        if values:
            svc = patch_service(svc, values, _admin(request))
    except ServicesError as exc:
        return _err(exc)
    return Response(service_to_dict(svc))


def _lifecycle(request, service_id, handler):
    if _admin(request) is None:
        return _auth_error()
    svc, error = _service_or_404(service_id)
    if error is not None:
        return error
    try:
        ref = handler(svc, _admin(request))
    except ServicesError as exc:
        return _err(exc)
    return Response(ref, status=202)


@api_view(["POST"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([_perm("services.write")])
def service_suspend(request, service_id):
    return _lifecycle(request, service_id,
                      lambda svc, admin: suspend_service(svc, admin))


@api_view(["POST"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([_perm("services.write")])
def service_unsuspend(request, service_id):
    return _lifecycle(request, service_id,
                      lambda svc, admin: unsuspend_service(svc, admin))


@api_view(["POST"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([_perm("services.write")])
def service_terminate(request, service_id):
    return _lifecycle(request, service_id,
                      lambda svc, admin: terminate_service(svc, admin))


@api_view(["POST"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([_perm("services.write")])
def service_renew(request, service_id):
    if _admin(request) is None:
        return _auth_error()
    svc, error = _service_or_404(service_id)
    if error is not None:
        return error
    ser = RenewSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        ref = renew_service(svc, ser.validated_data, _admin(request))
    except ServicesError as exc:
        return _err(exc)
    return Response(ref, status=202)


@api_view(["POST"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([_perm("services.write")])
def service_reset_quota(request, service_id):
    if _admin(request) is None:
        return _auth_error()
    svc, error = _service_or_404(service_id)
    if error is not None:
        return error
    ser = ResetQuotaSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        ref = reset_quota_service(svc, ser.validated_data["period_start"],
                                  _admin(request))
    except ServicesError as exc:
        return _err(exc)
    return Response(ref, status=202)


@api_view(["POST"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([_perm("services.write")])
def service_change_package(request, service_id):
    if _admin(request) is None:
        return _auth_error()
    svc, error = _service_or_404(service_id)
    if error is not None:
        return error
    ser = ChangePackageSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        ref = change_package_service(svc, ser.validated_data, _admin(request))
    except ServicesError as exc:
        return _err(exc)
    return Response(ref, status=202)


@api_view(["POST"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([_perm("services.write")])
def service_provision(request, service_id):
    """Core spec step 4 — «راه اندازی سرویس»: SSH to the service's
    router and run the Shape shell when a Shape is set (no shell when
    Shape is 0/unset). Returns the operation ref + provision result
    (provisioned, shell_executed, execution_id, output tail)."""
    if _admin(request) is None:
        return _auth_error()
    svc, error = _service_or_404(service_id)
    if error is not None:
        return error
    try:
        result = provision_service(svc, _admin(request))
    except ServicesError as exc:
        return _err(exc)
    return Response(result, status=202)


@api_view(["POST"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([_perm("services.write")])
def service_release(request, service_id):
    """Core spec steps 7–8 — «آزاد سازی»: run the PAIRED release
    shell of the limiting action that fired for this service. A
    plain no-op (released False + reason) when nothing fired — never
    a fake release."""
    if _admin(request) is None:
        return _auth_error()
    svc, error = _service_or_404(service_id)
    if error is not None:
        return error
    result = release_service(svc, _admin(request))
    return Response(result, status=200)


@api_view(["POST"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([_perm("services.write")])
def service_quota_check(request, service_id):
    """Re-evaluate the quota trigger for one service on demand (same
    check the NfSen puller runs when a pull shows the quota
    reached)."""
    if _admin(request) is None:
        return _auth_error()
    svc, error = _service_or_404(service_id)
    if error is not None:
        return error
    return Response(check_quota_and_fire(svc, _admin(request)), status=200)


@api_view(["POST"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([_perm("services.write")])
def service_apply_policy(request, service_id):
    if _admin(request) is None:
        return _auth_error()
    svc, error = _service_or_404(service_id)
    if error is not None:
        return error
    ser = PolicyRequestSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        ref = apply_policy_service(svc, ser.validated_data, _admin(request))
    except ServicesError as exc:
        return _err(exc)
    return Response(ref, status=202)


# ---------------------------------------------------------------------------
# Operations
# ---------------------------------------------------------------------------

@api_view(["GET"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([_perm("services.read")])
def operation_detail(request, op_id):
    if _admin(request) is None:
        return _auth_error()
    op = get_operation(op_id)
    if op is None:
        return _missing("operation")
    return Response(op)


# ---------------------------------------------------------------------------
# Usage
# ---------------------------------------------------------------------------

@api_view(["GET"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([_perm("usage.read")])
def service_usage(request, service_id):
    if _admin(request) is None:
        return _auth_error()
    svc, error = _service_or_404(service_id)
    if error is not None:
        return error
    return Response(usage_summary_for(svc))


@api_view(["GET"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([_perm("usage.read")])
def service_usage_series(request, service_id, granularity):
    if _admin(request) is None:
        return _auth_error()
    svc, error = _service_or_404(service_id)
    if error is not None:
        return error
    try:
        date_from, date_to = _date_range(request)
        buckets = usage_buckets(svc, granularity, date_from, date_to)
    except ServicesError as exc:
        return _err(exc)
    return Response({"data": buckets})


@api_view(["POST"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([_perm("usage.write")])
def service_usage_correction(request, service_id):
    if _admin(request) is None:
        return _auth_error()
    svc, error = _service_or_404(service_id)
    if error is not None:
        return error
    ser = UsageCorrectionSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        summary = create_correction(svc, ser.validated_data, _admin(request))
    except ServicesError as exc:
        return _err(exc)
    return Response(summary, status=201)


@api_view(["GET"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([_perm("usage.read")])
def service_alerts(request, service_id):
    if _admin(request) is None:
        return _auth_error()
    svc, error = _service_or_404(service_id)
    if error is not None:
        return error
    return Response({"data": alerts_list(svc)})


# ---------------------------------------------------------------------------
# Reports
# ---------------------------------------------------------------------------

@api_view(["GET"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([_perm("reports.read")])
def report_traffic_view(request):
    if _admin(request) is None:
        return _auth_error()
    group_by = request.query_params.get("group_by", "service")
    try:
        date_from, date_to = _date_range(request)
        result = report_traffic(group_by, date_from, date_to)
    except ServicesError as exc:
        return _err(exc)
    return Response(result)


@api_view(["GET"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([_perm("reports.read")])
def report_consumers_view(request, order):
    if _admin(request) is None:
        return _auth_error()
    try:
        limit = _limit(request)
    except ServicesError as exc:
        return _err(exc)
    period = request.query_params.get("period", "current")
    try:
        result = rank_consumers(order, limit, period)
    except ServicesError as exc:
        return _err(exc)
    return Response(result)


@api_view(["GET"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([_perm("reports.read")])
def report_near_quota_view(request):
    if _admin(request) is None:
        return _auth_error()
    raw = request.query_params.get("threshold", "80")
    try:
        threshold = int(raw)
    except (TypeError, ValueError):
        return Response({"detail": "threshold must be an integer"}, status=400)
    if threshold not in (50, 80, 90, 95):
        return Response(
            {"detail": "threshold must be one of 50, 80, 90, 95"}, status=400)
    return Response(near_quota_services(threshold))


@api_view(["GET"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([_perm("reports.read")])
def report_restricted_view(request):
    if _admin(request) is None:
        return _auth_error()
    return Response(restricted_services())


@api_view(["GET"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([_perm("reports.read")])
def report_peak_analysis_view(request):
    if _admin(request) is None:
        return _auth_error()
    granularity = request.query_params.get("granularity")
    if not granularity:
        return Response({"detail": "granularity is required"}, status=400)
    try:
        date_from, date_to = _date_range(request)
        result = peak_analysis(granularity, date_from, date_to)
    except ServicesError as exc:
        return _err(exc)
    return Response(result)


@api_view(["GET", "POST"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([_perm("reports.read")])
def report_export_view(request):
    """§3: /reports/export with date-range + scope filters (user group /
    single user / single service) and a JSON format option. GET reads the
    filters from the query string and returns the rows directly; POST keeps
    the historical operation-ref contract (202)."""
    if _admin(request) is None:
        return _auth_error()
    if request.method == "GET":
        # NOTE: the GET filter is named ``output``, not ``format``: DRF
        # treats ``?format=csv`` as a renderer override and 404s because
        # no CSV renderer exists. POST keeps ``format`` in the JSON body.
        data = request.query_params.dict()
        if "output" in data:
            data["format"] = data.pop("output")
    else:
        data = dict(request.data) if isinstance(request.data, dict) else {}
    # ``from`` is a Python keyword; the serializer field is named ``from_``.
    if "from" in data:
        data["from_"] = data.pop("from")
    if "to" in data:
        data["to_"] = data.pop("to")
    ser = ReportExportSerializer(data=data)
    ser.is_valid(raise_exception=True)
    values = ser.validated_data
    scope = {k: values.get(k) for k in
             ("customer_group_id", "customer_id", "user_id", "service_id")}
    scope = {k: v for k, v in scope.items() if v is not None}
    try:
        content, row_count = export_report(
            values["type"], values["format"],
            values.get("from_"), values.get("to_"), scope or None)
    except ServicesError as exc:
        return _err(exc)
    if request.method == "GET":
        if values["format"] == "json":
            return Response({"type": values["type"], "format": "json",
                             "rows": content, "row_count": row_count})
        from django.http import HttpResponse
        return HttpResponse(content, content_type="text/csv; charset=utf-8")
    result = {"type": values["type"], "format": values["format"],
              "rows": row_count}
    if values["format"] == "json":
        result["data"] = content
    else:
        result["csv_bytes"] = len(content.encode("utf-8"))
    ref = create_operation("report_export", None, "succeeded", result)
    return Response(ref, status=202)


# ---------------------------------------------------------------------------
# Devices / NfSen health
# ---------------------------------------------------------------------------

@api_view(["GET"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([_perm("services.read")])
def devices_list(request):
    if _admin(request) is None:
        return _auth_error()
    rows = Devices.objects.filter(deleted_at__isnull=True).order_by("id")
    return Response({"data": [device_to_dict(d) for d in rows]})


@api_view(["GET", "PUT", "PATCH", "DELETE"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([_MethodPerm])
def device_detail(request, device_id):
    if _admin(request) is None:
        return _auth_error()
    dev = get_device_by_uuid(device_id)
    if dev is None:
        return _missing("device")
    if request.method == "GET":
        return Response(device_to_dict(dev))
    if request.method == "DELETE":
        # §7: admin delete soft-deletes the device (deleted_at).
        try:
            delete_device(dev, _admin(request))
        except ServicesError as exc:
            return _err(exc)
        return Response({"status": "deleted", "device_id": device_id})
    ser = DeviceUpdateSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        dev = update_device(dev, ser.validated_data, _admin(request))
    except ServicesError as exc:
        return _err(exc)
    return Response(device_to_dict(dev))


@api_view(["POST"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([_perm("services.write")])
def device_test_connection(request, device_id):
    """Round 3 (user, 2026-12-01): POST /devices/<id>/test-connection
    actually attempts the connection (TCP connect first; a real SSH
    auth attempt only when paramiko is installed and credentials are
    stored — it is not, so the response honestly reports TCP
    reachability only). HTTP 200 always: the test ran; ``ok`` in the
    body carries the connection outcome. Never a faked success."""
    if _admin(request) is None:
        return _auth_error()
    dev = get_device_by_uuid(device_id)
    if dev is None:
        return _missing("device")
    return Response(test_device_connection(dev))


@api_view(["POST"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([_perm("services.write")])
def device_test_connection_adhoc(request):
    """Round 3: the same connection test for an UNSAVED device form —
    POST /devices/test-connection with {mgmt_ip, mgmt_port}. No
    stored credentials exist yet, so this is TCP reachability only
    (no SSH auth is attempted); the per-device endpoint above is the
    full test once the device is saved."""
    if _admin(request) is None:
        return _auth_error()
    body = request.data or {}
    host = str(body.get("mgmt_ip") or "").strip()
    try:
        ipaddress.ip_address(host)
    except ValueError:
        return Response({"detail": "mgmt_ip must be a valid IP address"}, status=400)
    try:
        port = int(body.get("mgmt_port") or 22)
    except (TypeError, ValueError):
        return Response({"detail": "mgmt_port must be an integer"}, status=400)
    if not (1 <= port <= 65535):
        return Response({"detail": "mgmt_port must be 1..65535"}, status=400)
    return Response(test_device_connection(None, host=host, port=port))


@api_view(["GET"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([_perm("nfsen.read")])
def nfsen_source_health(request, source_id):
    if _admin(request) is None:
        return _auth_error()
    source = get_source_by_uuid(source_id)
    if source is None:
        return _missing("nfsen source")
    return Response(nfsen_health(source))


@api_view(["GET", "PUT"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([_perm("settings.manage")])
def default_traffic_basis_view(request):
    """Round 3 (user, 2026-12-01): the system-wide default traffic
    basis (GET/PUT /settings/default-traffic-basis). The value is what
    a service with NO explicit basis resolves from: 'service_group'
    (initial default — resolve from the service's group), 'customer',
    or an explicit 'download' / 'upload' / 'both'. Stored as a
    Settings key/value row (no migration); the service create/edit
    form defaults its basis field to this value. GET returns the
    current value + the allowed choices; PUT validates (400 on an
    unknown value)."""
    admin = _admin(request)
    if admin is None:
        return _auth_error()
    if request.method == "GET":
        return Response({
            "default_traffic_basis": get_default_traffic_basis(),
            "choices": list(SYSTEM_DEFAULT_TRAFFIC_BASIS_CHOICES),
        })
    value = str((request.data or {}).get("default_traffic_basis") or "").strip()
    try:
        stored = set_default_traffic_basis(value, admin=admin)
    except ServicesError as exc:
        return Response({"detail": str(exc)}, status=400)
    return Response({
        "default_traffic_basis": stored,
        "choices": list(SYSTEM_DEFAULT_TRAFFIC_BASIS_CHOICES),
    })
