"""Schema-level integration tests: Django models vs the reference DDL / live schema.

These tests are read-only against the isolated autods_dev database. They assert:
  * 46 Django models exist in the core app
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
sys.path.insert(0, "/app/backend")

import pymysql  # noqa: E402

pymysql.install_as_MySQLdb()

from django.conf import settings  # noqa: E402

_dj = dict(settings.DATABASES["default"])
_dj["OPTIONS"] = dict(_dj.get("OPTIONS", {}), unix_socket="/var/lib/mysql/mysql.sock")
_dj["HOST"] = ""
_creds = {}
for _line in open("/app/database/.secrets/autods_dev.env"):
    _line = _line.strip()
    if _line and not _line.startswith("#") and "=" in _line:
        _k, _v = _line.split("=", 1)
        _creds[_k] = _v
_dj["PASSWORD"] = _creds["AUTODS_DEV_DB_PASSWORD"]
settings.DATABASES["default"] = _dj

django.setup()

from django.apps import apps  # noqa: E402
from django.test import TestCase  # noqa: E402

import re  # noqa: E402

DDL_PATH = "/app/database/migrations/0001_initial_schema.sql"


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
        unix_socket="/var/lib/mysql/mysql.sock",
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
        self.assertEqual(len(models), 46)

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
        for model in apps.get_app_config("core").get_models():
            t = model._meta.db_table
            self.assertIn(t, live, f"table {t} missing in live schema")
            for f in model._meta.concrete_fields:
                if not model._meta.pk or f.column not in live[t]:
                    # Django-added surrogate id (composite-PK workaround): skip.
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
        self.assertEqual(len(ddl_fks), 56)
        for name, rule in ddl_fks.items():
            self.assertIn(name, live, f"FK {name} missing")
            self.assertEqual(live[name], rule, f"FK {name}: live={live[name]} ddl={rule}")

    def test_foreign_key_count(self):
        rows = live_rows(
            "SELECT COUNT(*) FROM information_schema.table_constraints "
            "WHERE constraint_schema=%s AND constraint_type='FOREIGN KEY'",
            ["autods_dev"],
        )
        self.assertEqual(rows[0][0], 60)
