"""WHMCS-side API Django views: provisioning actions, usage widgets, SyncService
and ResetMonthlyQuota (AutoDS-side)."""
import json

from datetime import timezone as dt_timezone

from django.http import JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods

from api_security.whmcs_verify import (
    AutoDSApiError,
    api_error_response,
    store_idempotent_response,
    verify_request,
)

MAX_BODY = 65536


def _read_body(request):
    body = request.body or b""
    if len(body) > MAX_BODY:
        raise AutoDSApiError(413, "body too large")
    return body


def _with_verification(http_method):
    """Decorator carrying out (verify, dispatch, idempotency) handling."""

    def deco(view_fn):
        def wrapper(request, *args, **kwargs):
            try:
                body = _read_body(request)
                try:
                    info = verify_request(request, http_method, request.path, body)
                except AutoDSApiError as e:
                    return api_error_response(e)
                result = view_fn(request, info["payload"], *args, **kwargs)
                if info.get("idempotency"):
                    store_idempotent_response(info["idempotency"], body, result)
                return result
            except AutoDSApiError as e:
                from api_security.whmcs_verify import api_error_response

                return api_error_response(e)
        wrapper.__name__ = view_fn.__name__
        return wrapper

    return deco


@require_http_methods(["POST"])
@csrf_exempt
def _dispatch_provision(request, action):
    try:
        body = _read_body(request)
        try:
            info = verify_request(request, "POST", request.path, body)
        except AutoDSApiError as e:
            return api_error_response(e)
        from core.services_whmcs import handle_whmcs_action

        result = handle_whmcs_action(action, info["payload"])
        if info.get("idempotency"):
            store_idempotent_response(info["idempotency"], body, result)
        return JsonResponse(result)
    except AutoDSApiError as e:
        from api_security.whmcs_verify import api_error_response

        return api_error_response(e)


# NOTE (2026-12-01): @csrf_exempt MUST stay on each of these nine
# view functions themselves. The decorator on _dispatch_provision
# does NOT exempt them: Django's CsrfViewMiddleware reads the
# attribute off the URL-resolved view (whmcs_create, ...), not the
# inner dispatcher — without it every lifecycle POST 403s live
# ("CSRF cookie not set") even though the HMAC verification passed.
# The Django test client does not enforce CSRF, so only a live probe
# (or a Client(enforce_csrf_checks=True) test) catches this.
@csrf_exempt
def whmcs_create(request):
    return _dispatch_provision(request, "create")


@csrf_exempt
def whmcs_suspend(request):
    return _dispatch_provision(request, "suspend")


@csrf_exempt
def whmcs_unsuspend(request):
    return _dispatch_provision(request, "unsuspend")


@csrf_exempt
def whmcs_terminate(request):
    return _dispatch_provision(request, "terminate")


@csrf_exempt
def whmcs_change_package(request):
    return _dispatch_provision(request, "change_package")


@csrf_exempt
def whmcs_renew(request):
    return _dispatch_provision(request, "renew")


@csrf_exempt
def whmcs_sync(request):
    return _dispatch_provision(request, "sync")


@csrf_exempt
def whmcs_reset_quota(request):
    return _dispatch_provision(request, "reset_quota")


@csrf_exempt
def whmcs_dry_run(request):
    return _dispatch_provision(request, "dry_run")


@require_http_methods(["GET"])
@csrf_exempt
def whmcs_ping(request):
    """Connection test for the WHMCS module (TestConnection): HMAC +
    X-API-Key verified exactly like every other /whmcs/* endpoint
    (verify_request), so a 200 here proves the key, secret, clock
    and signature all agree. The module reads nothing from the body
    — any 2xx means the connection works."""
    try:
        verify_request(request, "GET", request.path, b"")
        return JsonResponse({
            "status": "ok", "service": "autods", "version": "3.0.0",
        })
    except AutoDSApiError as e:
        from api_security.whmcs_verify import api_error_response

        return api_error_response(e)


def _sso_usage_auth(request, service_id: int):
    """Auth for the customer-safe usage endpoints: the normal HMAC headers
    first; on failure, the scoped SSO bearer (iframe client view). Returns
    the payload dict for the usage helpers, or raises the original HMAC
    error when neither auth method works."""
    try:
        # get_full_path(), not request.path: the module signs the
        # path WITH its query string (the client-area usage call
        # carries ?range=), so verifying the bare path would reject
        # it with a signature mismatch. Callers without a query
        # string are unaffected (get_full_path() == path then).
        return verify_request(request, "GET", request.get_full_path(), b"")["payload"]
    except AutoDSApiError as hmac_error:
        from api_security.whmcs_verify import verify_sso_bearer
        from core.models_generated import Services

        svc = Services.objects.filter(id=int(service_id)).first()
        if svc is None:
            raise AutoDSApiError(404, "service not found")
        auth = request.headers.get("Authorization", "")
        token = auth[len("Bearer "):].strip() if auth.startswith("Bearer ") else ""
        if verify_sso_bearer(token, svc.public_id) is None:
            raise hmac_error
        return {"sso": True, "public_id": svc.public_id}


@require_http_methods(["GET"])
@csrf_exempt
def whmcs_service(request, public_id: str):
    """Customer-safe single-service view for the iframe client SSO.

    The scoped SSO bearer (from POST /whmcs/sso) opens ONLY the service
    it names; the admin HMAC headers open any service. The panel's
    Services page loads this endpoint in client-SSO mode — the admin
    /services list does not accept the scoped bearer, so without this
    endpoint the iframe would 401 on its first fetch.
    """
    try:
        from core.models_generated import Services
        from core.services_round import service_used_bytes
        from api_security.whmcs_verify import verify_request, verify_sso_bearer

        svc = Services.objects.filter(public_id=public_id).first()
        if svc is None:
            raise AutoDSApiError(404, "service not found")
        try:
            verify_request(request, "GET", request.path, b"")
        except AutoDSApiError as hmac_error:
            auth = request.headers.get("Authorization", "")
            token = auth[len("Bearer "):].strip() if auth.startswith("Bearer ") else ""
            if verify_sso_bearer(token, svc.public_id) is None:
                raise hmac_error
        used = service_used_bytes(svc.id)
        quota = svc.monthly_quota_bytes or 0
        row = {
            "id": svc.id, "public_id": svc.public_id, "status": svc.status,
            "package": svc.package, "monthly_quota_bytes": quota,
            "used_bytes": used,
            "used_percent": round(used / quota * 100, 1) if quota else 0,
            "customer": svc.customer_id.display_name if svc.customer_id_id else None,
        }
        return JsonResponse({"services": [row]})
    except AutoDSApiError as e:
        from api_security.whmcs_verify import api_error_response

        return api_error_response(e)


@require_http_methods(["GET"])
@csrf_exempt
def whmcs_usage(request, service_id: int):
    """Customer-safe usage summary (docs/05 §5.1)."""
    try:
        payload = _sso_usage_auth(request, service_id)
        from core.services_whmcs import usage_summary

        return JsonResponse(usage_summary(int(service_id), payload))
    except AutoDSApiError as e:
        from api_security.whmcs_verify import api_error_response

        return api_error_response(e)


@require_http_methods(["GET"])
@csrf_exempt
def whmcs_usage_daily(request, service_id: int):
    try:
        payload = _sso_usage_auth(request, service_id)
        from core.services_whmcs import usage_daily

        return JsonResponse(usage_daily(int(service_id), payload))
    except AutoDSApiError as e:
        from api_security.whmcs_verify import api_error_response

        return api_error_response(e)


@require_http_methods(["POST"])
@csrf_exempt
def whmcs_sso(request):
    """Exchange a WHMCS-minted SSO token for a session (iframe SSO).

    Request: {"token": "<base64url(payload)>.<hex hmac>"} — the token is
    the authentication, so no HMAC headers are required here.
    Response (admin, cid 0): {"token", "role": "admin", "admin": {...},
    "expires_in": 900} — a real 15-minute admin session.
    Response (client, cid > 0): {"token", "role": "client", "public_id",
    "service_id", "expires_in": 900} — a scoped bearer accepted only by
    the customer-safe endpoints (GET /whmcs/services/<public_id> and the
    usage endpoints), only for that service.
    Failures are a generic 401; the token is never logged.
    """
    from datetime import timedelta

    from django.utils import timezone

    from api_security.whmcs_verify import (
        SSO_ADMIN_SESSION_MINUTES,
        SSO_BEARER_TTL,
        _secret_for_key,
        mint_sso_bearer,
        verify_sso_token,
    )
    from core.auth_login import _client_ip, _ip_bytes
    from core.auth_session import generate_token, hash_token
    from core.models import Admin
    from core.models_generated import AdminSessions, Services
    from core.services_audit import Audit

    try:
        body = _read_body(request)
        try:
            data = json.loads(body or b"{}")
        except Exception:
            raise AutoDSApiError(400, "invalid JSON body")
        token = data.get("token") if isinstance(data, dict) else None
        if not token:
            raise AutoDSApiError(401, "invalid sso token")
        key_row, payload = verify_sso_token(token)
        cid = payload["cid"]
        sid = payload["sid"]
        if cid == 0:
            admin = _sso_admin_for_key(key_row)
            if admin is None:
                raise AutoDSApiError(401, "invalid sso token")
            raw = generate_token()
            AdminSessions.objects.create(
                admin_id=admin,
                token_hash=hash_token(raw),
                ip=_ip_bytes(_client_ip(request)),
                user_agent=(request.META.get("HTTP_USER_AGENT") or "")[:255],
                expires_at=timezone.now() + timedelta(
                    minutes=SSO_ADMIN_SESSION_MINUTES),
            )
            Audit("admin", admin.id, "auth.sso.exchanged",
                  object_type="admin", object_id=admin.id,
                  after={"role": "admin", "key_id": key_row.key_id})
            return JsonResponse({
                "token": raw,
                "role": "admin",
                "admin": {"id": admin.id, "username": admin.username},
                "expires_in": SSO_ADMIN_SESSION_MINUTES * 60,
            })
        svc = Services.objects.filter(
            whmcs_service_id=sid, customer_id__whmcs_client_id=cid
        ).first()
        if svc is None:
            raise AutoDSApiError(401, "invalid sso token")
        secret = _secret_for_key(key_row.key_id)
        if secret is None:
            raise AutoDSApiError(401, "invalid sso token")
        bearer = mint_sso_bearer(key_row, secret, svc.public_id)
        Audit("admin", None, "auth.sso.exchanged",
              object_type="service", object_id=str(svc.id),
              after={"role": "client", "key_id": key_row.key_id})
        return JsonResponse({
            "token": bearer,
            "role": "client",
            "public_id": svc.public_id,
            # service_id is the PUBLIC id: the panel stores it as the SSO
            # service key and loads /whmcs/services/<public_id> with it
            # (the numeric DB id would 404 there; the service_id is the
            # public id too).
            "service_id": svc.public_id,
            "expires_in": SSO_BEARER_TTL,
        })
    except AutoDSApiError as e:
        return api_error_response(e)


def _sso_admin_for_key(key_row):
    """The admin an admin-SSO session belongs to: the API key's creator
    when still active, else the first super_admin, else the first active
    admin. None when no admin exists at all."""
    from core.models import Admin
    from core.models_generated import AdminRoles, Roles

    if key_row.created_by_id:
        admin = Admin.objects.filter(
            id=key_row.created_by_id, is_active=True,
            deleted_at__isnull=True,
        ).first()
        if admin is not None:
            return admin
    role = Roles.objects.filter(code="super_admin").first()
    if role is not None:
        link = (
            AdminRoles.objects.filter(role_id=role)
            .select_related("admin_id")
            .order_by("admin_id__id")
            .first()
        )
        if link is not None and link.admin_id is not None:
            admin = link.admin_id
            if admin.is_active and admin.deleted_at is None:
                return admin
    return Admin.objects.filter(
        is_active=True, deleted_at__isnull=True
    ).order_by("id").first()


# ------------------------------------------- round 3: module list endpoints --
#
# The WHMCS module's service-settings dropdowns (service group, router
# device, interface) are fed from the panel, HMAC-signed like every
# other module call (AutodsClient). The module caches the lists locally
# (ModuleSettings KV) and falls back to manual fields when the panel is
# unreachable — so these endpoints are read-only, admin-only in the
# HMAC sense, and carry no customer data and no secrets.


@require_http_methods(["GET"])
@csrf_exempt
def whmcs_service_groups(request):
    """List the panel's service groups for the WHMCS module's
    service-group dropdown. Only active, non-deleted groups, ordered
    by name. Each row carries the group's explicit traffic basis, so
    the module can show what the choice means for the cascade."""
    try:
        verify_request(request, "GET", request.path, b"")
        from core.models import ServiceGroup

        groups = ServiceGroup.objects.filter(
            deleted_at__isnull=True, is_active=True).order_by("name")
        return JsonResponse({"service_groups": [
            {"id": g.id, "name": g.name, "description": g.description,
             "traffic_basis": getattr(g, "traffic_basis", None) or "both"}
            for g in groups]})
    except AutoDSApiError as e:
        from api_security.whmcs_verify import api_error_response

        return api_error_response(e)


@require_http_methods(["GET"])
@csrf_exempt
def whmcs_devices(request):
    """List the panel's devices with their known interfaces for the
    WHMCS module's router-device / interface dropdowns. Interfaces
    come from NetworkInterfaces (ifname + stored ifIndex, if known);
    a device with no recorded interfaces returns an empty list and
    the module falls back to a manual interface field. The router is
    identified by NAME (that is what the module's router_device
    stores), with mgmt_ip shown for disambiguation."""
    try:
        verify_request(request, "GET", request.path, b"")
        from core.models_generated import Devices, NetworkInterfaces
        from core.services_services import ip_str

        devices = Devices.objects.filter(
            deleted_at__isnull=True, is_active=True).order_by("name")
        rows = []
        for dev in devices:
            seen = {}
            for row in (NetworkInterfaces.objects.filter(device_id=dev)
                        .order_by("ifname").values("ifname", "ifindex")):
                seen.setdefault(row["ifname"], row["ifindex"])
            rows.append({
                "name": dev.name,
                "mgmt_ip": ip_str(dev.mgmt_ip),
                "mgmt_port": int(dev.mgmt_port or 22),
                "interfaces": [
                    {"ifname": name, "ifindex": idx}
                    for name, idx in seen.items()],
            })
        return JsonResponse({"devices": rows})
    except AutoDSApiError as e:
        from api_security.whmcs_verify import api_error_response

        return api_error_response(e)


@require_http_methods(["POST"])
@csrf_exempt
def whmcs_service_service_group(request, service_id: int):
    """Set (or clear) the service group of one WHMCS service, so the
    module's choice feeds the panel's traffic-basis cascade.
    Body: {"service_group_id": <int|null>} — or
    {"service_group_name": <str>} (restructure 1.1.4, G15): the
    module resolves the WHMCS product group by NAME and pushes it
    here, so the panel's group stays IN SYNC with the WHMCS product
    group — WHMCS is the source of truth, whatever it says wins, and
    no local group choice can override it. A named group is created
    on the panel when it does not exist yet (get-or-create by name,
    traffic_basis "both"); if a soft-deleted or inactive group with
    that name exists, the call fails with 409 instead of resurrecting
    it. If both id and name are given, the id wins. The service is
    found by WHMCS service id. Setting a group uses the panel's
    one-group-per-service rule (group_add_member); null (id) removes
    the membership. Returns the stored group + the service's resolved
    traffic basis after the change."""
    try:
        body = _read_body(request)
        info = verify_request(request, "POST", request.path, body)
        data = info.get("payload") or {}
        group_id = data.get("service_group_id")
        group_name = data.get("service_group_name")
        from core.models import ServiceGroup, ServiceGroupMember
        from core.models_generated import Services
        from core.services_round import RoundError, group_add_member
        from core.services_services import resolve_traffic_basis

        svc = Services.objects.filter(whmcs_service_id=int(service_id)).first()
        if svc is None:
            raise AutoDSApiError(404, "service not found")
        group = None
        if group_id in (None, "", 0) and group_name is None:
            ServiceGroupMember.objects.filter(service_id=svc.id).delete()
        elif group_id not in (None, "", 0):
            try:
                group_id = int(group_id)
            except (TypeError, ValueError):
                raise AutoDSApiError(400, "service_group_id must be an integer")
            group = ServiceGroup.objects.filter(
                id=group_id, deleted_at__isnull=True, is_active=True).first()
            if group is None:
                raise AutoDSApiError(400, "service group not found")
            try:
                group_add_member(group, svc)
            except RoundError as exc:
                raise AutoDSApiError(422, str(exc))
        else:
            # By-name path (G15): WHMCS product group sync.
            name = str(group_name or "").strip()
            if name == "":
                raise AutoDSApiError(
                    400, "service_group_name must not be empty")
            clash = ServiceGroup.objects.filter(name=name).first()
            if clash is not None and (
                    clash.deleted_at is not None or not clash.is_active):
                raise AutoDSApiError(
                    409, "a soft-deleted or inactive service group "
                    "with that name exists")
            group, _ = ServiceGroup.objects.get_or_create(
                name=name, defaults={
                    "description": "",
                    "traffic_basis": "both", "is_active": True})
            try:
                group_add_member(group, svc)
            except RoundError as exc:
                raise AutoDSApiError(422, str(exc))
        return JsonResponse({
            "service_group_id": group.id if group else None,
            "service_group_name": group.name if group else None,
            "traffic_basis": resolve_traffic_basis(svc),
        })
    except AutoDSApiError as e:
        from api_security.whmcs_verify import api_error_response

        return api_error_response(e)


@require_http_methods(["GET"])
@csrf_exempt
def whmcs_service_admin(request, service_id: int):
    """Admin-only HMAC view for the WHMCS module (core spec item 7):
    the full service record via service_to_dict — INCLUDING
    seized_reason — so the module can sync it via
    ServiceRecords::setSeizedReason().

    HMAC headers ONLY: unlike whmcs_service / whmcs_usage there is
    NO SSO-bearer fallback here, so a customer-scoped token can
    never open this endpoint. The service is found by WHMCS service
    id, like the other module routes.
    """
    try:
        verify_request(request, "GET", request.path, b"")
        from core.models_generated import Services
        from core.services_services import service_to_dict

        svc = Services.objects.filter(whmcs_service_id=int(service_id)).first()
        if svc is None:
            raise AutoDSApiError(404, "service not found")
        return JsonResponse(service_to_dict(svc))
    except AutoDSApiError as e:
        from api_security.whmcs_verify import api_error_response

        return api_error_response(e)


@require_http_methods(["POST"])
@csrf_exempt
def whmcs_provision(request, service_id: int):
    """HMAC provision for the WHMCS module's «راه اندازی سرویس»
    button (core spec step 3–4). The service is found by WHMCS
    service id. The body may carry the filled-in service data
    (interface_on_device, router_device, shaped_bandwidth_mbps,
    ip_range, interface_type, plus the hardware fields server_model,
    server_cpu, server_ram_gb, server_disk_gb, ilo_ip) — applied to
    the panel service record first, then the provision runs: Shape set
    and != 0 runs the Shape shell on the router over SSH (full output
    in the execution log); Shape 0/unset provisions without running
    any shell. Returns the operation ref + the provision result."""
    try:
        body = _read_body(request)
        info = verify_request(request, "POST", request.path, body)
        data = info.get("payload") or {}
        from core.models_generated import Services
        from core.services_services import (
            ServicesError,
            patch_service,
            provision_service,
        )

        svc = Services.objects.filter(whmcs_service_id=int(service_id)).first()
        if svc is None:
            raise AutoDSApiError(404, "service not found")
        fields = {}
        for key in ("interface_on_device", "router_device", "ip_range"):
            if data.get(key) not in (None, ""):
                fields[key] = str(data[key])
        if data.get("shaped_bandwidth_mbps") is not None:
            try:
                shape = float(data["shaped_bandwidth_mbps"])
            except (TypeError, ValueError):
                raise AutoDSApiError(
                    400, "shaped_bandwidth_mbps must be a number")
            if shape < 0:
                raise AutoDSApiError(
                    400, "shaped_bandwidth_mbps must be >= 0")
            fields["shaped_bandwidth_mbps"] = int(shape)
        if data.get("interface_type") in (
                "port-channel", "vlan", "ethernet"):
            fields["interface_type"] = data["interface_type"]
        # WHMCS 1.1.5: server hardware fields from the filled-in service
        # record — stored on the panel ServerHardware row via patch_service.
        # All optional; absent keys leave the stored value alone. Bad
        # values raise via patch_service (422), like the other patch errors.
        if data.get("server_model") not in (None, ""):
            fields["server_model"] = str(data["server_model"])
        if data.get("server_cpu") not in (None, ""):
            fields["server_cpu"] = str(data["server_cpu"])
        if data.get("server_ram_gb") is not None:
            fields["server_ram_gb"] = data["server_ram_gb"]
        if data.get("server_disk_gb") is not None:
            fields["server_disk_gb"] = data["server_disk_gb"]
        if data.get("ilo_ip") not in (None, ""):
            fields["ilo_ip"] = str(data["ilo_ip"])
        if fields:
            try:
                svc = patch_service(svc, fields, admin=None)
            except ServicesError as exc:
                raise AutoDSApiError(422, str(exc))
        try:
            result = provision_service(svc, admin=None)
        except ServicesError as exc:
            raise AutoDSApiError(503, str(exc))
        payload = {
            "operation_id": result["operation"]["operation_id"],
            "status": result["operation"]["status"],
            "status_url": result["operation"]["status_url"],
            "provisioned": result["provisioned"],
            "shell_executed": result["shell_executed"],
            "execution_id": result["execution_id"],
        }
        if info.get("idempotency"):
            store_idempotent_response(info["idempotency"], body, payload)
        return JsonResponse(payload)
    except AutoDSApiError as e:
        from api_security.whmcs_verify import api_error_response

        return api_error_response(e)


@require_http_methods(["POST"])
@csrf_exempt
def whmcs_service_shape_apply(request, service_id: int):
    """Apply a Shape limit on the device for one WHMCS service
    (module's AutodsShape::checkAndApply step 2, after a successful
    shape-check). HMAC + X-API-Key verified like every other
    /whmcs/* endpoint; the service is found by WHMCS service id,
    like the other module routes. Body: the module's
    {"bandwidth_mbps": <number>, "type": "input"|"output"} — the
    panel's {"policy", "direction"} is accepted too and maps to the
    same store. Runs through the same service layer as shape-check
    (real SSH check/apply on the router; 501 only when no router
    device / no SSH credentials are configured for the service).
    Response shape is the shape-check shape: {"configured", "applied",
    "source", "policy", "direction", "output", "execution_id"}."""
    try:
        body = _read_body(request)
        verify_request(request, "POST", request.path, body)
        data = json.loads(body or b"{}")
        if not isinstance(data, dict):
            raise AutoDSApiError(400, "body must be a JSON object")
        from core.models_generated import Services
        from core.services_round3 import (
            ServicesError,
            shape_apply,
            shape_policy_for_bandwidth,
        )

        svc = Services.objects.filter(whmcs_service_id=int(service_id)).first()
        if svc is None:
            raise AutoDSApiError(404, "service not found")
        if "bandwidth_mbps" in data or "type" in data:
            direction = str(data.get("type") or "").strip().lower()
            try:
                policy = shape_policy_for_bandwidth(
                    data.get("bandwidth_mbps"), direction)
            except ValueError as exc:
                raise AutoDSApiError(400, str(exc))
        else:
            policy = str(data.get("policy") or "").strip()
            direction = str(data.get("direction") or "").strip().lower()
            if not policy:
                raise AutoDSApiError(400, "policy is required")
            if direction not in ("input", "output"):
                raise AutoDSApiError(
                    400, 'direction must be "input" or "output"')
        try:
            return JsonResponse(shape_apply(svc, policy, direction))
        except ServicesError as exc:
            # The shape store is unavailable without a real device
            # check; surface its 501 instead of a bare 500.
            raise AutoDSApiError(exc.status, exc.message)
    except AutoDSApiError as e:
        from api_security.whmcs_verify import api_error_response

        return api_error_response(e)


@require_http_methods(["POST"])
@csrf_exempt
def whmcs_traffic_records_create(request):
    """Store ONE traffic record sent by the WHMCS module
    (AutodsTrafficRecords::record — purchase or usage). HMAC +
    X-API-Key verified like every other /whmcs/* endpoint. The
    module's old POST to /traffic/records 405s (that view is
    GET-only, session auth), so purchase records only ever landed
    in the module's local table — this endpoint (restructure
    1.1.4, G13) is where they land on the panel, with expires_at.

    Body (JSON): {"whmcs_service_id": <int>, "whmcs_client_id":
    <int|null>, "kind": "purchase"|"usage", "amount_gb": <float>,
    "package_name": <str, optional>, "amount_charged": <float|null,
    ignored — money lives only in WHMCS>, "currency": <str, ignored>,
    "expires_at": <"Y-m-d H:i:s"|null>}. The package is resolved by
    NAME (the module sends the name); unknown names store NULL.
    expires_at NULL = no expiry recorded (still valid, displayed
    as "نامشخص" by the module). Returns 201 {"record": {...}}."""
    try:
        body = _read_body(request)
        info = verify_request(request, "POST", request.path, body)
        data = info.get("payload") or {}
        from core.models import TrafficPackage, TrafficRecord
        from core.models_generated import Services
        from core.services_round3 import traffic_record_out
        from django.utils import timezone
        from django.utils.dateparse import parse_datetime

        try:
            whmcs_service_id = int(data.get("whmcs_service_id"))
        except (TypeError, ValueError):
            raise AutoDSApiError(400, "whmcs_service_id must be an integer")
        svc = Services.objects.filter(
            whmcs_service_id=whmcs_service_id).first()
        if svc is None:
            raise AutoDSApiError(404, "service not found")
        kind = str(data.get("kind") or "").strip()
        if kind not in ("purchase", "usage"):
            raise AutoDSApiError(400, 'kind must be "purchase" or "usage"')
        try:
            amount_gb = float(data.get("amount_gb"))
        except (TypeError, ValueError):
            raise AutoDSApiError(400, "amount_gb must be a number")
        if amount_gb < 0:
            raise AutoDSApiError(400, "amount_gb must not be negative")
        package = None
        package_name = str(data.get("package_name") or "").strip()
        if package_name:
            package = TrafficPackage.objects.filter(
                name=package_name).order_by("id").first()
        expires_at = None
        raw_expiry = data.get("expires_at")
        if raw_expiry not in (None, ""):
            parsed = parse_datetime(str(raw_expiry).replace(" ", "T", 1))
            if parsed is None:
                raise AutoDSApiError(
                    400, 'expires_at must be "Y-m-d H:i:s" or null')
            expires_at = (parsed if timezone.is_aware(parsed)
                          else timezone.make_aware(parsed, dt_timezone.utc))
        rec = TrafficRecord.objects.create(
            service=svc, package=package,
            bytes=int(amount_gb * 1024 ** 3), kind=kind,
            expires_at=expires_at)
        result = {"record": traffic_record_out(rec)}
        if info.get("idempotency"):
            store_idempotent_response(info["idempotency"], body, result)
        return JsonResponse(result, status=201)
    except AutoDSApiError as e:
        from api_security.whmcs_verify import api_error_response

        return api_error_response(e)


@require_http_methods(["GET"])
@csrf_exempt
def whmcs_service_traffic_records(request, service_id: int):
    """Traffic records for one WHMCS service (module's
    AutodsTrafficRecords::forService: client-area usage + purchase
    logs). HMAC + X-API-Key verified like every other /whmcs/*
    endpoint; the service is found by WHMCS service id. Query:
    ?limit= (default 100, max 500) and optional ?kind=
    (purchase|usage). Response: {"records": [...]} — the same rows
    as the panel's /traffic/records. The module falls back to its
    local table when this endpoint is unreachable, so a 404 here
    only means an unknown service. NOTE: verification uses
    get_full_path(), not request.path — the module signs the path
    WITH its query string (?limit= is always present), so verifying
    the bare path would reject every real call with a signature
    mismatch."""
    try:
        verify_request(request, "GET", request.get_full_path(), b"")
        from core.models_generated import Services
        from core.services_round3 import traffic_records_for_service

        svc = Services.objects.filter(whmcs_service_id=int(service_id)).first()
        if svc is None:
            raise AutoDSApiError(404, "service not found")
        rows = traffic_records_for_service(svc)
        kind = (request.GET.get("kind") or "").strip()
        if kind:
            rows = [r for r in rows if r.get("kind") == kind]
        try:
            limit = int(request.GET.get("limit", 100))
        except (TypeError, ValueError):
            limit = 100
        limit = max(1, min(500, limit))
        return JsonResponse({"records": rows[:limit]})
    except AutoDSApiError as e:
        from api_security.whmcs_verify import api_error_response

        return api_error_response(e)
