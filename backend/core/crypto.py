"""Encryption helpers for AutoDS sensitive columns (AES-256-GCM envelope).

The master key is a 32-byte file whose path comes from AUTODS_ENCRYPTION_KEY_FILE.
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


def _load_key() -> bytes:
    global _KEY_CACHE
    if _KEY_CACHE is not None:
        return _KEY_CACHE
    path = getattr(settings, "AUTODS_ENCRYPTION_KEY_FILE", "")
    if not path or not os.path.exists(path):
        raise ImproperlyConfigured(
            "AUTODS_ENCRYPTION_KEY_FILE must point to a 32-byte key file"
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
