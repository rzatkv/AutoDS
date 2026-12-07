"""Phase 3 services: NfSen sources, command templates, policies, command queue.

No function in this module opens SSH, HTTP, or any real network connection.
Only the isolated autods_dev / autods_test databases and Docker mocks are used.
"""
import hashlib
import uuid
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from core.models_generated import (
    AuditLogs,
    CommandExecutionLogs,
    CommandExecutions,
    CommandTemplates,
    CommandTemplateVersions,
    NetworkPolicies,
    NfsenSources,
    OutboxEvents,
    PolicyAssignments,
    Services,
    Settings,
    SystemLogs,
)
from core.phase3_engine import (
    TemplateError,
    canonical_variables,
    mask_secrets,
    mask_structure,
    render,
    sha256_text,
    validate_body,
)
from core.services_common import _audit, _reset_stale_lease

BACKOFF_MINUTES = (1, 2, 4, 8, 16, 30)  # D-67
MAX_ATTEMPTS = 6
QUEUE_LEASE_SECONDS = 60
ALERT_THRESHOLDS = (50, 80, 90, 95, 100)  # docs/06 spec, traffic_alerts CHECK


class Phase3Error(ValueError):
    """Business-rule violation raised by services; views map it to 400/409/422."""


class RealExecutionError(Phase3Error):
    """The REAL template-execute path ran (or tried to run) the shell
    on the device and it failed. Carries the failed execution row so
    the view can report its id instead of a bare error."""

    def __init__(self, message, execution=None):
        super().__init__(message)
        self.execution = execution


def _now():
    return timezone.now()


def _uid():
    return uuid.uuid4().bytes


def log_system(level, component, message, context=None):
    """Write a searchable system log; secrets are redacted before storage."""
    return SystemLogs.objects.create(
        level=level,
        component=component,
        message=mask_secrets(message)[:500],
        context=mask_structure(context) if context is not None else None,
        created_at=_now(),
    )


# _audit now lives once in services_common (shared with services_round
# and phase6_services); imported below.
# ---------------------------------------------------------------------------
# NfSen source (no real NfSen connection — status/history are DB-derived)
# ---------------------------------------------------------------------------

def nfsen_list(include_disabled=True):
    qs = NfsenSources.objects.filter(deleted_at__isnull=True)
    if not include_disabled:
        qs = qs.filter(is_active=True)
    return list(qs.order_by("id"))


def nfsen_get(source_id):
    return NfsenSources.objects.filter(id=source_id, deleted_at__isnull=True).first()


def nfsen_create(data, admin=None):
    obj = NfsenSources.objects.create(
        uuid=_uid(),
        name=data["name"],
        collector_host=data["collector_host"],
        collector_port=int(data.get("collector_port", 2055)),
        flow_version=data["flow_version"],
        v5_enabled=bool(data.get("v5_enabled", False)),
        data_root=data["data_root"],
        rotation_seconds=int(data.get("rotation_seconds", 300)),
        sampling_rate=int(data.get("sampling_rate", 1)),
        is_active=bool(data.get("is_active", True)),
        created_at=_now(),
        updated_at=_now(),
    )
    _audit(admin, "nfsen.created", "nfsen_source", obj.id, after={"name": obj.name})
    log_system("info", "api", "nfsen source created: " + obj.name, {"id": obj.id})
    return obj


def nfsen_update(obj, data, admin=None):
    before = {k: getattr(obj, k) for k in data if hasattr(obj, k)}
    for key, value in data.items():
        setattr(obj, key, value)
    obj.updated_at = _now()
    obj.save()
    after = {k: getattr(obj, k) for k in data if hasattr(obj, k)}
    _audit(admin, "nfsen.updated", "nfsen_source", obj.id, before=before, after=after)
    log_system("info", "api", "nfsen source updated: " + obj.name, {"id": obj.id})
    return obj


def nfsen_delete(obj, admin=None):
    attached = list(
        Services.objects.filter(
            nfsen_source_id=obj, status="active", archived_at__isnull=True
        ).values_list("public_id", flat=True)
    )
    if attached:
        raise Phase3Error("source has active services: " + ", ".join(attached))
    obj.deleted_at = _now()
    obj.is_active = False
    obj.save(update_fields=["deleted_at", "is_active", "updated_at"])
    _audit(admin, "nfsen.deleted", "nfsen_source", obj.id, before={"name": obj.name})
    log_system("info", "api", "nfsen source disabled and archived", {"id": obj.id})
    return obj


def nfsen_toggle(obj, is_active, admin=None):
    if not is_active:
        attached = list(
            Services.objects.filter(
                nfsen_source_id=obj, status="active", archived_at__isnull=True
            ).values_list("public_id", flat=True)
        )
        if attached:
            raise Phase3Error("source has active services: " + ", ".join(attached))
    before = {"is_active": obj.is_active}
    obj.is_active = bool(is_active)
    obj.updated_at = _now()
    obj.save(update_fields=["is_active", "updated_at"])
    _audit(admin, "nfsen.activated" if obj.is_active else "nfsen.deactivated",
           "nfsen_source", obj.id, before=before, after={"is_active": obj.is_active})
    return obj


def nfsen_status(obj):
    """Mock-only status: no NfSen/nfdump connection is ever opened."""
    return {
        "id": obj.id,
        "name": obj.name,
        "is_active": bool(obj.is_active),
        "status": "enabled" if obj.is_active else "disabled",
        "flow_version": obj.flow_version,
        "collector": obj.collector_host + ":" + str(obj.collector_port),
        "monitoring": "mock_only",
        "real_nfsen_contacted": False,
    }


def nfsen_history(obj):
    return list(
        AuditLogs.objects.filter(object_type="nfsen_source", object_id=str(obj.id))
        .order_by("-created_at")
        .values("id", "action", "actor_type", "actor_id", "created_at")
    )


# ---------------------------------------------------------------------------
# Command templates (versioned, no code-generated command strings)
# ---------------------------------------------------------------------------

def template_list(include_disabled=True):
    qs = CommandTemplates.objects.filter(deleted_at__isnull=True)
    if not include_disabled:
        qs = qs.filter(is_active=True)
    return list(qs.order_by("id"))


def template_get(template_id):
    return CommandTemplates.objects.filter(id=template_id, deleted_at__isnull=True).first()


def version_get(template_id, version):
    return CommandTemplateVersions.objects.filter(
        template_id_id=template_id, version=version
    ).first()


def _release_version(data):
    """Resolve an optional release_template_version_id from a
    create/update payload: the version must exist and be approved
    (a release shell runs on a live device, like any executed shell).
    Returns the version object or None; raises Phase3Error otherwise.
    A release version must not be the policy's/template's own version
    (a shell cannot release itself)."""
    if data.get("release_template_version_id") is None:
        return None
    version = CommandTemplateVersions.objects.filter(
        id=data["release_template_version_id"]).first()
    if version is None:
        raise Phase3Error("release template version not found")
    if version.status != "approved":
        raise Phase3Error("release template version must be approved")
    return version


def _release_template(data, self_id=None):
    """Resolve an optional release_template_id (template -> template
    paired release). The linked template must exist; a template
    cannot release itself."""
    if data.get("release_template_id") is None:
        return None
    template = CommandTemplates.objects.filter(
        id=data["release_template_id"], deleted_at__isnull=True).first()
    if template is None:
        raise Phase3Error("release template not found")
    if self_id is not None and template.id == self_id:
        raise Phase3Error("a template cannot release itself")
    return template


def template_create(data, admin=None):
    body = data["body"]
    declared = list(data.get("variables", []))
    validate_body(body, declared)
    release_template = _release_template(data)
    template = CommandTemplates.objects.create(
        uuid=_uid(),
        name=data["name"],
        device_type=data.get("device_type", "cisco_ios"),
        device_model=str(data.get("device_model") or "")[:100],
        action=str(data.get("action") or "")[:40],
        purpose=data["purpose"],
        release_template_id=release_template,
        is_active=bool(data.get("is_active", True)),
        created_at=_now(),
        updated_at=_now(),
    )
    version = CommandTemplateVersions.objects.create(
        template_id=template,
        version=1,
        body=body,
        body_sha256=sha256_text(body),
        variables_json=declared,
        status="draft",
        created_by=admin,
        created_at=_now(),
    )
    _audit(admin, "template.created", "command_template", template.id,
           after={"name": template.name, "version": version.version})
    log_system("info", "api", "command template created: " + template.name,
               {"id": template.id, "version": version.version})
    return template, version


def template_update(template, data, admin=None):
    before = {k: getattr(template, k) for k in ("name", "purpose", "is_active", "device_model", "action") if k in data}
    for key in ("name", "purpose", "is_active", "device_model", "action"):
        if key in data:
            setattr(template, key, data[key])
    if "release_template_id" in data:
        template.release_template_id = _release_template(
            data, self_id=template.id)
    template.updated_at = _now()
    template.save()
    version = None
    if "body" in data:
        version = template_add_version(
            template, data["body"], data.get("variables"), admin
        )
    after = {k: getattr(template, k) for k in ("name", "purpose", "is_active", "device_model", "action") if k in data}
    _audit(admin, "template.updated", "command_template", template.id,
           before=before, after=after)
    return template, version


def template_delete(template, admin=None):
    attached = NetworkPolicies.objects.filter(
        template_version_id__template_id=template, deleted_at__isnull=True
    ).count()
    if attached:
        raise Phase3Error("template is referenced by " + str(attached) + " policy(ies)")
    template.deleted_at = _now()
    template.is_active = False
    template.save(update_fields=["deleted_at", "is_active", "updated_at"])
    _audit(admin, "template.deleted", "command_template", template.id)
    return template


def template_toggle(template, is_active, admin=None):
    before = {"is_active": template.is_active}
    template.is_active = bool(is_active)
    template.updated_at = _now()
    template.save(update_fields=["is_active", "updated_at"])
    _audit(admin, "template.activated" if is_active else "template.deactivated",
           "command_template", template.id, before=before,
           after={"is_active": template.is_active})
    return template


def template_add_version(template, body, declared, admin=None):
    if declared is None:
        raise Phase3Error("variables list is required with a new body")
    validate_body(body, declared)
    last = CommandTemplateVersions.objects.filter(template_id=template).order_by("-version").first()
    next_version = (last.version + 1) if last else 1
    version = CommandTemplateVersions.objects.create(
        template_id=template,
        version=next_version,
        body=body,
        body_sha256=sha256_text(body),
        variables_json=list(declared),
        status="draft",
        created_by=admin,
        created_at=_now(),
    )
    _audit(admin, "template.version_created", "command_template", template.id,
           after={"version": next_version})
    return version


def template_approve(version, admin):
    if version.status == "approved":
        return version
    dry_run = CommandExecutions.objects.filter(
        template_version_id=version, mode="dry_run", status="succeeded"
    ).exists()
    if not dry_run:
        raise Phase3Error("a successful dry run is required before approval")
    if admin is None or not getattr(admin, "id", None):
        raise Phase3Error("approval requires an admin")
    version.status = "approved"
    version.approved_by = admin
    version.approved_at = _now()
    version.save(update_fields=["status", "approved_by", "approved_at"])
    _audit(admin, "template.approved", "command_template_version", version.id,
           before={"status": "draft"}, after={"status": "approved"})
    return version


def template_dry_run(version, variables, device, admin=None):
    """Render only. sent_to_device stays 0 and no SSH session is opened."""
    canon, canon_json = canonical_variables(variables, version.variables_json)
    rendered, commands = render(version.body, canon, version.variables_json)
    key = "dry|%s|%s|%s" % (version.id, device.id, canon_json)
    idem = sha256_text(key)
    existing = CommandExecutions.objects.filter(idempotency_key=idem).first()
    if existing:
        return existing, existing.rendered_text, existing.device_output
    execution = CommandExecutions.objects.create(
        uuid=_uid(),
        template_version_id=version,
        device_id=device,
        mode="dry_run",
        status="succeeded",
        variables_json=canon,
        rendered_text=rendered,
        device_output=mask_secrets("\n".join(commands)),
        idempotency_key=idem,
        requested_by=admin,
        sent_to_device=False,
        created_at=_now(),
        finished_at=_now(),
    )
    CommandExecutionLogs.objects.create(
        execution_id=execution, step="dry_run", level="info",
        output=mask_secrets(rendered), created_at=_now(),
    )
    _audit(admin, "template.dry_run", "command_execution", execution.id,
           after={"mode": "dry_run", "version": version.version, "sent_to_device": False})
    log_system("info", "executor", "dry run rendered (no device contacted)",
               {"execution_id": execution.id, "version_id": version.id})
    return execution, rendered, commands


def template_execute(version, variables, device, admin=None, service=None,
                     real=False, shell_runner=None):
    """Queue a SIMULATED execution (default, unchanged) or — with
    real=True — run the shell on the device for real via the SSH
    engine (core spec). The real path requires stored credentials for
    the device and raises Phase3Error (never a faked success) when
    the shell cannot run; the full output lands in the execution log.

    ``service`` (optional) supplies the %var% context
    (%interfacemode% / %interface% / %shape% ...); any %var% left
    unresolved fails the run. Returns (execution, event_or_None, replay).
    """
    if version.status != "approved":
        raise Phase3Error("only an approved template version can be queued")
    canon, canon_json = canonical_variables(variables, version.variables_json)
    rendered, commands = render(version.body, canon, version.variables_json)
    if real:
        from core.ssh_executor import (
            SshExecutionError,
            UnresolvedVariableError,
            execute_shell_on_device,
            record_shell_execution,
            resolve_percent_variables,
        )

        if service is not None:
            from core.ssh_executor import build_service_context

            try:
                rendered = resolve_percent_variables(
                    rendered, build_service_context(service, device))
            except UnresolvedVariableError as exc:
                raise Phase3Error(str(exc))
            commands = [line for line in rendered.splitlines() if line.strip()]
        elif "%" in rendered:
            try:
                resolve_percent_variables(rendered, {})
            except UnresolvedVariableError as exc:
                raise Phase3Error(str(exc))
        idem = sha256_text("real|%s|%s|%s" % (version.id, device.id, canon_json))
        existing = CommandExecutions.objects.filter(idempotency_key=idem).first()
        if existing:
            return existing, None, True
        try:
            if shell_runner is not None:
                result = shell_runner(device, commands)
            else:
                result = execute_shell_on_device(device, commands)
            output = result.get("output", "") if isinstance(result, dict) else str(result)
        except SshExecutionError as exc:
            execution = record_shell_execution(
                device=device, service=service, template_version=version,
                rendered_text=rendered, variables=canon, output="",
                status="failed", admin=admin, error=str(exc),
                idempotency_key=idem)
            raise RealExecutionError("real execution failed: %s" % exc, execution)
        execution = record_shell_execution(
            device=device, service=service, template_version=version,
            rendered_text=rendered, variables=canon, output=output,
            status="succeeded", admin=admin, idempotency_key=idem)
        log_system("info", "executor",
                   "real execution succeeded on device " + device.name,
                   {"execution_id": execution.id, "version_id": version.id})
        return execution, None, False
    idem = sha256_text("sandbox|%s|%s|%s" % (version.id, device.id, canon_json))
    execution = CommandExecutions.objects.filter(idempotency_key=idem).first()
    if execution:
        event = OutboxEvents.objects.filter(
            aggregate_type="command_execution", aggregate_id=str(execution.id)
        ).first()
        return execution, event, True
    execution = CommandExecutions.objects.create(
        uuid=_uid(),
        template_version_id=version,
        device_id=device,
        mode="sandbox",
        status="pending",
        variables_json=canon,
        rendered_text=rendered,
        idempotency_key=idem,
        requested_by=admin,
        sent_to_device=False,
        created_at=_now(),
    )
    event, created = enqueue(
        event_type="execute_template",
        aggregate_type="command_execution",
        aggregate_id=str(execution.id),
        payload={
            "execution_id": execution.id,
            "version_id": version.id,
            "template_id": version.template_id_id,
            "device_id": device.id,
            "commands": commands,
            "mode": "sandbox",
        },
        idempotency_key="queue|" + idem,
    )
    _audit(admin, "command.queued", "command_execution", execution.id,
           after={"mode": "sandbox", "status": "pending"})
    log_system("info", "executor", "simulated execution queued (no device contacted)",
               {"execution_id": execution.id, "event_id": event.id})
    return execution, event, False


# ---------------------------------------------------------------------------
# Policies (quota trigger, alerts, actions and scope assignments)
# ---------------------------------------------------------------------------

def policy_list(include_disabled=True):
    qs = NetworkPolicies.objects.filter(deleted_at__isnull=True)
    if not include_disabled:
        qs = qs.filter(is_active=True)
    return list(qs.order_by("id"))


def policy_get(policy_id):
    return NetworkPolicies.objects.filter(id=policy_id, deleted_at__isnull=True).first()


def _alert_key(policy_id):
    return "policy:%d:alert_thresholds" % policy_id


def policy_set_alerts(policy, thresholds, admin=None):
    values = sorted(set(int(t) for t in thresholds))
    for value in values:
        if value not in ALERT_THRESHOLDS:
            raise Phase3Error("alert threshold must be one of " +
                              ", ".join(str(t) for t in ALERT_THRESHOLDS))
    Settings.objects.update_or_create(
        setting_key=_alert_key(policy.id),
        defaults={"value_json": values, "updated_by": admin, "updated_at": _now()},
    )
    return values


def policy_alerts(policy):
    row = Settings.objects.filter(setting_key=_alert_key(policy.id)).first()
    return list(row.value_json or []) if row else []


def policy_create(data, admin=None):
    template_version = None
    if data.get("template_version_id") is not None:
        template_version = CommandTemplateVersions.objects.filter(
            id=data["template_version_id"]
        ).first()
        if template_version is None:
            raise Phase3Error("template version not found")
        if template_version.status != "approved":
            raise Phase3Error("policy may only use an approved template version")
    release_version = _release_version(data)
    if release_version is not None and template_version is not None \
            and release_version.id == template_version.id:
        raise Phase3Error("a policy cannot release itself")
    policy = NetworkPolicies.objects.create(
        name=data["name"],
        action=data["action"],
        template_version_id=template_version,
        release_template_version_id=release_version,
        quota_percent_trigger=int(data.get("quota_percent_trigger", 100)),
        is_active=bool(data.get("is_active", True)),
        created_at=_now(),
        updated_at=_now(),
    )
    if "alert_thresholds" in data:
        policy_set_alerts(policy, data["alert_thresholds"], admin)
    for assignment in data.get("assignments", []):
        policy_assign(policy, assignment["scope"], assignment.get("scope_id"),
                      int(assignment["priority"]), admin)
    if data.get("nfsen_source_id") is not None:
        source = NfsenSources.objects.filter(id=data["nfsen_source_id"]).first()
        if source is None:
            raise Phase3Error("nfsen source not found")
        policy_link_nfsen(policy, source, int(data.get("nfsen_priority", 50)), admin)
    _audit(admin, "policy.created", "network_policy", policy.id,
           after={"name": policy.name, "action": policy.action})
    log_system("info", "api", "policy created: " + policy.name, {"id": policy.id})
    return policy


def policy_update(policy, data, admin=None):
    before = {k: getattr(policy, k) for k in
              ("name", "action", "quota_percent_trigger", "is_active") if k in data}
    for key in ("name", "action", "quota_percent_trigger", "is_active"):
        if key in data:
            setattr(policy, key, data[key])
    if "template_version_id" in data:
        version_id = data["template_version_id"]
        if version_id is None:
            policy.template_version_id = None
        else:
            version = CommandTemplateVersions.objects.filter(id=version_id).first()
            if version is None or version.status != "approved":
                raise Phase3Error("template version must exist and be approved")
            policy.template_version_id = version
    if "release_template_version_id" in data:
        release_version = _release_version(data)
        if release_version is not None \
                and policy.template_version_id_id is not None \
                and release_version.id == policy.template_version_id_id:
            raise Phase3Error("a policy cannot release itself")
        policy.release_template_version_id = release_version
    policy.updated_at = _now()
    policy.save()
    if "alert_thresholds" in data:
        policy_set_alerts(policy, data["alert_thresholds"], admin)
    after = {k: getattr(policy, k) for k in
             ("name", "action", "quota_percent_trigger", "is_active") if k in data}
    _audit(admin, "policy.updated", "network_policy", policy.id,
           before=before, after=after)
    return policy


def policy_delete(policy, admin=None):
    policy.deleted_at = _now()
    policy.is_active = False
    policy.save(update_fields=["deleted_at", "is_active", "updated_at"])
    _audit(admin, "policy.deleted", "network_policy", policy.id)
    return policy


def policy_toggle(policy, is_active, admin=None):
    before = {"is_active": policy.is_active}
    policy.is_active = bool(is_active)
    policy.updated_at = _now()
    policy.save(update_fields=["is_active", "updated_at"])
    _audit(admin, "policy.activated" if is_active else "policy.deactivated",
           "network_policy", policy.id, before=before,
           after={"is_active": policy.is_active})
    return policy


def policy_assign(policy, scope, scope_id, priority, admin=None):
    if scope not in ("user", "customer_group", "service_profile", "global",
                      "service", "service_group", "customer"):
        raise Phase3Error("invalid policy scope")
    if scope == "global":
        scope_id = None
    elif scope_id is None:
        raise Phase3Error("scope_id is required for " + scope)
    row, created = PolicyAssignments.objects.get_or_create(
        policy_id=policy, scope=scope, scope_id=scope_id,
        defaults={"priority": priority, "created_at": _now()},
    )
    if not created and row.priority != priority:
        row.priority = priority
        row.save(update_fields=["priority"])
    if created:
        _audit(admin, "policy.assigned", "network_policy", policy.id,
               after={"scope": scope, "scope_id": scope_id, "priority": priority})
    return row, created


def policy_unassign(assignment, admin=None):
    policy_id = assignment.policy_id_id
    assignment.delete()
    _audit(admin, "policy.unassigned", "network_policy", policy_id,
           after={"assignment_id": None})


def policy_link_nfsen(policy, source, priority=50, admin=None):
    """The approved DDL has no policy→nfsen FK.

    Per docs/03 ERD the link travels through services (service.nfsen_source_id)
    and is materialised as 'user' scope assignments for those services.
    """
    services = list(Services.objects.filter(
        nfsen_source_id=source, archived_at__isnull=True
    ).values_list("id", flat=True))
    if not services:
        raise Phase3Error("nfsen source has no services to link")
    rows = []
    for service_id in services:
        row, _ = policy_assign(policy, "user", service_id, priority, admin)
        rows.append(row)
    log_system("info", "api", "policy linked to nfsen source via services",
               {"policy_id": policy.id, "source_id": source.id, "count": len(rows)})
    return rows


def policy_nfsen_policies(source):
    service_ids = list(Services.objects.filter(
        nfsen_source_id=source, archived_at__isnull=True
    ).values_list("id", flat=True))
    ids = PolicyAssignments.objects.filter(scope="user", scope_id__in=service_ids)\
        .values_list("policy_id_id", flat=True).distinct()
    return list(NetworkPolicies.objects.filter(id__in=ids, deleted_at__isnull=True).order_by("id"))


def policy_assignments(policy):
    return list(
        PolicyAssignments.objects.filter(policy_id=policy).order_by("priority", "id")
        .values("id", "scope", "scope_id", "priority", "created_at")
    )


def policy_resolve(service):
    """Priority (§10, extended 2026-11-30, legacy precedence preserved):
    service (scope 'service', legacy 'user') > group (scope
    'service_group' / 'customer_group') > inherited (scope 'customer' /
    'service_profile') > global. Within a rank, lower priority wins."""
    from core.models import ServiceGroupMember
    ranks = {"user": 0, "service": 0, "service_group": 1,
             "customer_group": 1, "customer": 2, "service_profile": 2,
             "global": 3}
    group_ids = set(ServiceGroupMember.objects.filter(
        service_id=service.id).values_list("group_id", flat=True))
    candidates = []
    for row in PolicyAssignments.objects.filter(
        policy_id__is_active=True, policy_id__deleted_at__isnull=True
    ).select_related("policy_id"):
        matches = (
            (row.scope == "global")
            or (row.scope in ("user", "service") and row.scope_id == service.id)
            or (row.scope == "customer_group"
                and row.scope_id == (service.customer_group_id_id or -1))
            or (row.scope == "service_group" and row.scope_id in group_ids)
            or (row.scope == "customer"
                and row.scope_id == (service.customer_id_id or -1))
            or (row.scope == "service_profile"
                and row.scope_id == (service.service_profile_id_id or -1))
        )
        if matches:
            candidates.append((ranks[row.scope], int(row.priority), row.id, row))
    if not candidates:
        return None
    candidates.sort(key=lambda item: item[:3])
    row = candidates[0][3]
    return {
        "policy_id": row.policy_id_id,
        "name": row.policy_id.name,
        "action": row.policy_id.action,
        "template_version_id": (row.policy_id.template_version_id_id
                                if row.policy_id.template_version_id_id else None),
        "release_template_version_id": (
            row.policy_id.release_template_version_id_id
            if row.policy_id.release_template_version_id_id else None),
        "quota_percent_trigger": row.policy_id.quota_percent_trigger,
        "alert_thresholds": policy_alerts(row.policy_id),
        "scope": row.scope,
        "priority": row.priority,
    }


def policy_view(policy):
    return {
        "id": policy.id,
        "name": policy.name,
        "action": policy.action,
        "template_version_id": (policy.template_version_id_id
                                if policy.template_version_id_id else None),
        "release_template_version_id": (
            policy.release_template_version_id_id
            if policy.release_template_version_id_id else None),
        "quota_percent_trigger": policy.quota_percent_trigger,
        "alert_thresholds": policy_alerts(policy),
        "is_active": bool(policy.is_active),
        "assignments": policy_assignments(policy),
    }


# ---------------------------------------------------------------------------
# Command queue (outbox_events) — idempotent, retryable, crash-recoverable
# ---------------------------------------------------------------------------

def queue_status(event):
    """Map stored status to the Phase 3 view: pending/running/success/failed/retry/dead."""
    if event.status == "sent":
        return "success"
    if event.status == "failed":
        return "retry"
    return event.status


def queue_view(event):
    return {
        "id": event.id,
        "event_type": event.event_type,
        "aggregate_type": event.aggregate_type,
        "aggregate_id": event.aggregate_id,
        "status": queue_status(event),
        "stored_status": event.status,
        "attempts": int(event.attempts),
        "next_attempt_at": event.next_attempt_at,
        "last_error": mask_secrets(event.last_error),
        "idempotency_key": event.idempotency_key,
        "created_at": event.created_at,
    }


def enqueue(event_type, aggregate_type, aggregate_id, payload, idempotency_key=None):
    safe_payload = mask_structure(payload)
    if not idempotency_key:
        idempotency_key = "evt|" + sha256_text(
            event_type + "|" + aggregate_type + "|" + aggregate_id + "|" +
            __import__("json").dumps(safe_payload, sort_keys=True, default=str)
        )
    event = OutboxEvents.objects.filter(idempotency_key=idempotency_key).first()
    if event:
        return event, False
    event = OutboxEvents.objects.create(
        aggregate_type=aggregate_type,
        aggregate_id=str(aggregate_id),
        event_type=event_type,
        payload=safe_payload,
        idempotency_key=idempotency_key[:128],
        status="pending",
        attempts=0,
        next_attempt_at=_now(),
        created_at=_now(),
    )
    return event, True


def queue_list(status=None):
    events = list(OutboxEvents.objects.filter(
        aggregate_type="command_execution"
    ).order_by("id"))
    if status:
        events = [event for event in events if queue_status(event) == status]
    return events


def queue_get(event_id):
    return OutboxEvents.objects.filter(
        id=event_id, aggregate_type="command_execution"
    ).first()


def recover_expired_leases(now=None):
    """A worker that died leaves 'running' rows: return them to the queue."""
    now = now or _now()
    stale = list(OutboxEvents.objects.filter(
        status="running", lease_until__lt=now
    ))
    for event in stale:
        _reset_stale_lease(event, now)
        _audit(None, "command.recovered", "command_queue", event.id)
        log_system("warn", "worker", "stale command lease recovered",
                   {"event_id": event.id})
    return stale


def dispatch_due(limit=20):
    """Process due events with a MOCK executor. No device/network I/O.

    DEMO MODE ONLY: in production the mock executor must never mark a
    sandbox execution "succeeded" without contacting any device (user,
    2026-12-07 — demo data on the live site). Due events stay pending;
    the real path is template_execute(real=True) over SSH.
    """
    recovered = recover_expired_leases()
    if not settings.DEMO_MODE:
        log_system(
            "info", "worker",
            "command dispatch skipped (no real device transport configured)",
            {"source": "unconfigured"})
        return [], recovered
    now = _now()
    due = list(OutboxEvents.objects.filter(
        aggregate_type="command_execution", status="pending",
        next_attempt_at__lte=now,
    ).order_by("id")[:limit])
    processed = []
    for event in due:
        with transaction.atomic():
            event = OutboxEvents.objects.select_for_update().get(id=event.id)
            if event.status != "pending":
                continue
            event.status = "running"
            event.lease_until = now + timedelta(seconds=QUEUE_LEASE_SECONDS)
            event.save(update_fields=["status", "lease_until"])
            execution = CommandExecutions.objects.filter(
                id=int(event.payload.get("execution_id"))
            ).first()
            if execution is None:
                queue_fail(event, "linked execution not found")
                processed.append(event)
                continue
            if execution.status not in ("succeeded", "no_change"):
                execution.status = "succeeded"
                execution.started_at = now
                execution.finished_at = _now()
                execution.device_output = mask_secrets(
                    "MOCK: simulated, no device contacted; commands=" +
                    str(len(event.payload.get("commands", [])))
                )
                execution.sent_to_device = False
                execution.save(update_fields=[
                    "status", "started_at", "finished_at", "device_output",
                    "sent_to_device",
                ])
                CommandExecutionLogs.objects.create(
                    execution_id=execution, step="send", level="info",
                    output=execution.device_output, created_at=_now(),
                )
            event.status = "sent"
            event.sent_at = _now()
            event.lease_until = None
            event.save(update_fields=["status", "sent_at", "lease_until"])
            _audit(None, "command.succeeded", "command_execution", execution.id)
            log_system("info", "worker", "mock command completed (no device contacted)",
                       {"execution_id": execution.id, "event_id": event.id})
            processed.append(event)
    return processed, recovered


def queue_fail(event, error):
    """Simulated transport failure: retry with backoff, dead after 6 attempts."""
    event.attempts = int(event.attempts) + 1
    event.last_error = mask_secrets(str(error))[:500]
    if event.attempts >= MAX_ATTEMPTS:
        event.status = "dead"
        action = "command.dead"
    else:
        event.status = "failed"
        wait = BACKOFF_MINUTES[event.attempts - 1]
        event.next_attempt_at = _now() + timedelta(minutes=wait)
        action = "command.retry_scheduled"
    event.lease_until = None
    event.save(update_fields=[
        "status", "attempts", "last_error", "next_attempt_at", "lease_until",
    ])
    execution = CommandExecutions.objects.filter(
        id=int(event.payload.get("execution_id"))
    ).first()
    if execution is not None:
        execution.status = "failed"
        execution.error = event.last_error
        execution.finished_at = _now()
        execution.save(update_fields=["status", "error", "finished_at"])
    _audit(None, action, "command_queue", event.id,
           after={"attempts": event.attempts, "status": event.status})
    log_system("warn", "worker", "command failed, retry scheduled",
               {"event_id": event.id, "attempts": event.attempts})
    return event


def queue_retry(event, admin=None):
    """Manual retry of a failed/dead event (D-67 manual Retry button)."""
    if event.status not in ("failed", "dead"):
        raise Phase3Error("only failed or dead events can be retried")
    event.status = "pending"
    event.next_attempt_at = _now()
    event.lease_until = None
    event.last_error = None
    event.save(update_fields=["status", "next_attempt_at", "lease_until", "last_error"])
    _audit(admin, "command.retried", "command_queue", event.id)
    return event


# ---------------------------------------------------------------------------
# Searchable logs (never contain secrets)
# ---------------------------------------------------------------------------

def audit_logs(filters=None):
    qs = AuditLogs.objects.all().order_by("-created_at")
    filters = filters or {}
    if filters.get("action"):
        qs = qs.filter(action__contains=filters["action"])
    if filters.get("object_type"):
        qs = qs.filter(object_type=filters["object_type"])
    if filters.get("actor_type"):
        qs = qs.filter(actor_type=filters["actor_type"])
    if filters.get("actor_id"):
        qs = qs.filter(actor_id=filters["actor_id"])
    if filters.get("date_from"):
        qs = qs.filter(created_at__gte=filters["date_from"])
    if filters.get("date_to"):
        qs = qs.filter(created_at__lte=filters["date_to"])
    return list(qs[:500])


def system_logs(filters=None):
    qs = SystemLogs.objects.all().order_by("-created_at")
    filters = filters or {}
    if filters.get("level"):
        qs = qs.filter(level=filters["level"])
    if filters.get("component"):
        qs = qs.filter(component=filters["component"])
    if filters.get("date_from"):
        qs = qs.filter(created_at__gte=filters["date_from"])
    if filters.get("date_to"):
        qs = qs.filter(created_at__lte=filters["date_to"])
    return list(qs[:500])
