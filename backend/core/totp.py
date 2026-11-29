"""TOTP 2FA: secret encryption, provisioning URI, code verify, recovery codes.

Secrets: the TOTP secret is encrypted with core.crypto (AES-256-GCM envelope from
the master key file) and stored in admins.totp_secret_enc. Recovery codes are
stored ONLY as SHA-256 hashes joined by '|' in the same VARBINARY column? No:
the DDL gives admins one totp_secret_enc blob; recovery hashes live in
notifications? No — the DDL has no separate table, so recovery hashes are stored
in totp_secret_enc after the encrypted secret, separated by a 1-byte marker:

    enc_secret || b"\\x00" || hash1 || b"|" || hash2 ... (hexdigests)

Codes are never logged anywhere.
"""
import base64
import hashlib
import hmac
import secrets
import struct
import time

from core.crypto import encrypt, decrypt

RECOVERY_COUNT = 8
MARKER = b"\x00"


def generate_secret() -> bytes:
    """20 random bytes -> base32 secret (RFC 4226/6238)."""
    return base64.b32encode(secrets.token_bytes(20)).rstrip(b"=")


def totp_now(secret_b32: bytes, period: int = 30, digits: int = 6) -> str:
    key = base64.b32decode(secret_b32 + b"=" * (-len(secret_b32) % 8))
    counter = int(time.time()) // period
    msg = struct.pack(">Q", counter)
    digest = hmac.new(key, msg, hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code = (struct.unpack(">I", digest[offset:offset + 4])[0] & 0x7FFFFFFF) % (10 ** digits)
    return str(code).zfill(digits)


def verify_code(secret_b32: bytes, code: str, window: int = 1, period: int = 30) -> bool:
    """Constant-time verify with +/- window steps for clock drift."""
    if not code or not code.strip().isdigit() or len(code.strip()) != 6:
        return False
    code = code.strip()
    key = base64.b32decode(secret_b32 + b"=" * (-len(secret_b32) % 8))
    now = int(time.time())
    for drift in range(-window, window + 1):
        counter = (now // period) + drift
        msg = struct.pack(">Q", counter)
        digest = hmac.new(key, msg, hashlib.sha1).digest()
        offset = digest[-1] & 0x0F
        expected = (struct.unpack(">I", digest[offset:offset + 4])[0] & 0x7FFFFFFF) % (10 ** 6)
        if hmac.compare_digest(str(expected).zfill(6), code):
            return True
    return False


def provisioning_uri(email: str, b32: bytes, issuer: str = "AutoDS") -> str:
    """otpauth URI; secret_b32 is base32 bytes from generate_secret."""
    from urllib.parse import quote

    sec_txt = b32.decode("ascii")
    return (
        f"otpauth://totp/{quote(issuer)}:{quote(email)}"
        f"?secret={sec_txt}&issuer={quote(issuer)}&algorithm=SHA1&digits=6&period=30"
    )


# ---------- storage helpers (envelope in admins.totp_secret_enc) ----------

def store_secret(secret_b32: bytes) -> bytes:
    return encrypt(secret_b32)


def load_secret(blob: bytes) -> bytes:
    return decrypt(blob)


def generate_recovery_hashes() -> tuple[list[str], bytes]:
    """Return (plain_codes_for_one_time_display, stored_hash_blob)."""
    codes = ["".join(secrets.choice("0123456789") for _ in range(10)) for _ in range(RECOVERY_COUNT)]
    hashes = [hashlib.sha256(c.encode()).hexdigest() for c in codes]
    return codes, (b"|".join(h.encode() for h in hashes))


def recovery_blob_with(secret_enc: bytes, recovery_hashes_blob: bytes) -> bytes:
    """Combine encrypted TOTP secret and recovery hashes into one blob.

    Layout: len(enc).to_bytes(4,'big') || enc || recovery_hashes_blob.
    A length prefix avoids any ambiguity from marker bytes appearing inside the
    random ciphertext.
    """
    return len(secret_enc).to_bytes(4, "big") + secret_enc + recovery_hashes_blob


def split_blob(blob: bytes) -> tuple[bytes, list[str]]:
    """Return (enc_secret_part, recovery_hash_list) using the 4-byte length prefix.
    Legacy blobs without the prefix are treated as secret-only."""
    if len(blob) < 4:
        return blob, []
    n = int.from_bytes(blob[:4], "big")
    if n == 0 or n > len(blob) - 4 or n > 512:
        # not our prefix format — treat whole blob as the encrypted secret
        return blob, []
    enc = blob[4:4 + n]
    hashes_blob = blob[4 + n:]
    return enc, [h.decode() for h in hashes_blob.split(b"|") if h]


def use_recovery_code(plain_code: str, hashes_list: list[str]) -> tuple[bool, list[str]]:
    """Check and consume one recovery code. Returns (ok, remaining_hashes)."""
    h = hashlib.sha256(plain_code.strip().encode()).hexdigest()
    if h in hashes_list:
        remaining = [x for x in hashes_list if x != h]
        return True, remaining
    return False, hashes_list


def secret_str_for_response(secret_b32) -> str:
    """Base32 string for QR/manual entry (no padding). Input: raw bytes."""
    import base64 as _b64
    if isinstance(secret_b32, str):
        return secret_b32.rstrip("=")
    if isinstance(secret_b32, bytes):
        # already base32? (b32 alphabet check) — our generate_secret returns base32.
        try:
            raw = _b64.b32decode(secret_b32 + b"=" * (-len(secret_b32) % 8))
        except Exception:
            raw = secret_b32
        return _b64.b32encode(raw).decode("ascii").rstrip("=")
    return str(secret_b32)
