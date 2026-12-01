#!/usr/bin/env python3
"""Rebuild the AutoDS reference database (autods_dev) from the SQL schema.

The schema integration test (backend/core/tests/test_schema_integration.py)
always introspects autods_dev, never the disposable autods_test. It expects:
  * all 55 tables exactly as in database/migrations/0001_initial_schema.sql
    (final model state, migrations 0001-0006),
  * traffic_raw_usage RANGE partitions p2026_10 / p2026_11 / p2026_12 / p_future,
  * the generated columns and ck_* CHECK constraints from that file,
  * 71 FOREIGN KEY constraints: 66 core FKs + 4 django_celery_beat FKs
    + 1 password_reset_tokens FK. (Round 3, 2026-12-01: +4 core FKs —
    fk_devices_nfsen, fk_command_templates_release,
    fk_network_policies_release, fk_traffic_actions_release.)

So this script (1) drops every table in autods_dev and loads the SQL file,
then (2) runs `manage.py migrate django_celery_beat` so the beat tables exist.

WARNING (2026-12-01, theme-persistence bug): loading the SQL alone leaves
the database BEHIND the Django models. The SQL file is the model state at
migrations 0001-0006, but the code is at 0022; the schema integration test
used to skip the migration-managed tables, so the drift was invisible and
GET/PUT /users/me/preferences 500'd with "Unknown column
'admin_preferences.calendar_system'" — the saved theme never reached the
server and the default theme returned after every login. After ANY rebuild,
bring the core migrations current (the migration files are the authority;
the tables they create already exist in the SQL-loaded schema, so most of
them must be FAKED, and only the ones with genuinely missing effects are
applied for real — e.g. 2026-12-01: fake 0007, apply 0008, fake 0009,
apply 0010, fake 0011, apply 0012, apply 0013, apply 0014, fake 0015,
fake 0016_service_statuses, apply 0016_admin_granular_permissions,
fake 0017-0022; 0014 needs a placeholder customer_wallets table first,
because its DeleteModel drops a table the SQL never created). The schema
integration test now checks EVERY table against the models and fails on
any missing column, so a stale rebuild fails the test suite instead of
silently breaking endpoints. Always re-run the full Django suite after a
rebuild and confirm `manage.py showmigrations core` shows no unapplied
migrations.

Usage (from the repo root, with the venv active):
    AUTODS_DB_HOST=127.0.0.1 AUTODS_DB_PORT=3306 \\
    AUTODS_DB_USER=autods_dev AUTODS_DB_PASSWORD=... \\
    python3 database/rebuild_reference_db.py

The DB user must be able to CREATE/DROP tables in autods_dev. Nothing here
touches WHMCS, routers, or any production database.
"""
import os
import subprocess
import sys
from pathlib import Path

import pymysql

REPO = Path(__file__).resolve().parents[1]
SQL_FILE = REPO / "database" / "migrations" / "0001_initial_schema.sql"
DB_NAME = os.environ.get("AUTODS_DB_NAME", "autods_dev")


def _split_statements(sql: str):
    """Split SQL text into statements, respecting quotes and -- comments."""
    statements, buf = [], []
    quote = None
    i, n = 0, len(sql)
    while i < n:
        ch = sql[i]
        if quote:
            buf.append(ch)
            if ch == quote:
                if i + 1 < n and sql[i + 1] == quote:  # escaped quote
                    buf.append(sql[i + 1])
                    i += 2
                    continue
                quote = None
            i += 1
            continue
        if ch in ("'", '"', "`"):
            quote = ch
            buf.append(ch)
            i += 1
            continue
        if sql.startswith("--", i):
            end = sql.find("\n", i)
            i = n if end == -1 else end
            continue
        if ch == ";":
            stmt = "".join(buf).strip()
            if stmt:
                statements.append(stmt)
            buf = []
            i += 1
            continue
        buf.append(ch)
        i += 1
    tail = "".join(buf).strip()
    if tail:
        statements.append(tail)
    return statements


def main() -> int:
    conn = pymysql.connect(
        host=os.environ.get("AUTODS_DB_HOST", "127.0.0.1"),
        port=int(os.environ.get("AUTODS_DB_PORT", "3306")),
        user=os.environ.get("AUTODS_DB_USER", "autods_dev"),
        password=os.environ.get("AUTODS_DB_PASSWORD", ""),
        database=DB_NAME,
        charset="utf8mb4",
    )
    try:
        with conn.cursor() as cur:
            cur.execute("SET FOREIGN_KEY_CHECKS=0")
            cur.execute(
                "SELECT table_name FROM information_schema.tables "
                "WHERE table_schema=%s",
                (DB_NAME,),
            )
            for (table,) in cur.fetchall():
                cur.execute(f"DROP TABLE IF EXISTS `{table}`")
            cur.execute("SET FOREIGN_KEY_CHECKS=1")
            sql = SQL_FILE.read_text(encoding="utf-8")
            statements = _split_statements(sql)
            for stmt in statements:
                if stmt.upper().startswith("SET "):
                    continue  # session settings; handled by the connection
                cur.execute(stmt)
        conn.commit()
        print(f"loaded {len(statements)} statements into {DB_NAME}")
    finally:
        conn.close()

    env = dict(os.environ)
    env.setdefault("AUTODS_DEBUG", "1")
    env.setdefault("AUTODS_SECRET_KEY", "test-secret-key-for-lab")
    env.setdefault("AUTODS_RATE_LIMIT_ENABLED", "0")
    result = subprocess.run(
        [sys.executable, str(REPO / "backend" / "manage.py"),
         "migrate", "django_celery_beat", "--noinput"],
        env=env,
        cwd=str(REPO / "backend"),
    )
    return result.returncode


if __name__ == "__main__":
    raise SystemExit(main())
