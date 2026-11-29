"""Encryption helpers for AutoDS sensitive columns (AES-256-GCM envelope).

The 32-byte master key comes from the AUTODS_ENCRYPTION_KEY environment
variable (base64 or hex of 32 bytes) or, failing that, from the 32-byte file
whose path comes from AUTODS_ENCRYPTION_KEY_FILE. The env value wins.
Never hardcode or log the key. Encrypted blobs are stored as
`salt(16) | nonce(12) | ciphertext+tag`.
"""
import base64
import os

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from django.conf import settings
from django.core.exceptions import ImproperlyConfigured

from core.hmac_hash import blind_index, normalize_mobile

__all__ = [
    "encrypt", "decrypt", "blind_index", "normalize_mobile",
]

_KEY_CACHE = None


def _decode_env_key(raw: str) -> bytes | None:
    """Decode an AUTODS_ENCRYPTION_KEY value (base64 or hex of 32 bytes)."""
    raw = raw.strip()
    if not raw:
        return None
    try:
        key = base64.b64decode(raw, validate=True)
    except Exception:
        key = None
    if key is None or len(key) != 32:
        try:
            key = bytes.fromhex(raw)
        except Exception:
            key = None
    if key is None or len(key) != 32:
        raise ImproperlyConfigured(
            "AUTODS_ENCRYPTION_KEY must be base64 or hex of exactly 32 bytes"
        )
    return key


def _load_key() -> bytes:
    global _KEY_CACHE
    if _KEY_CACHE is not None:
        return _KEY_CACHE
    # Precedence: Django setting first (override_settings can change it in
    # tests), then the live process env var (manage.py loads settings before
    # test modules import, so a key set afterwards would otherwise be
    # missed), then the key file.
    env_key = _decode_env_key(
        getattr(settings, "AUTODS_ENCRYPTION_KEY", "") or ""
    ) or _decode_env_key(os.environ.get("AUTODS_ENCRYPTION_KEY", ""))
    if env_key is not None:
        _KEY_CACHE = env_key
        return env_key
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
        key = f.read()
    if len(key) != 32:
        raise ImproperlyConfigured("encryption key file must contain exactly 32 bytes")
    _KEY_CACHE = key
    return key


def encrypt(plaintext: bytes) -> bytes:
    key = _load_key()
    salt = os.urandom(16)
    nonce = os.urandom(12)
    ct = AESGCM(key).encrypt(nonce, plaintext, salt)
    return salt + nonce + ct


def decrypt(blob: bytes) -> bytes:
    key = _load_key()
    salt, nonce, ct = blob[:16], blob[16:28], blob[28:]
    return AESGCM(key).decrypt(nonce, ct, salt)
