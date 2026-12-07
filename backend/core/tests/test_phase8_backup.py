"""Phase 8 tests — backup creation, AES-256, gzip, checksum, restore, schedule."""
import os
import re
import sys
import tempfile
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch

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



import pymysql
pymysql.install_as_MySQLdb()

from django.conf import settings as dj_settings

DB = dict(dj_settings.DATABASES["default"])
DB = _db_overrides(DB)
dj_settings.DATABASES["default"] = DB


import django

django.setup()

from django.test import TestCase

from core.backup import (
    apply_retention, create_db_backup, create_file_backup, decrypt, dump_sql,
    restore_db_backup, restore_file_backup, scheduled_backup, utc_now,
    verify_backup,
)
from core.models_generated import NfsenSources, Notifications, SystemLogs

NAME_RE = re.compile(r"^autods-lab-db-\d{8}T\d{6}Z$")


class BackupTests(TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir = self.tmp.name
        self.key = os.urandom(32)
        self.key_path = os.path.join(self.dir, "backup.key")
        with open(self.key_path, "wb") as handle:
            handle.write(self.key)

    def source_row(self, name="p8-backup-marker"):
        import uuid
        row, _ = NfsenSources.objects.get_or_create(
            name=name,
            defaults={
                "uuid": uuid.uuid4().bytes, "collector_host": "127.0.0.1",
                "flow_version": "v9", "data_root": "/tmp/p8",
            },
        )
        return row

    def test_dump_sql_contains_rows(self):
        self.source_row("p8-dump-marker")
        sql, stats = dump_sql()
        self.assertIn("p8-dump-marker", sql)
        self.assertGreater(stats["rows"], 0)
        self.assertGreater(stats["tables"], 40)

    def test_backup_creates_encrypted_compressed_artifact(self):
        self.source_row()
        moment = utc_now().replace(microsecond=0)
        meta = create_db_backup("lab", self.dir, self.key, moment)
        self.assertTrue(NAME_RE.match(meta["name"]))
        self.assertTrue(os.path.exists(meta["path"]))
        self.assertTrue(os.path.exists(meta["checksum_path"]))
        encrypted = Path(meta["path"]).read_bytes()
        self.assertNotIn(b"p8-backup-marker", encrypted)
        restored = verify_backup(meta["path"], self.key)
        self.assertIn(b"p8-backup-marker", restored)

    def test_encryption_requires_correct_key(self):
        self.source_row()
        meta = create_db_backup("lab", self.dir, self.key)
        blob = Path(meta["path"]).read_bytes()
        with self.assertRaises(Exception):
            decrypt(blob, os.urandom(32))

    def test_checksum_detects_corruption(self):
        self.source_row()
        meta = create_db_backup("lab", self.dir, self.key)
        data = bytearray(Path(meta["path"]).read_bytes())
        data[10] ^= 0xFF
        Path(meta["path"]).write_bytes(bytes(data))
        with self.assertRaisesRegex(ValueError, "checksum mismatch"):
            verify_backup(meta["path"], self.key)

    def test_restore_round_trip(self):
        row = self.source_row("p8-roundtrip")
        meta = create_db_backup("lab", self.dir, self.key)
        NfsenSources.objects.filter(id=row.id).delete()
        self.assertFalse(NfsenSources.objects.filter(name="p8-roundtrip").exists())
        count = restore_db_backup(meta["path"], self.key)
        self.assertGreater(count, 0)
        self.assertTrue(NfsenSources.objects.filter(name="p8-roundtrip").exists())

    def test_restore_sql_no_double_semicolon(self):
        """A line that already ends with ';' must not gain a second one."""
        from unittest.mock import MagicMock, patch

        from core.backup import restore_sql

        mock_conn = MagicMock()
        mock_cursor = mock_conn.cursor.return_value.__enter__.return_value
        with patch("core.backup.connection", mock_conn), patch(
            "core.backup.transaction"
        ):
            count = restore_sql("SELECT 1;\nSELECT 2;\n")
        executed = [c.args[0] for c in mock_cursor.execute.call_args_list]
        self.assertEqual(count, 2)
        self.assertEqual(
            executed,
            ["SET FOREIGN_KEY_CHECKS=0", "SELECT 1;", "SELECT 2;",
             "SET FOREIGN_KEY_CHECKS=1"],
        )
        self.assertNotIn(";;", " ".join(executed))

    def test_restore_sql_multiline_statements(self):
        """A statement split over several lines is executed as one statement."""
        from core.backup import restore_sql

        # All NOT NULL columns without a DB-level default must be listed:
        # Django applies model defaults in Python, not in the test-DB DDL.
        sql = (
            "INSERT INTO nfsen_sources\n"
            "  (name, uuid, collector_host, collector_port, flow_version,\n"
            "   v5_enabled, data_root, rotation_seconds, sampling_rate, is_active)\n"
            "  VALUES ('p8-multiline', UNHEX('00112233445566778899aabbccddeeff'),"
            " '127.0.0.1', 2055, 'v9', 0, '/tmp', 300, 1, 1);\n"
        )
        count = restore_sql(sql)
        self.assertEqual(count, 1)
        self.assertTrue(
            NfsenSources.objects.filter(name="p8-multiline").exists()
        )

    def test_restore_sql_skips_comments_and_blank_lines(self):
        from core.backup import restore_sql

        sql = (
            "-- AutoDS logical backup (no credentials)\n"
            "\n"
            "-- created: 2026-11-25T00:00:00+00:00\n"
            "DELETE FROM `nfsen_sources` WHERE name='p8-comment';\n"
        )
        count = restore_sql(sql)
        self.assertEqual(count, 1)

    def test_file_backup_restore_and_secret_exclusion(self):
        source = os.path.join(self.dir, "config")
        os.makedirs(source, exist_ok=True)
        Path(source, "app.conf").write_text("safe-config", encoding="utf-8")
        secret = os.path.join(self.dir, "secrets")
        os.makedirs(secret, exist_ok=True)
        Path(secret, "master.key").write_text("do-not-backup", encoding="utf-8")
        meta = create_file_backup(
            "lab", [source], self.dir, self.key,
            utc_now().replace(microsecond=0),
        )
        target = os.path.join(self.dir, "restored")
        restore_file_backup(meta["path"], self.key, target)
        self.assertEqual(
            Path(target, "config", "app.conf").read_text(encoding="utf-8"),
            "safe-config",
        )
        self.assertFalse(Path(target, "secrets", "master.key").exists())

    def test_retention_removes_old_archives(self):
        old = utc_now() - timedelta(days=40)
        meta = create_db_backup("lab", self.dir, self.key, old)
        removed = apply_retention(self.dir, keep_days=30)
        self.assertIn(os.path.basename(meta["path"]), removed)
        self.assertFalse(os.path.exists(meta["path"]))
        self.assertFalse(os.path.exists(meta["checksum_path"]))

    def test_scheduled_backup_logs_completion(self):
        result = scheduled_backup("lab", self.dir, self.key)
        self.assertTrue(result["name"].startswith("autods-lab-db-"))
        logs = SystemLogs.objects.filter(message="scheduled backup completed")
        self.assertGreaterEqual(logs.count(), 1)
        self.assertFalse(logs.first().context["real_remote_upload"])

    def test_scheduled_failure_creates_local_alert(self):
        with patch("core.backup.create_db_backup", side_effect=RuntimeError("mock failure")):
            with self.assertRaises(RuntimeError):
                scheduled_backup("lab", self.dir, self.key)
        alerts = Notifications.objects.filter(type="backup_failure")
        self.assertGreaterEqual(alerts.count(), 1)
        logs = SystemLogs.objects.filter(message__contains="backup failure recorded")
        self.assertGreaterEqual(logs.count(), 1)
        self.assertFalse(logs.first().context["real_delivery"])

    def test_rto_rpo_metadata_present(self):
        self.source_row()
        moment = utc_now().replace(microsecond=0) - timedelta(seconds=10)
        meta = create_db_backup("lab", self.dir, self.key, moment)
        self.assertGreaterEqual(meta["rto_seconds"], 0)
        self.assertGreaterEqual(meta["rpo_seconds"], 0)

    def test_no_secret_in_backup_logs(self):
        self.source_row()
        create_db_backup("lab", self.dir, self.key)
        logs = SystemLogs.objects.filter(component="backup")
        self.assertGreaterEqual(logs.count(), 1)
        self.assertNotIn("password", str(list(logs.values("message", "context"))).lower())

    def test_openapi_still_valid(self):
        import yaml
        from openapi_spec_validator import validate
        for name in ("openapi.yaml", "openapi-auth.yaml"):
            spec = yaml.safe_load((_REPO_ROOT / "docs" / name).read_text(encoding="utf-8"))
            validate(spec)
