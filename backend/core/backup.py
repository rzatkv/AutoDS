"""Phase 8 backup/recovery core (lab-safe).

Creates encrypted (AES-256-GCM), gzip-compressed logical SQL and file archives
with SHA-256 checksums, and restores them into the isolated autods_test DB.
The production shell scripts under deploy/backup use mysqldump; this module is
the executable lab implementation used by tests because the slim image has no
mysqldump binary.
"""
import gzip
import hashlib
import io
import os
import re
import tarfile
from datetime import datetime, timedelta, timezone

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from django.db import connection, transaction

from core.models_generated import Notifications
from core.phase3_services import log_system

GENERATED_COLUMNS = {"bytes_total"}
ARCHIVE_RE = re.compile(
    r"^autods-(?P<env>[a-z0-9_-]+)-(?P<kind>[a-z]+)-(?P<ts>\d{8}T\d{6}Z)"
)


def utc_now():
    return datetime.now(timezone.utc)


def stamp(moment=None):
    return (moment or utc_now()).strftime("%Y%m%dT%H%M%SZ")


def load_key(path):
    with open(path, "rb") as handle:
        key = handle.read()
    if len(key) != 32:
        raise ValueError("backup key must be exactly 32 bytes")
    return key


def encrypt(data, key):
    if len(key) != 32:
        raise ValueError("AES-256 key must be exactly 32 bytes")
    nonce = os.urandom(12)
    return nonce + AESGCM(key).encrypt(nonce, data, None)


def decrypt(blob, key):
    if len(blob) < 29:
        raise ValueError("encrypted backup is truncated")
    return AESGCM(key).decrypt(blob[:12], blob[12:], None)


def _quote(value):
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "1" if value else "0"
    if isinstance(value, (int, float)):
        return str(value)
    if isinstance(value, (bytes, bytearray, memoryview)):
        return "X'" + bytes(value).hex() + "'"
    text = str(value)
    return "'" + text.replace("\\", "\\\\").replace("'", "\\'").replace("\n", "\\n") + "'"


def dump_sql():
    """Return a deterministic logical SQL dump of all AutoDS tables."""
    tables = sorted(
        name for name in connection.introspection.table_names()
        if not name.startswith("django_")
    )
    payload = [
        "-- AutoDS logical backup (no credentials)",
        "-- created: " + utc_now().isoformat(),
        "SET FOREIGN_KEY_CHECKS=0;",
    ]
    for table in tables:
        payload.append("DELETE FROM `%s`;" % table)
    row_count = 0
    with connection.cursor() as cursor:
        for table in tables:
            cursor.execute("SELECT * FROM `%s`" % table)
            columns = [col[0] for col in cursor.description
                       if col[0] not in GENERATED_COLUMNS]
            if not columns:
                continue
            rows = cursor.fetchall()
            row_count += len(rows)
            col_sql = ", ".join("`%s`" % col for col in columns)
            for start in range(0, len(rows), 100):
                batch = rows[start:start + 100]
                values = ", ".join(
                    "(" + ", ".join(_quote(row[columns.index(col)])
                                    for col in columns) + ")" for row in batch
                )
                payload.append(
                    "INSERT INTO `%s` (%s) VALUES %s;" % (table, col_sql, values)
                )
    payload.append("SET FOREIGN_KEY_CHECKS=1;")
    return "\n".join(payload) + "\n", {"tables": len(tables), "rows": row_count}


def restore_sql(sql_text):
    """Split sql_text into statements and execute them.

    A statement may span several lines: lines are accumulated until a line
    whose stripped form ends with ';', and the accumulated lines are joined
    into one statement. The terminator is kept exactly once — a line that
    already ends with ';' gets no second one (the old code appended ';'
    unconditionally, producing ';;'). Blank lines and '--' comment lines are
    ignored. A trailing unterminated fragment is executed as-is.
    """
    statements = []
    buf = []
    for raw_line in sql_text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("--"):
            continue
        buf.append(line)
        if line.endswith(";"):
            statements.append(" ".join(buf))
            buf = []
    if buf:
        statements.append(" ".join(buf))
    with transaction.atomic():
        with connection.cursor() as cursor:
            cursor.execute("SET FOREIGN_KEY_CHECKS=0")
            for statement in statements:
                cursor.execute(statement)
            cursor.execute("SET FOREIGN_KEY_CHECKS=1")
    return len(statements)


def _write_archive(name, payload, output_dir, key, suffix):
    os.makedirs(output_dir, exist_ok=True)
    encrypted = encrypt(gzip.compress(payload), key)
    path = os.path.join(output_dir, name + suffix)
    checksum_path = path + ".sha256"
    with open(path, "wb") as handle:
        handle.write(encrypted)
    digest = hashlib.sha256(encrypted).hexdigest()
    with open(checksum_path, "w", encoding="ascii") as handle:
        handle.write(digest + "  " + os.path.basename(path) + "\n")
    return path, checksum_path, digest


def create_db_backup(env, output_dir, key, moment=None):
    started = utc_now()
    sql, stats = dump_sql()
    name = "autods-%s-db-%s" % (env, stamp(moment))
    path, checksum_path, digest = _write_archive(
        name, sql.encode("utf-8"), output_dir, key, ".sql.gz.enc"
    )
    finished = utc_now()
    meta = {
        "env": env, "kind": "db", "name": name,
        "path": path, "checksum_path": checksum_path, "sha256": digest,
        "bytes": os.path.getsize(path), "created_at": started.isoformat(),
        "rto_seconds": round((finished - started).total_seconds(), 3),
        "rpo_seconds": round((started - moment).total_seconds(), 3) if moment else 0,
        **stats,
    }
    log_system("info", "backup", "database backup created", {
        "env": env, "name": name, "sha256": digest,
        "bytes": meta["bytes"], "real_remote_upload": False,
    })
    return meta


def create_file_backup(env, paths, output_dir, key, moment=None):
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w:gz") as archive:
        for source in paths:
            if not os.path.exists(source):
                continue
            archive.add(source, arcname=os.path.basename(source.rstrip("/")))
    name = "autods-%s-files-%s" % (env, stamp(moment))
    path, checksum_path, digest = _write_archive(
        name, buffer.getvalue(), output_dir, key, ".tar.gz.enc"
    )
    log_system("info", "backup", "file backup created", {
        "env": env, "name": name, "sha256": digest,
        "bytes": os.path.getsize(path), "real_remote_upload": False,
    })
    return {
        "env": env, "kind": "files", "name": name, "path": path,
        "checksum_path": checksum_path, "sha256": digest,
        "bytes": os.path.getsize(path), "created_at": (moment or utc_now()).isoformat(),
    }


def verify_backup(path, key):
    with open(path, "rb") as handle:
        encrypted = handle.read()
    with open(path + ".sha256", "r", encoding="ascii") as handle:
        expected = handle.read().split()[0]
    actual = hashlib.sha256(encrypted).hexdigest()
    if actual != expected:
        raise ValueError("checksum mismatch")
    return gzip.decompress(decrypt(encrypted, key))


def restore_db_backup(path, key):
    sql_text = verify_backup(path, key).decode("utf-8")
    count = restore_sql(sql_text)
    log_system("info", "backup", "database restore completed", {
        "name": os.path.basename(path), "statements": count,
    })
    return count


def restore_file_backup(path, key, target_dir):
    raw = verify_backup(path, key)
    os.makedirs(target_dir, exist_ok=True)
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as archive:
        for member in archive.getmembers():
            destination = os.path.realpath(os.path.join(target_dir, member.name))
            if not destination.startswith(os.path.realpath(target_dir) + os.sep):
                raise ValueError("unsafe path in archive")
            archive.extract(member, target_dir)
    return target_dir


def apply_retention(output_dir, keep_days, moment=None):
    """Delete archives older than keep_days; keep checksum siblings in sync."""
    now = moment or utc_now()
    removed = []
    for filename in os.listdir(output_dir):
        if filename.endswith(".sha256"):
            continue
        match = ARCHIVE_RE.match(filename)
        if not match:
            continue
        created = datetime.strptime(match.group("ts"), "%Y%m%dT%H%M%SZ").replace(
            tzinfo=timezone.utc
        )
        if now - created > timedelta(days=keep_days):
            path = os.path.join(output_dir, filename)
            os.remove(path)
            if os.path.exists(path + ".sha256"):
                os.remove(path + ".sha256")
            removed.append(filename)
    return removed


def scheduled_backup(env, output_dir, key, files=None, moment=None):
    """One scheduled run: DB + optional files, logging and failure alert."""
    try:
        result = create_db_backup(env, output_dir, key, moment)
        if files:
            result["files"] = create_file_backup(env, files, output_dir, key, moment)
        log_system("info", "backup", "scheduled backup completed", {
            "env": env, "name": result["name"], "real_remote_upload": False,
        })
        return result
    except Exception as exc:
        record_backup_failure_alert("AutoDS scheduled backup failed", {
            "env": env, "error": str(exc)[:200],
        })
        raise


def record_backup_failure_alert(title, context):
    """In-app notification only — no email/SMS/HTTP is performed."""
    Notifications.objects.create(
        type="backup_failure", severity="critical",
        title_en=title[:200], title_fa=title[:200],
        object_type="backup", object_id=stamp(), status="new",
    )
    log_system("error", "backup", "backup failure recorded (no channel contacted)",
               {"channel": "none", "real_delivery": False, **context})
