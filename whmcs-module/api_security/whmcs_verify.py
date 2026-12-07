"""WHMCS-side API surface for AutoDS: HMAC-SHA256 auth, IP whitelist, rate limiting,
idempotency and the input payload mapping to WHMCS provisioning actions.

Security contract (docs/05 §8 and D-29):
  * every request must carry X-AutoDS-Timestamp, X-AutoDS-Nonce, X-AutoDS-Signature
  * signature = HMAC-SHA256(api_secret, "METHOD|path|timestamp|nonce|sha256(body)")
  * timestamp drift is rejected beyond ±300 s (D-06)
  * nonces are remembered for 10 minutes; a repeated nonce is rejected (replay)
  * the WHMCS server's IP must be on the whitelist (small dynamic list, admin-managed)
  * idempotency keys are remembered for 24 h; a repeated key with the same body
    returns the ORIGINAL response without re-running the action
  * rate limit: 60 requests/minute per API key
"""
import hashlib
import hmac as hmac_mod
import ipaddress
import json
import time

from django.core.cache import cache
from django.http import JsonResponse
from django.utils import timezone

NONCE_TTL = 600          # 10 min (D-06)
TIMESTAMP_WINDOW = 300   # ±300 s (D-06)
IDEMPOTENCY_TTL = 86400  # 24 h
RATE_LIMIT_PER_MIN = 60


class AutoDSApiError(Exception):
    def __init__(self, status, detail):
        super().__init__(detail)
        self.status = status
        self.detail = detail


def _secret_for_key(api_key: str) -> str | None:
    """Look up the HMAC secret for an API key. Secrets are stored encrypted
    outside the code (settings/table api_keys), never in logs or URLs."""
    from core.models_generated import ApiKeys
    from core.crypto import decrypt

    row = ApiKeys.objects.filter(key_id=api_key, is_active=True,
                                 revoked_at__isnull=True).first()
    if row is None:
        return None
    try:
        return decrypt(bytes(row.secret_enc)).decode("utf-8")
    except Exception:
        return None


def _ip_matches_allowlist(remote_ip: str, allowlist) -> bool:
    """True when remote_ip equals an allowlist entry or falls inside a CIDR
    entry (e.g. "203.0.113.0/24"). Malformed entries never match (fail closed)
    and an unparseable remote IP never matches."""
    try:
        addr = ipaddress.ip_address(remote_ip)
    except ValueError:
        return False
    for entry in allowlist:
        if not isinstance(entry, str) or not entry:
            continue
        try:
            if "/" in entry:
                if addr in ipaddress.ip_network(entry, strict=False):
                    return True
            elif addr == ipaddress.ip_address(entry):
                return True
        except ValueError:
            continue
    return False


def _ip_allowed_for_key(api_key: str, remote_ip: str) -> bool:
    from core.models_generated import ApiKeys

    row = ApiKeys.objects.filter(key_id=api_key, is_active=True).first()
    if row is None:
        return False
    allowlist = row.ip_allowlist or []
    if isinstance(allowlist, str):
        try:
            allowlist = json.loads(allowlist)
        except Exception:
            allowlist = []
    if not allowlist:
        return True  # empty allowlist = no IP restriction (documented default)
    return _ip_matches_allowlist(remote_ip, allowlist)


def _allowed_ip(api_key: str, remote_ip: str) -> bool:
    """Enforcement entry point used by verify_request.

    The allowlist is per API key (ApiKeys.ip_allowlist): when it has entries,
    only listed IPs/CIDRs are accepted; an empty allowlist means no IP
    restriction (documented default). Unknown/inactive keys are rejected.
    """
    return _ip_allowed_for_key(api_key, remote_ip)


def _rate_limited(api_key: str) -> bool:
    key = f"autods:rl:{api_key}:{int(time.time() // 60)}"
    current = cache.get(key, 0)
    if current >= RATE_LIMIT_PER_MIN:
        return True
    cache.set(key, current + 1, timeout=60)
    return False


def verify_request(request, method: str, path: str, body_bytes: bytes) -> dict:
    """Verify and return (api_key, payload).

    Raises AutoDSApiError(4xx/5xx, detail) on any failure.
    """
    api_key = request.headers.get("X-API-Key") or ""
    timestamp = request.headers.get("X-AutoDS-Timestamp") or ""
    nonce = request.headers.get("X-AutoDS-Nonce") or ""
    signature = request.headers.get("X-AutoDS-Signature") or ""
    idempotency = request.headers.get("Idempotency-Key") or ""

    if not (api_key and timestamp and nonce and signature):
        raise AutoDSApiError(401, "missing authentication headers")

    try:
        ts = int(timestamp)
    except ValueError:
        raise AutoDSApiError(401, "invalid timestamp")

    now = int(time.time())
    if abs(now - ts) > TIMESTAMP_WINDOW:
        raise AutoDSApiError(401, "timestamp drift")

    if len(nonce) < 16:
        raise AutoDSApiError(401, "invalid nonce")

    nonce_key = f"autods:nonce:{nonce}"
    if not cache.add(nonce_key, 1, timeout=NONCE_TTL):
        raise AutoDSApiError(401, "replayed nonce")

    remote = request.META.get("REMOTE_ADDR", "")
    if not _allowed_ip(api_key, remote):
        raise AutoDSApiError(403, "IP not allowed")

    if _rate_limited(api_key):
        raise AutoDSApiError(429, "rate limit exceeded")

    secret = _secret_for_key(api_key)
    if not secret:
        raise AutoDSApiError(401, "unknown api key")

    body_hash = hashlib.sha256(body_bytes).hexdigest()
    message = "|".join([method.upper(), path, timestamp, nonce, body_hash])
    expected = hmac_mod.new(secret.encode("utf-8"), message.encode("utf-8"), hashlib.sha256).hexdigest()
    if not hmac_mod.compare_digest(expected, signature):
        raise AutoDSApiError(401, "signature mismatch")

    payload = {}
    if body_bytes:
        try:
            payload = json.loads(body_bytes)
        except Exception:
            raise AutoDSApiError(400, "invalid JSON body")

    # idempotency: repeated key with the same body returns the recorded response
    if idempotency:
        idem_key = f"autods:idem:{idempotency}"
        stored = cache.get(idem_key)
        if stored is not None:
            stored_body_hash, stored_response = stored
            if hmac_mod.compare_digest(stored_body_hash, body_hash):
                raise AutoDSApiError(200, json.dumps(stored_response))  # replay with original response
            raise AutoDSApiError(409, "idempotency key reused with different body")
    return {"api_key": api_key, "payload": payload, "idempotency": idempotency}


def store_idempotent_response(idempotency_key: str, body_bytes: bytes, response_payload: dict):
    if idempotency_key:
        cache.set(
            f"autods:idem:{idempotency_key}",
            (hashlib.sha256(body_bytes).hexdigest(), response_payload),
            timeout=IDEMPOTENCY_TTL,
        )


def api_error_response(e: AutoDSApiError):
    # 200 with replayed body is a normal idempotent-replay, not an error
    if e.status == 200:
        try:
            return JsonResponse(json.loads(e.detail), status=200)
        except Exception:
            pass
    return JsonResponse({"detail": e.detail}, status=e.status)


# ---------------------------------------------------------------------------
# WHMCS SSO tokens (iframe / single-sign-on, 2026-11-29 round)
# ---------------------------------------------------------------------------
#
# The WHMCS module (rzatkv/AutoDS-WHMCS) mints a signed token for the browser:
#   token = base64url(JSON {cid, sid, exp}) + "." + hex HMAC-SHA256(secret,
#   payload_b64)
# where cid is the WHMCS client id (0 = admin SSO, the module's design
# decision), sid the WHMCS service id, exp a unix timestamp (now+300), and
# secret the module's API secret (the same secret as the HMAC API auth).
# The token carries no key id, so verification tries every active API key
# (few keys in practice). The token is never logged.
#
# POST /whmcs/sso exchanges it for a session:
#   * admin (cid 0): a real AdminSessions row (15 minutes) for the admin
#     the API key belongs to (its creator, else the first super_admin,
#     else the first active admin).
#   * client (cid > 0): a scoped bearer "sso.<payload_b64>.<sig>" whose
#     payload is {sid: public_id, exp: now+900, kid: key_id}. It is
#     accepted ONLY by the customer-safe usage endpoints below, and only
#     for the service it names. It is not an admin session.

SSO_TOKEN_WINDOW = 300       # module tokens are valid for 5 minutes
SSO_BEARER_TTL = 900         # scoped client sessions last 15 minutes
SSO_ADMIN_SESSION_MINUTES = 15


def _b64url_decode(payload_b64: str):
    import base64

    padded = payload_b64 + "=" * (-len(payload_b64) % 4)
    return base64.urlsafe_b64decode(padded.encode("ascii"))


def _b64url_encode(raw: bytes) -> str:
    import base64

    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _hmac_hex(secret: str, payload_b64: str) -> str:
    return hmac_mod.new(
        secret.encode("utf-8"), payload_b64.encode("ascii"), hashlib.sha256
    ).hexdigest()


def verify_sso_token(token):
    """Verify a WHMCS-minted SSO token. Returns (api_key_row, payload)
    with payload {cid, sid, exp}. Raises AutoDSApiError(401) on any
    failure; the failure reason never reveals which check failed."""
    if not token or not isinstance(token, str) or "." not in token:
        raise AutoDSApiError(401, "invalid sso token")
    try:
        payload_b64, sig = token.rsplit(".", 1)
        payload = json.loads(_b64url_decode(payload_b64))
    except Exception:
        raise AutoDSApiError(401, "invalid sso token")
    if not isinstance(payload, dict):
        raise AutoDSApiError(401, "invalid sso token")
    exp = payload.get("exp")
    cid = payload.get("cid")
    sid = payload.get("sid")
    if not isinstance(exp, int) or exp <= int(time.time()):
        raise AutoDSApiError(401, "invalid sso token")
    if not isinstance(cid, int) or not isinstance(sid, int) or cid < 0 or sid < 1:
        raise AutoDSApiError(401, "invalid sso token")
    from core.crypto import decrypt
    from core.models_generated import ApiKeys

    for row in ApiKeys.objects.filter(is_active=True, revoked_at__isnull=True):
        try:
            secret = decrypt(bytes(row.secret_enc)).decode("utf-8")
        except Exception:
            continue
        if hmac_mod.compare_digest(_hmac_hex(secret, payload_b64), sig.lower()):
            return row, {"cid": cid, "sid": sid, "exp": exp}
    raise AutoDSApiError(401, "invalid sso token")


def mint_sso_bearer(key_row, secret: str, public_id: str) -> str:
    """Mint the scoped client bearer returned by POST /whmcs/sso."""
    payload = {
        "sid": public_id,
        "exp": int(time.time()) + SSO_BEARER_TTL,
        "kid": key_row.key_id,
    }
    payload_b64 = _b64url_encode(
        json.dumps(payload, separators=(",", ":")).encode("utf-8")
    )
    return "sso.%s.%s" % (payload_b64, _hmac_hex(secret, payload_b64))


def verify_sso_bearer(token, public_id: str):
    """Verify a scoped client bearer for one service. Returns the payload
    dict, or None when the token is absent, invalid, expired, or bound to
    a different service."""
    if not token or not isinstance(token, str) or not token.startswith("sso."):
        return None
    try:
        _, payload_b64, sig = token.split(".", 2)
        payload = json.loads(_b64url_decode(payload_b64))
    except Exception:
        return None
    if not isinstance(payload, dict):
        return None
    if payload.get("sid") != public_id:
        return None
    exp = payload.get("exp")
    if not isinstance(exp, int) or exp <= int(time.time()):
        return None
    secret = _secret_for_key(payload.get("kid") or "")
    if secret is None:
        return None
    if not hmac_mod.compare_digest(_hmac_hex(secret, payload_b64), sig.lower()):
        return None
    return payload
