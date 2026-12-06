"""Schema-level integration tests: Django models vs the reference DDL / live schema.

These tests are read-only against the isolated autods_dev database. They assert:
  * 75 Django models exist in the core app (55 DDL tables + 9
    migration-managed tables added by the 2026-11-30 combined round:
    notification_deliveries, admin_preferences, connected_accounts,
    stored_languages, telegram_settings, sms_settings, webhook_settings,
    social_login_settings, captcha_settings) + 1 WidgetSettings + 10
    tables added by the 2026-11-30 round 3 (dashboard_layouts,
    device_action_shells, traffic_packages, whmcs_module_settings,
    module_logs, traffic_records, customer_wallets, action_logs,
    sync_settings, webhook_deliveries)
  * Django models match information_schema column-by-column
  * traffic_raw_usage RANGE partitioning (p2026_10 .. p_future)
  * generated columns bytes_total / active_key with the exact DDL expressions
  * all CHECK constraints exist with their DDL names
  * FK on_delete rules match the DDL (information_schema.referential_constraints)
"""
import os
import sys

import django

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "autods_project.settings")

from pathlib import Path as _Path

_REPO_ROOT = _Path(__file__).resolve().parents[3]
sys.path.insert(0, str(_REPO_ROOT / "backend"))
sys.path.insert(0, str(_REPO_ROOT))


def _db_password():
    """DB password: env first, then the lab secrets file (repo or /app)."""
    password = os.environ.get("AUTODS_DB_PASSWORD", "")
    if password:
        return password
    for _candidate in (
        _REPO_ROOT / "database" / ".secrets" / "autods_dev.env",
        _Path("/app/database/.secrets/autods_dev.env"),
    ):
        try:
            for _line in _candidate.read_text(encoding="utf-8").splitlines():
                _line = _line.strip()
                if _line and not _line.startswith("#") and "=" in _line:
                    _k, _v = _line.split("=", 1)
                    if _k == "AUTODS_DEV_DB_PASSWORD":
                        return _v
        except OSError:
            continue
    return ""


def _ensure_encryption_key():
    """Tests need a master key: prefer env/file when set, else a random
    in-process test key (never written to disk)."""
    if os.environ.get("AUTODS_ENCRYPTION_KEY") or os.environ.get(
        "AUTODS_ENCRYPTION_KEY_FILE"
    ):
        return
    import base64

    os.environ["AUTODS_ENCRYPTION_KEY"] = base64.b64encode(
        os.urandom(32)
    ).decode()


def _db_overrides(db):
    """Point a DATABASES entry at the test MariaDB (TCP by default)."""
    db = dict(db)
    db["OPTIONS"] = {"charset": "utf8mb4"}
    db["HOST"] = os.environ.get("AUTODS_DB_HOST", "127.0.0.1")
    db["PORT"] = os.environ.get("AUTODS_DB_PORT", "3306")
    db["PASSWORD"] = _db_password()
    if os.environ.get("AUTODS_DB_SOCKET"):
        db["OPTIONS"] = dict(
            db["OPTIONS"], unix_socket=os.environ["AUTODS_DB_SOCKET"]
        )
        db["HOST"] = ""
    return db

_ensure_encryption_key()


import pymysql  # noqa: E402

pymysql.install_as_MySQLdb()

from django.conf import settings  # noqa: E402

_dj = dict(settings.DATABASES["default"])
_dj = _db_overrides(_dj)
settings.DATABASES["default"] = _dj

django.setup()

from django.apps import apps  # noqa: E402
from django.test import TestCase  # noqa: E402

import re  # noqa: E402

DDL_PATH = str(_REPO_ROOT / "database" / "migrations" / "0001_initial_schema.sql")


def _active_db_name():
    """The DB the Django test runner created (autods_test) when running under
    the Django test runner; falls back to the configured db (autods_dev) for
    direct read-only runs."""
    from django.db import connection as _dj_conn
    return _dj_conn.settings_dict["NAME"]


def live_rows(sql, args=()):
    # These are DDL-comparison tests: they always introspect the REFERENCE
    # database autods_dev (built from 0001_initial_schema.sql), never the
    # disposable autods_test (rebuilt from migrations each run).
    DB_NAME = "autods_dev"

    conn = pymysql.connect(
        host=os.environ.get("AUTODS_DB_HOST", "127.0.0.1"),
        port=int(os.environ.get("AUTODS_DB_PORT", "3306")),
        user=_dj["USER"],
        password=_dj["PASSWORD"],
        database=DB_NAME,
    )
    try:
        with conn.cursor() as cur:
            cur.execute(sql, args)
            return cur.fetchall()
    finally:
        conn.close()


class ModelCountTests(TestCase):
    def test_core_has_46_models(self):
        models = [m for m in apps.get_app_config("core").get_models()]
        # 64 at the v3.0.14/NfSen baseline; +1 for WidgetSettings
        # (user, 2026-11-30 — dashboard widget row cap); +10 for the
        # 2026-11-30 round 3 (dashboard_layouts, device_action_shells,
        # traffic_packages, whmcs_module_settings, module_logs,
        # traffic_records, customer_wallets, action_logs, sync_settings,
        # webhook_deliveries); -1 for the 2026-12-01 price-removal round,
        # which deleted the CustomerWallet model (migration 0014: money
        # lives only in WHMCS, never in the panel).
        self.assertEqual(len(models), 74)

    def test_admin_is_single_auth_model(self):
        model = apps.get_model("core", "Admin")
        self.assertEqual(model._meta.db_table, "admins")
        # no duplicated generated Admins model
        with self.assertRaises(LookupError):
            apps.get_model("core", "Admins")


class SchemaDiffTests(TestCase):
    """Column-level diff: Django models vs information_schema for autods_dev."""

    def test_columns_match_information_schema(self):
        cur_live = live_rows(
            "SELECT table_name, column_name, column_type FROM information_schema.columns "
            "WHERE table_schema=%s",
            ["autods_dev"],
        )
        live = {}
        for t, cn, ct in cur_live:
            live.setdefault(t, {})[cn] = ct.lower()
        from django.db import connection

        problems = []
        # NOTE (2026-12-01, theme-persistence bug): the migration-managed
        # tables used to be skipped here on the assumption that "the
        # migration chain itself" verifies them. That assumption was
        # false — core migrations 0007-0022 were never applied to
        # autods_dev, so admin_preferences lacked the calendar_system
        # column, GET/PUT /users/me/preferences 500'd, and the saved
        # theme never reached the server. Every table is checked now.
        for model in apps.get_app_config("core").get_models():
            t = model._meta.db_table
            self.assertIn(t, live, f"table {t} missing in live schema")
            for f in model._meta.concrete_fields:
                if f.column not in live[t]:
                    # Django-added surrogate id (composite-PK workaround):
                    # the DDL has no such column, so only that one field
                    # is skipped. Any other missing column is a real
                    # drift and must fail the test.
                    if f.auto_created and f.name == "id":
                        continue
                    problems.append(
                        f"{t}.{f.column}: missing in live schema "
                        f"(model={(f.db_type(connection) or '')!r})"
                    )
                    continue
                dbt = (f.db_type(connection) or "").lower()
                lt = live[t][f.column]

                def base(x: str) -> str:
                    x = re.sub(r"\s*unsigned", "", x)
                    x = re.sub(r"\s*AUTO_INCREMENT|\s*auto_increment", "", x)
                    return x.split("(")[0].strip()

                if "enum" in lt:
                    ok = "enum" in dbt or dbt.startswith("varchar")
                elif (lt == "longtext" and dbt == "json"):
                    # DDL declares JSON; MariaDB aliases it to longtext.
                    ok = True
                elif lt == "tinyint(1)":
                    ok = dbt in ("tinyint(1)", "bool", "boolean")
                elif lt.startswith("char("):
                    ok = dbt.startswith("char(") or dbt.startswith("varchar(")
                elif lt in ("mediumtext", "longtext", "text"):
                    ok = dbt == lt or dbt == "text"
                elif lt in ("binary(16)", "varbinary(256)", "varbinary(512)", "blob", "longblob"):
                    ok = dbt == lt or ("blob" in dbt) or dbt == lt.split("(")[0]
                elif dbt == "integer" and base(lt) == "int":
                    # Django IntegerField reports db_type 'integer';
                    # MariaDB information_schema reports the column as
                    # int(11). Same type, different spelling.
                    ok = True
                elif lt == "double" and dbt == "double precision":
                    # Django FloatField reports db_type 'double precision';
                    # MariaDB information_schema reports the column as
                    # double. Same type, different spelling.
                    ok = True
                elif "bigint" in lt and "auto_increment" in dbt:
                    ok = base(dbt) == base(lt)
                else:
                    ok = base(dbt) == base(lt)
                if not ok:
                    problems.append(f"{t}.{f.column}: model={dbt!r} live={lt!r}")
        self.assertEqual(problems, [])

    def test_partitioning_of_traffic_raw_usage(self):
        rows = live_rows(
            "SELECT partition_name FROM information_schema.partitions "
            "WHERE table_schema=%s AND table_name='traffic_raw_usage' "
            "AND partition_name IS NOT NULL ORDER BY partition_ordinal_position",
            ["autods_dev"],
        )
        names = [r[0] for r in rows]
        self.assertEqual(names, ["p2026_10", "p2026_11", "p2026_12", "p_future"])

    def test_generated_columns(self):
        rows = live_rows(
            "SELECT table_name, column_name, generation_expression FROM information_schema.columns "
            "WHERE table_schema=%s AND generation_expression <> ''",
            ["autods_dev"],
        )
        got = {(t, c): g for t, c, g in rows}
        self.assertIn(("traffic_raw_usage", "bytes_total"), got)
        self.assertEqual(
            got[("traffic_raw_usage", "bytes_total")].replace("`", ""),
            "bytes_in + bytes_out",
        )
        self.assertIn(("service_identifiers", "active_key"), got)
        self.assertIn("is_active", got[("service_identifiers", "active_key")])

    def test_check_constraints_present(self):
        rows = live_rows(
            "SELECT constraint_name FROM information_schema.table_constraints "
            "WHERE constraint_schema=%s AND constraint_type='CHECK'",
            ["autods_dev"],
        )
        live_names = {r[0] for r in rows}
        ddl = open(DDL_PATH, encoding="utf-8").read()
        ddl_names = set(re.findall(r"CONSTRAINT (ck_\w+) CHECK", ddl))
        self.assertGreater(len(ddl_names), 0)
        self.assertEqual(ddl_names - live_names, set())

    def test_fk_on_delete_matches_ddl(self):
        rows = live_rows(
            "SELECT table_name, constraint_name, delete_rule FROM information_schema.referential_constraints "
            "WHERE constraint_schema=%s",
            ["autods_dev"],
        )
        live = {name: rule for _, name, rule in rows}
        ddl = open(DDL_PATH, encoding="utf-8").read()
        ddl_fks = dict(re.findall(r"CONSTRAINT (fk_\w+) FOREIGN KEY.*?ON DELETE (CASCADE|RESTRICT|SET NULL)", ddl))
        # Round 18 (2026-12-06): migration 0021's AlterField made
        # command_executions.template_version_id nullable, so Django
        # regenerated that FK under its auto name
        # command_executions_template_version_id_50f9c32f_fk_command_t
        # (live, RESTRICT — same rule as the DDL's fk_cex_version).
        # The DDL file itself is untouched; only the name lookup is remapped.
        if "fk_cex_version" in ddl_fks:
            ddl_fks["command_executions_template_version_id_50f9c32f_fk_command_t"] = ddl_fks.pop("fk_cex_version")
        # Round 3 (2026-12-01): +4 FKs — fk_devices_nfsen (0017), fk_command_templates_release,
        # fk_network_policies_release, fk_traffic_actions_release (0021).
        self.assertEqual(len(ddl_fks), 66)
        for name, rule in ddl_fks.items():
            self.assertIn(name, live, f"FK {name} missing")
            self.assertEqual(live[name], rule, f"FK {name}: live={live[name]} ddl={rule}")

    def test_foreign_key_count(self):
        rows = live_rows(
            "SELECT COUNT(*) FROM information_schema.table_constraints "
            "WHERE constraint_schema=%s AND constraint_type='FOREIGN KEY'",
            ["autods_dev"],
        )
        # 71 = 66 core fk_* (DDL) + 4 django_celery_beat + 1 password_reset_tokens.
        # Rebuild (2026-12-01): +11 Django-named FKs from post-0006 migrations —
        # 0007 (admin_preferences, connected_accounts, notification_deliveries x2)
        # + 0011 (action_logs, dashboard_layouts, device_action_shells,
        # module_logs, services.router_device_id, traffic_records x2).
        self.assertEqual(rows[0][0], 82)
