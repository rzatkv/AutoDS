"""Phase 3 URL configuration (mounted under /api/v1/)."""
from django.urls import path

from core import api_views_phase3 as v

urlpatterns = [
    # NfSen sources (mock only — no real NfSen connection)
    path("nfsen-sources", v.nfsen_sources_list, name="phase3-nfsen-list"),
    path("nfsen-sources/create", v.nfsen_sources_create, name="phase3-nfsen-create"),
    path("nfsen-sources/<int:source_id>", v.nfsen_source_detail, name="phase3-nfsen-detail"),
    path("nfsen-sources/<int:source_id>/update", v.nfsen_source_update, name="phase3-nfsen-update"),
    path("nfsen-sources/<int:source_id>/delete", v.nfsen_source_delete, name="phase3-nfsen-delete"),
    path("nfsen-sources/<int:source_id>/toggle", v.nfsen_source_toggle, name="phase3-nfsen-toggle"),
    path("nfsen-sources/<int:source_id>/policies", v.nfsen_source_policies, name="phase3-nfsen-policies"),

    # Command templates
    path("command-templates", v.templates_list, name="phase3-templates-list"),
    path("command-templates/create", v.templates_create, name="phase3-templates-create"),
    path("command-templates/<int:template_id>", v.template_detail, name="phase3-template-detail"),
    path("command-templates/<int:template_id>/update", v.template_update_view, name="phase3-template-update"),
    path("command-templates/<int:template_id>/delete", v.template_delete_view, name="phase3-template-delete"),
    path("command-templates/<int:template_id>/toggle", v.template_toggle_view, name="phase3-template-toggle"),
    path("command-templates/<int:template_id>/versions", v.template_add_version_view, name="phase3-template-version-add"),
    path("command-templates/<int:template_id>/versions/<int:version>/approve",
         v.template_approve_view, name="phase3-template-version-approve"),
    path("command-templates/<int:template_id>/versions/<int:version>/dry-run",
         v.template_dry_run_view, name="phase3-template-dry-run"),
    path("command-templates/<int:template_id>/versions/<int:version>/execute",
         v.template_execute_view, name="phase3-template-execute"),
    path("command-executions", v.command_executions_list, name="phase3-executions-list"),
    path("command-executions/<int:execution_id>", v.command_execution_detail, name="phase3-execution-detail"),

    # Policies
    path("policies", v.policies_list, name="phase3-policies-list"),
    path("policies/create", v.policies_create, name="phase3-policies-create"),
    path("policies/resolve", v.policy_resolve_view, name="phase3-policy-resolve"),
    path("policies/<int:policy_id>", v.policy_detail, name="phase3-policy-detail"),
    path("policies/<int:policy_id>/update", v.policy_update_view, name="phase3-policy-update"),
    path("policies/<int:policy_id>/delete", v.policy_delete_view, name="phase3-policy-delete"),
    path("policies/<int:policy_id>/toggle", v.policy_toggle_view, name="phase3-policy-toggle"),
    path("policies/<int:policy_id>/assign", v.policy_assign_view, name="phase3-policy-assign"),
    path("policies/<int:policy_id>/assign/<int:assignment_id>",
         v.policy_unassign_view, name="phase3-policy-unassign"),
    path("policies/<int:policy_id>/nfsen-sources",
         v.policy_link_nfsen_view, name="phase3-policy-nfsen-link"),

    # Command queue (simulated / sandbox only)
    path("command-queue", v.queue_list_view, name="phase3-queue-list"),
    path("command-queue/dispatch", v.queue_dispatch_view, name="phase3-queue-dispatch"),
    path("command-queue/<int:event_id>", v.queue_detail_view, name="phase3-queue-detail"),
    path("command-queue/<int:event_id>/retry", v.queue_retry_view, name="phase3-queue-retry"),

    # Searchable logs
    path("audit-logs", v.audit_logs_view, name="phase3-audit-logs"),
    path("system-logs", v.system_logs_view, name="phase3-system-logs"),
]
