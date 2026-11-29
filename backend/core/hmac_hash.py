"""HMAC-SHA256 blind index helpers for exact search over sensitive columns.

The HMAC key is derived from the master encryption key file
(HKDF-Expand with the info string "autods-blind-index"), so the index key never
equals the encryption key itself. Normalisation makes lookups deterministic.
"""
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


def _index_key() -> bytes:
    global _KEY_CACHE
    if _KEY_CACHE is not None:
        return _KEY_CACHE
    path = getattr(settings, "AUTODS_ENCRYPTION_KEY_FILE", "")
    if not path or not os.path.exists(path):
        raise ImproperlyConfigured(
            "AUTODS_ENCRYPTION_KEY_FILE must point to a 32-byte key file"
        )
    with open(path, "rb") as f:
        master = f.read()
    if len(master) != 32:
        raise ImproperlyConfigured("encryption key file must contain exactly 32 bytes")
    _KEY_CACHE = HKDF(
        algorithm=hashes.SHA256(), length=32, salt=None, info=b"autods-blind-index"
    ).derive(master)
    return _KEY_CACHE


def blind_index(normalized: str) -> str:
    """64-char lowercase hex HMAC-SHA256 of the already-normalised value."""
    return hmac.new(_index_key(), normalized.encode("utf-8"), hashlib.sha256).hexdigest()
