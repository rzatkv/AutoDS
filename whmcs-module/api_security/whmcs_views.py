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


@require_http_methods(["GET"])
@csrf_exempt
def whmcs_usage(request, service_id: int):
    """Customer-safe usage summary (docs/05 §5.1)."""
    try:
        body = b""
        try:
            info = verify_request(request, "GET", request.path, b"")
        except AutoDSApiError as e:
            return api_error_response(e)
        from core.services_whmcs import usage_summary

        return JsonResponse(usage_summary(int(service_id), info["payload"]))
    except AutoDSApiError as e:
        from api_security.whmcs_verify import api_error_response

        return api_error_response(e)


@require_http_methods(["GET"])
@csrf_exempt
def whmcs_usage_daily(request, service_id: int):
    try:
        try:
            info = verify_request(request, "GET", request.path, b"")
        except AutoDSApiError as e:
            return api_error_response(e)
        from core.services_whmcs import usage_daily

        return JsonResponse(usage_daily(int(service_id), info["payload"]))
    except AutoDSApiError as e:
        from api_security.whmcs_verify import api_error_response

        return api_error_response(e)
