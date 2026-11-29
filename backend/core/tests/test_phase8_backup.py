"""Phase 8 tests — backup creation, AES-256, gzip, checksum, restore, schedule."""
import os
import re
import sys
import tempfile
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, "/app/backend")
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "autods_project.settings")

_creds = {}
with open("/app/database/.secrets/autods_dev.env") as fh:
    for _line in fh:
        _line = _line.strip()
        if _line and not _line.startswith("#") and "=" in _line:
            _k, _v = _line.split("=", 1)
            _creds[_k] = _v

import pymysql
pymysql.install_as_MySQLdb()

from django.conf import settings as dj_settings

DB = dict(dj_settings.DATABASES["default"])
DB["OPTIONS"] = {"unix_socket": "/var/lib/mysql/mysql.sock", "charset": "utf8mb4"}
DB["HOST"] = ""
DB["PASSWORD"] = _creds["AUTODS_DEV_DB_PASSWORD"]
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

    def test_scheduled_failure_creates_mock_alert(self):
        with patch("core.backup.create_db_backup", side_effect=RuntimeError("mock failure")):
            with self.assertRaises(RuntimeError):
                scheduled_backup("lab", self.dir, self.key)
        alerts = Notifications.objects.filter(type="backup_failure")
        self.assertGreaterEqual(alerts.count(), 1)
        logs = SystemLogs.objects.filter(message__contains="MOCK backup alert")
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
            spec = yaml.safe_load(Path("/app/docs", name).read_text(encoding="utf-8"))
            validate(spec)
