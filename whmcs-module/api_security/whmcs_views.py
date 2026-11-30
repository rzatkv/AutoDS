"""WHMCS-side API Django views: provisioning actions, usage widgets, SyncService
and ResetMonthlyQuota (AutoDS-side)."""
import json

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


def whmcs_create(request):
    return _dispatch_provision(request, "create")


def whmcs_suspend(request):
    return _dispatch_provision(request, "suspend")


def whmcs_unsuspend(request):
    return _dispatch_provision(request, "unsuspend")


def whmcs_terminate(request):
    return _dispatch_provision(request, "terminate")


def whmcs_change_package(request):
    return _dispatch_provision(request, "change_package")


def whmcs_renew(request):
    return _dispatch_provision(request, "renew")


def whmcs_sync(request):
    return _dispatch_provision(request, "sync")


def whmcs_reset_quota(request):
    return _dispatch_provision(request, "reset_quota")


def whmcs_dry_run(request):
    return _dispatch_provision(request, "dry_run")


def _sso_usage_auth(request, service_id: int):
    """Auth for the customer-safe usage endpoints: the normal HMAC headers
    first; on failure, the scoped SSO bearer (iframe client view). Returns
    the payload dict for the usage helpers, or raises the original HMAC
    error when neither auth method works."""
    try:
        return verify_request(request, "GET", request.path, b"")["payload"]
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
            # (the numeric DB id would 404 there, like the mock's
            # service_id which is the public id too).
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
