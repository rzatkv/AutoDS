# Core spec (user, 2026-12-01): paired release + provisioning.
# - CommandTemplates.release_template_id: nullable self-FK — the
#   template whose shell undoes this template's shell.
# - NetworkPolicies.release_template_version_id: the template version
#   whose shell undoes this policy's limiting action.
# - Services.provisioned_at: when the service was provisioned on its
#   router (NULL = never provisioned).
# - CommandExecutions.template_version_id becomes NULLABLE: provision /
#   quota / release shells run verbatim from the core spec (they contain
#   e.g. "copy run st", forbidden in phase-3 templates) and are not
#   template versions, but their runs still belong in the execution log.
# - TrafficActions.release_template_version_id: the release shell
#   resolved when that limiting action fired.
from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0020_merge_panel_name_traffic_basis"),
    ]

    operations = [
        migrations.AddField(
            model_name="commandtemplates",
            name="release_template_id",
            field=models.ForeignKey(
                blank=True, db_column="release_template_id", null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="command_templates_release_template_id_set",
                to="core.commandtemplates"),
        ),
        migrations.AddField(
            model_name="networkpolicies",
            name="release_template_version_id",
            field=models.ForeignKey(
                blank=True, db_column="release_template_version_id",
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="network_policies_release_template_version_id_set",
                to="core.commandtemplateversions"),
        ),
        migrations.AddField(
            model_name="services",
            name="provisioned_at",
            field=models.DateTimeField(null=True),
        ),
        migrations.AlterField(
            model_name="commandexecutions",
            name="template_version_id",
            field=models.ForeignKey(
                db_column="template_version_id", null=True,
                on_delete=django.db.models.deletion.RESTRICT,
                related_name="command_executions_template_version_id_set",
                to="core.commandtemplateversions"),
        ),
        migrations.AddField(
            model_name="trafficactions",
            name="release_template_version_id",
            field=models.ForeignKey(
                blank=True, db_column="release_template_version_id",
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="traffic_actions_release_template_version_id_set",
                to="core.commandtemplateversions"),
        ),
    ]
