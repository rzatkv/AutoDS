"""HMAC-SHA256 blind index helpers for exact search over sensitive columns.

The HMAC key is derived from the master encryption key — from the
AUTODS_ENCRYPTION_KEY env var (base64/hex of 32 bytes) or, failing that, the
key file (HKDF-Expand with the info string "autods-blind-index"), so the
index key never equals the encryption key itself. Normalisation makes
lookups deterministic.
"""
import base64
import hashlib
import hmac
import os

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from django.conf import settings
from django.core.exceptions import ImproperlyConfigured

_KEY_CACHE = None

PERSIAN_DIGITS = str.maketrans("۰۱۲۳۴۵۶۷۸۹", "0123456789")
ARABIC_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789")


def normalize_mobile(raw: str) -> str:
    """Normalize Iranian mobile numbers to E.164 (+989XXXXXXXXX)."""
    if not raw:
        return ""
    s = raw.strip().translate(PERSIAN_DIGITS).translate(ARABIC_DIGITS)
    digits = "".join(c for c in s if c.isdigit())
    if digits.startswith("0098"):
        digits = digits[4:]
    elif digits.startswith("098"):
        digits = digits[3:]
    elif digits.startswith("98") and len(digits) == 12:
        digits = digits[2:]
    elif digits.startswith("0"):
        digits = digits[1:]
    return "+98" + digits


def normalize_national_id(raw: str) -> str:
    """Normalize Iranian national id: digits only, zero-padded to 10."""
    if not raw:
        return ""
    s = raw.strip().translate(PERSIAN_DIGITS).translate(ARABIC_DIGITS)
    digits = "".join(c for c in s if c.isdigit())
    return digits.zfill(10)[-10:]


def _load_master_key() -> bytes:
    """Master key from AUTODS_ENCRYPTION_KEY (env, wins) or the key file.

    Precedence: Django setting first (override_settings can change it in
    tests), then the live process env var (manage.py loads settings before
    test modules import), then the key file.
    """
    raw = (getattr(settings, "AUTODS_ENCRYPTION_KEY", "") or "").strip()
    if not raw:
        raw = (os.environ.get("AUTODS_ENCRYPTION_KEY", "") or "").strip()
    if raw:
        try:
            master = base64.b64decode(raw, validate=True)
        except Exception:
            master = None
        if master is None or len(master) != 32:
            try:
                master = bytes.fromhex(raw)
            except Exception:
                master = None
        if master is None or len(master) != 32:
            raise ImproperlyConfigured(
                "AUTODS_ENCRYPTION_KEY must be base64 or hex of exactly 32 bytes"
            )
        return master
    path = (
        getattr(settings, "AUTODS_ENCRYPTION_KEY_FILE", "")
        or os.environ.get("AUTODS_ENCRYPTION_KEY_FILE", "")
    )
    if not path or not os.path.exists(path):
        raise ImproperlyConfigured(
            "Set AUTODS_ENCRYPTION_KEY (base64/hex of 32 bytes) or point "
            "AUTODS_ENCRYPTION_KEY_FILE at a 32-byte key file"
        )
    with open(path, "rb") as f:
        master = f.read()
    if len(master) != 32:
        raise ImproperlyConfigured("encryption key file must contain exactly 32 bytes")
    return master


def _index_key() -> bytes:
    global _KEY_CACHE
    if _KEY_CACHE is not None:
        return _KEY_CACHE
    _KEY_CACHE = HKDF(
        algorithm=hashes.SHA256(), length=32, salt=None, info=b"autods-blind-index"
    ).derive(_load_master_key())
    return _KEY_CACHE


def blind_index(normalized: str) -> str:
    """64-char lowercase hex HMAC-SHA256 of the already-normalised value."""
    return hmac.new(_index_key(), normalized.encode("utf-8"), hashlib.sha256).hexdigest()
