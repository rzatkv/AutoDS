"""Phase 3 API views. Template dry-run / queue stay sandbox (no device
contacted); POST /command-templates/<id>/versions/<v>/execute accepts
"mode": "execute" for the REAL path (core spec 2026-12-01), which SSHes
to the device via core.ssh_executor and reports honestly when it
cannot (no credentials, no paramiko, login failure)."""
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import (
    api_view, authentication_classes, permission_classes,
)
from rest_framework.response import Response

from core.api_serializers_phase3 import (
    AuditFilterSerializer,
    NfsenCreateSerializer,
    NfsenUpdateSerializer,
    PolicyAssignSerializer,
    PolicyCreateSerializer,
    PolicyUpdateSerializer,
    SystemLogFilterSerializer,
    TemplateCreateSerializer,
    TemplateUpdateSerializer,
    VariablesSerializer,
)
from core.auth_permissions import SessionAuthentication, with_perm
from core.models_generated import (
    AuditLogs,
    CommandExecutionLogs,
    CommandExecutions,
    Devices,
    NfsenSources,
    Services,
    SystemLogs,
)
from core.phase3_engine import TemplateError, mask_secrets, mask_structure
from core.phase3_services import (
    Phase3Error,
    RealExecutionError,
    audit_logs,
    dispatch_due,
    enqueue,
    nfsen_create,
    nfsen_delete,
    nfsen_get,
    nfsen_history,
    nfsen_list,
    nfsen_status,
    nfsen_toggle,
    nfsen_update,
    policy_assign,
    policy_assignments,
    policy_create,
    policy_delete,
    policy_get,
    policy_link_nfsen,
    policy_list,
    policy_nfsen_policies,
    policy_resolve,
    policy_toggle,
    policy_unassign,
    policy_update,
    policy_view,
    queue_get,
    queue_list,
    queue_retry,
    queue_view,
    system_logs,
    template_add_version,
    template_approve,
    template_create,
    template_delete,
    template_dry_run,
    template_execute,
    template_get,
    template_list,
    template_toggle,
    template_update,
    version_get,
)
from core.services_audit import Audit


def _admin(request):
    admin = request.user
    if admin is None or not getattr(admin, "id", None):
        return None
    return admin


def _need_auth(request):
    return None if _admin(request) is None else _admin(request)


def _err(exc):
    return Response({"detail": str(exc), "code": "phase3_error"},
                    status=status.HTTP_400_BAD_REQUEST)


def _not_found(what):
    return Response({"detail": what + " not found"}, status=status.HTTP_404_NOT_FOUND)


_ABSENT = object()


def _optional_id(request, field):
    """An optional integer id from the raw request body (fields the
    DRF serializer does not carry yet, e.g. the core-spec release
    linkage). Returns (_ABSENT, None) when the client did not send
    the field, (None, None) for an explicit null, (int, None) for a
    value, or (None, error_response) when the value is not an int."""
    if not isinstance(request.data, dict) or field not in request.data:
        return _ABSENT, None
    raw = request.data.get(field)
    if raw is None:
        return None, None
    if isinstance(raw, bool) or not isinstance(raw, int):
        try:
            raw = int(raw)
        except (TypeError, ValueError):
            return None, Response(
                {"detail": field + " must be an integer or null"},
                status=status.HTTP_400_BAD_REQUEST)
    return raw, None


def _with_release(data, request, field):
    """Merge an optional release-linkage id into serializer data."""
    value, error = _optional_id(request, field)
    if error is not None:
        return None, error
    if value is not _ABSENT:
        data = dict(data)
        data[field] = value
    return data, None


def _nfsen_out(obj):
    return {
        "id": obj.id, "name": obj.name,
        "collector_host": obj.collector_host, "collector_port": obj.collector_port,
        "flow_version": obj.flow_version, "v5_enabled": bool(obj.v5_enabled),
        "data_root": obj.data_root, "rotation_seconds": obj.rotation_seconds,
        "sampling_rate": obj.sampling_rate, "is_active": bool(obj.is_active),
        "connection_type": "netflow",
    }


def _version_out(version):
    return {
        "id": version.id, "version": version.version, "status": version.status,
        "body": version.body, "variables": version.variables_json,
        "body_sha256": version.body_sha256,
        "created_by_id": version.created_by_id,
        "approved_by_id": version.approved_by_id,
        "approved_at": version.approved_at,
    }


def _template_out(template):
    from core.models_generated import CommandTemplateVersions
    rows = CommandTemplateVersions.objects.filter(template_id=template).order_by("version")
    return {
        "id": template.id, "name": template.name, "purpose": template.purpose,
        "device_type": template.device_type,
        "device_model": template.device_model, "action": template.action,
        "release_template_id": template.release_template_id_id,
        "is_active": bool(template.is_active),
        "versions": [_version_out(v) for v in rows],
    }


def _execution_out(execution):
    logs = list(
        CommandExecutionLogs.objects.filter(execution_id=execution).order_by("id")
        .values("id", "step", "level", "output", "error", "created_at")
    )
    return {
        "id": execution.id, "mode": execution.mode, "status": execution.status,
        "template_version_id": execution.template_version_id_id,
        "device_id": execution.device_id_id,
        "variables": mask_structure(execution.variables_json),
        "rendered_text": mask_secrets(execution.rendered_text),
        "device_output": mask_secrets(execution.device_output),
        "error": mask_secrets(execution.error),
        "sent_to_device": bool(execution.sent_to_device),
        "idempotency_key": execution.idempotency_key,
        "created_at": execution.created_at, "finished_at": execution.finished_at,
        "logs": [{**log, "output": mask_secrets(log["output"]),
                  "error": mask_secrets(log["error"])} for log in logs],
    }


# ---------------------------------------------------------------- NfSen ----

@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("nfsen.read")])
def nfsen_sources_list(request):
    if _need_auth(request) is None:
        return Response({"detail": "authentication required"}, status=401)
    return Response({"sources": [_nfsen_out(o) for o in nfsen_list()]})


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("nfsen.write")])
def nfsen_sources_create(request):
    admin = _need_auth(request)
    if admin is None:
        return Response({"detail": "authentication required"}, status=401)
    ser = NfsenCreateSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        obj = nfsen_create(ser.validated_data, admin)
    except Phase3Error as exc:
        return _err(exc)
    return Response(_nfsen_out(obj), status=201)


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("nfsen.read")])
def nfsen_source_detail(request, source_id):
    if _need_auth(request) is None:
        return Response({"detail": "authentication required"}, status=401)
    obj = nfsen_get(source_id)
    if obj is None:
        return _not_found("nfsen source")
    return Response({
        "source": _nfsen_out(obj),
        "status": nfsen_status(obj),
        "history": list(nfsen_history(obj)),
        "real_nfsen_contacted": False,
    })


@api_view(["PATCH"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("nfsen.write")])
def nfsen_source_update(request, source_id):
    admin = _need_auth(request)
    if admin is None:
        return Response({"detail": "authentication required"}, status=401)
    obj = nfsen_get(source_id)
    if obj is None:
        return _not_found("nfsen source")
    ser = NfsenUpdateSerializer(data=request.data, partial=True)
    ser.is_valid(raise_exception=True)
    try:
        obj = nfsen_update(obj, ser.validated_data, admin)
    except Phase3Error as exc:
        return _err(exc)
    return Response(_nfsen_out(obj))


@api_view(["DELETE"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("nfsen.write")])
def nfsen_source_delete(request, source_id):
    admin = _need_auth(request)
    if admin is None:
        return Response({"detail": "authentication required"}, status=401)
    obj = nfsen_get(source_id)
    if obj is None:
        return _not_found("nfsen source")
    try:
        nfsen_delete(obj, admin)
    except Phase3Error as exc:
        return _err(exc)
    return Response({"status": "deleted"})


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("nfsen.write")])
def nfsen_source_toggle(request, source_id):
    admin = _need_auth(request)
    if admin is None:
        return Response({"detail": "authentication required"}, status=401)
    obj = nfsen_get(source_id)
    if obj is None:
        return _not_found("nfsen source")
    try:
        obj = nfsen_toggle(obj, bool(request.data.get("is_active")), admin)
    except Phase3Error as exc:
        return _err(exc)
    return Response(_nfsen_out(obj))


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("policies.read")])
def nfsen_source_policies(request, source_id):
    if _need_auth(request) is None:
        return Response({"detail": "authentication required"}, status=401)
    obj = nfsen_get(source_id)
    if obj is None:
        return _not_found("nfsen source")
    return Response({
        "nfsen_source_id": source_id,
        "policies": [policy_view(p) for p in policy_nfsen_policies(obj)],
        "link": "via services.nfsen_source_id -> policy_assignments(scope=user)",
    })


# ----------------------------------------------------------- Templates ----

@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("templates.read")])
def templates_list(request):
    if _need_auth(request) is None:
        return Response({"detail": "authentication required"}, status=401)
    filters = {k: request.query_params.get(k) for k in ("model", "action", "device_type")}
    filters = {k: v for k, v in filters.items() if v}
    if filters:
        from core.services_new import templates_lookup
        return Response({"templates": templates_lookup(filters)})
    return Response({"templates": [_template_out(t) for t in template_list()]})


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("templates.write")])
def templates_create(request):
    admin = _need_auth(request)
    if admin is None:
        return Response({"detail": "authentication required"}, status=401)
    ser = TemplateCreateSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    data, error = _with_release(ser.validated_data, request, "release_template_id")
    if error is not None:
        return error
    try:
        template, version = template_create(data, admin)
    except (Phase3Error, TemplateError) as exc:
        return _err(exc)
    return Response(_template_out(template), status=201)


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("templates.read")])
def template_detail(request, template_id):
    if _need_auth(request) is None:
        return Response({"detail": "authentication required"}, status=401)
    obj = template_get(template_id)
    if obj is None:
        return _not_found("command template")
    return Response(_template_out(obj))


@api_view(["PATCH"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("templates.write")])
def template_update_view(request, template_id):
    admin = _need_auth(request)
    if admin is None:
        return Response({"detail": "authentication required"}, status=401)
    obj = template_get(template_id)
    if obj is None:
        return _not_found("command template")
    ser = TemplateUpdateSerializer(data=request.data, partial=True)
    ser.is_valid(raise_exception=True)
    data, error = _with_release(ser.validated_data, request, "release_template_id")
    if error is not None:
        return error
    try:
        obj, version = template_update(obj, data, admin)
    except (Phase3Error, TemplateError) as exc:
        return _err(exc)
    return Response(_template_out(obj))


@api_view(["DELETE"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("templates.write")])
def template_delete_view(request, template_id):
    admin = _need_auth(request)
    if admin is None:
        return Response({"detail": "authentication required"}, status=401)
    obj = template_get(template_id)
    if obj is None:
        return _not_found("command template")
    try:
        template_delete(obj, admin)
    except Phase3Error as exc:
        return _err(exc)
    return Response({"status": "deleted"})


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("templates.write")])
def template_toggle_view(request, template_id):
    admin = _need_auth(request)
    if admin is None:
        return Response({"detail": "authentication required"}, status=401)
    obj = template_get(template_id)
    if obj is None:
        return _not_found("command template")
    try:
        obj = template_toggle(obj, bool(request.data.get("is_active")), admin)
    except Phase3Error as exc:
        return _err(exc)
    return Response(_template_out(obj))


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("templates.write")])
def template_add_version_view(request, template_id):
    admin = _need_auth(request)
    if admin is None:
        return Response({"detail": "authentication required"}, status=401)
    obj = template_get(template_id)
    if obj is None:
        return _not_found("command template")
    ser = TemplateCreateSerializer(data={
        "name": obj.name, "purpose": obj.purpose, "body": request.data.get("body"),
        "variables": request.data.get("variables", []),
    })
    ser.is_valid(raise_exception=True)
    try:
        version = template_add_version(
            obj, ser.validated_data["body"], ser.validated_data["variables"], admin
        )
    except (Phase3Error, TemplateError) as exc:
        return _err(exc)
    return Response(_version_out(version), status=201)


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("templates.approve")])
def template_approve_view(request, template_id, version):
    admin = _need_auth(request)
    if admin is None:
        return Response({"detail": "authentication required"}, status=401)
    obj = template_get(template_id)
    version_obj = version_get(template_id, version)
    if obj is None or version_obj is None:
        return _not_found("template version")
    try:
        version_obj = template_approve(version_obj, admin)
    except Phase3Error as exc:
        return _err(exc)
    return Response(_version_out(version_obj))


def _variables_request(request):
    ser = VariablesSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    device = Devices.objects.filter(
        id=ser.validated_data["device_id"], is_active=True, deleted_at__isnull=True
    ).first()
    if device is None:
        return None, None, _not_found("mock device")
    return ser.validated_data["variables"], device, None


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("templates.dry_run")])
def template_dry_run_view(request, template_id, version):
    admin = _need_auth(request)
    if admin is None:
        return Response({"detail": "authentication required"}, status=401)
    version_obj = version_get(template_id, version)
    if version_obj is None:
        return _not_found("template version")
    variables, device, error = _variables_request(request)
    if error:
        return error
    try:
        execution, rendered, commands = template_dry_run(
            version_obj, variables, device, admin
        )
    except (Phase3Error, TemplateError) as exc:
        return _err(exc)
    return Response({
        "execution_id": execution.id,
        "template_id": template_id, "version": version,
        "mode": "dry_run", "rendered_text": mask_secrets(rendered),
        "commands": [mask_secrets(c) for c in commands],
        "sent_to_device": False, "real_device_contacted": False,
    })


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("templates.execute")])
def template_execute_view(request, template_id, version):
    admin = _need_auth(request)
    if admin is None:
        return Response({"detail": "authentication required"}, status=401)
    version_obj = version_get(template_id, version)
    if version_obj is None:
        return _not_found("template version")
    variables, device, error = _variables_request(request)
    if error:
        return error
    # Core spec (2026-12-01): "mode": "execute" runs the shell on the
    # device for real via the SSH engine; anything else keeps the
    # sandbox queue. An optional service_id supplies the %var%
    # context (%interfacemode% / %interface% / %shape% ...).
    real = isinstance(request.data, dict) and request.data.get("mode") == "execute"
    service = None
    if real and isinstance(request.data, dict) and request.data.get("service_id"):
        from core.services_services import get_service_by_uuid_or_id

        service = get_service_by_uuid_or_id(request.data.get("service_id"))
        if service is None:
            return _not_found("service")
    try:
        execution, event, replay = template_execute(
            version_obj, variables, device, admin,
            service=service, real=real)
    except RealExecutionError as exc:
        return Response({
            "execution_id": exc.execution.id if exc.execution else None,
            "status": "failed", "mode": "execute",
            "sent_to_device": False, "real_device_contacted": True,
            "detail": str(exc),
        }, status=502)
    except (Phase3Error, TemplateError) as exc:
        return _err(exc)
    if real:
        return Response({
            "execution_id": execution.id, "event_id": None,
            "status": execution.status, "idempotent_replay": replay,
            "mode": "execute", "sent_to_device": True,
            "real_device_contacted": True,
        }, status=200)
    return Response({
        "execution_id": execution.id, "event_id": event.id if event else None,
        "status": queue_view(event)["status"] if event else "success",
        "idempotent_replay": replay, "mode": "sandbox",
        "sent_to_device": False, "real_device_contacted": False,
    }, status=200 if replay else 202)


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("templates.read")])
def command_executions_list(request):
    if _need_auth(request) is None:
        return Response({"detail": "authentication required"}, status=401)
    qs = CommandExecutions.objects.all().order_by("-id")
    if request.query_params.get("service_id"):
        qs = qs.filter(service_id=request.query_params["service_id"])
    if request.query_params.get("status"):
        qs = qs.filter(status=request.query_params["status"])
    return Response({"executions": [_execution_out(e) for e in qs[:200]]})


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("templates.read")])
def command_execution_detail(request, execution_id):
    if _need_auth(request) is None:
        return Response({"detail": "authentication required"}, status=401)
    obj = CommandExecutions.objects.filter(id=execution_id).first()
    if obj is None:
        return _not_found("command execution")
    return Response(_execution_out(obj))


# ------------------------------------------------------------- Policies ----

@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("policies.read")])
def policies_list(request):
    if _need_auth(request) is None:
        return Response({"detail": "authentication required"}, status=401)
    return Response({"policies": [policy_view(p) for p in policy_list()]})


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("policies.write")])
def policies_create(request):
    admin = _need_auth(request)
    if admin is None:
        return Response({"detail": "authentication required"}, status=401)
    ser = PolicyCreateSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    data, error = _with_release(ser.validated_data, request, "release_template_version_id")
    if error is not None:
        return error
    try:
        policy = policy_create(data, admin)
    except Phase3Error as exc:
        return _err(exc)
    return Response(policy_view(policy), status=201)


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("policies.read")])
def policy_detail(request, policy_id):
    if _need_auth(request) is None:
        return Response({"detail": "authentication required"}, status=401)
    obj = policy_get(policy_id)
    if obj is None:
        return _not_found("policy")
    return Response(policy_view(obj))


@api_view(["PATCH"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("policies.write")])
def policy_update_view(request, policy_id):
    admin = _need_auth(request)
    if admin is None:
        return Response({"detail": "authentication required"}, status=401)
    obj = policy_get(policy_id)
    if obj is None:
        return _not_found("policy")
    ser = PolicyUpdateSerializer(data=request.data, partial=True)
    ser.is_valid(raise_exception=True)
    data, error = _with_release(ser.validated_data, request, "release_template_version_id")
    if error is not None:
        return error
    try:
        obj = policy_update(obj, data, admin)
    except Phase3Error as exc:
        return _err(exc)
    return Response(policy_view(obj))


@api_view(["DELETE"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("policies.write")])
def policy_delete_view(request, policy_id):
    admin = _need_auth(request)
    if admin is None:
        return Response({"detail": "authentication required"}, status=401)
    obj = policy_get(policy_id)
    if obj is None:
        return _not_found("policy")
    policy_delete(obj, admin)
    return Response({"status": "deleted"})


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("policies.write")])
def policy_toggle_view(request, policy_id):
    admin = _need_auth(request)
    if admin is None:
        return Response({"detail": "authentication required"}, status=401)
    obj = policy_get(policy_id)
    if obj is None:
        return _not_found("policy")
    return Response(policy_view(policy_toggle(obj, bool(request.data.get("is_active")), admin)))


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("policies.write")])
def policy_assign_view(request, policy_id):
    admin = _need_auth(request)
    if admin is None:
        return Response({"detail": "authentication required"}, status=401)
    obj = policy_get(policy_id)
    if obj is None:
        return _not_found("policy")
    ser = PolicyAssignSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    data = ser.validated_data
    try:
        row, created = policy_assign(
            obj, data["scope"], data.get("scope_id"), data["priority"], admin
        )
    except Phase3Error as exc:
        return _err(exc)
    return Response({
        "id": row.id, "policy_id": policy_id, "scope": row.scope,
        "scope_id": row.scope_id, "priority": row.priority,
    }, status=201 if created else 200)


@api_view(["DELETE"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("policies.write")])
def policy_unassign_view(request, policy_id, assignment_id):
    admin = _need_auth(request)
    if admin is None:
        return Response({"detail": "authentication required"}, status=401)
    from core.models_generated import PolicyAssignments
    row = PolicyAssignments.objects.filter(id=assignment_id, policy_id_id=policy_id).first()
    if row is None:
        return _not_found("policy assignment")
    policy_unassign(row, admin)
    return Response({"status": "unassigned"})


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("policies.write")])
def policy_link_nfsen_view(request, policy_id):
    admin = _need_auth(request)
    if admin is None:
        return Response({"detail": "authentication required"}, status=401)
    obj = policy_get(policy_id)
    if obj is None:
        return _not_found("policy")
    source = NfsenSources.objects.filter(id=request.data.get("nfsen_source_id")).first()
    if source is None:
        return _not_found("nfsen source")
    try:
        rows = policy_link_nfsen(obj, source, int(request.data.get("priority", 50)), admin)
    except Phase3Error as exc:
        return _err(exc)
    return Response({
        "policy_id": policy_id, "nfsen_source_id": source.id,
        "assignments": [r.id for r in rows],
        "link": "via services.nfsen_source_id -> policy_assignments(scope=user)",
    }, status=201)


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("policies.read")])
def policy_resolve_view(request):
    if _need_auth(request) is None:
        return Response({"detail": "authentication required"}, status=401)
    service_id = request.query_params.get("service_id")
    service = Services.objects.filter(id=service_id, archived_at__isnull=True).first()
    if service is None:
        return _not_found("service")
    result = policy_resolve(service)
    return Response({"service_id": service.id, "policy": result})


# --------------------------------------------------------------- Queue ----

@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("templates.read")])
def queue_list_view(request):
    if _need_auth(request) is None:
        return Response({"detail": "authentication required"}, status=401)
    return Response({"events": [queue_view(e) for e in
                               queue_list(request.query_params.get("status"))]})


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("templates.read")])
def queue_detail_view(request, event_id):
    if _need_auth(request) is None:
        return Response({"detail": "authentication required"}, status=401)
    event = queue_get(event_id)
    if event is None:
        return _not_found("queue event")
    return Response(queue_view(event))


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("templates.execute")])
def queue_retry_view(request, event_id):
    admin = _need_auth(request)
    if admin is None:
        return Response({"detail": "authentication required"}, status=401)
    event = queue_get(event_id)
    if event is None:
        return _not_found("queue event")
    try:
        event = queue_retry(event, admin)
    except Phase3Error as exc:
        return _err(exc)
    return Response(queue_view(event))


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("templates.execute")])
def queue_dispatch_view(request):
    admin = _need_auth(request)
    if admin is None:
        return Response({"detail": "authentication required"}, status=401)
    processed, recovered = dispatch_due()
    Audit(
        actor_type="admin", actor_id=admin.id, action="command.dispatch",
        object_type="command_queue", object_id="",
    )
    return Response({
        "processed": [queue_view(e) for e in processed],
        "recovered": [queue_view(e) for e in recovered],
        "real_device_contacted": False,
    })


# ---------------------------------------------------------------- Logs ----

@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("audit.read")])
def audit_logs_view(request):
    if _need_auth(request) is None:
        return Response({"detail": "authentication required"}, status=401)
    ser = AuditFilterSerializer(data=request.query_params)
    ser.is_valid(raise_exception=True)
    rows = audit_logs(ser.validated_data)
    return Response({"logs": [{
        "id": r.id, "actor_type": r.actor_type, "actor_id": r.actor_id,
        "action": r.action, "object_type": r.object_type, "object_id": r.object_id,
        "before": mask_structure(r.before_json), "after": mask_structure(r.after_json),
        "created_at": r.created_at,
    } for r in rows]})


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("audit.read")])
def system_logs_view(request):
    if _need_auth(request) is None:
        return Response({"detail": "authentication required"}, status=401)
    ser = SystemLogFilterSerializer(data=request.query_params)
    ser.is_valid(raise_exception=True)
    rows = system_logs(ser.validated_data)
    return Response({"logs": [{
        "id": r.id, "level": r.level, "component": r.component,
        "message": mask_secrets(r.message), "context": mask_structure(r.context),
        "created_at": r.created_at,
    } for r in rows]})
