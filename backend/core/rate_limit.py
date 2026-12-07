"""Global DRF rate limiting: per-IP and per-user.

Anonymous requests: 60 requests/minute (AUTODS_API_RATE_LIMIT_PER_MIN).
Authenticated admins: 300 requests/minute
(AUTODS_API_RATE_LIMIT_PER_MIN_AUTH) — the app polls every 30s from
every mounted live hook (dashboard ~17, admins page 7), so one account
with two dashboard tabs legitimately issues ~68/min, above the old
single 60/min limit; that produced live 429s on the admins page and
elsewhere (user, 2026-12-07). The anonymous limit still bounds the
unauthenticated surface (login/captcha).

In-memory sliding window (lab-safe, no new table). HMAC/WHMCS endpoints keep
their own limiter and are explicitly exempt. Rejected requests are logged
without storing raw IPs or credentials.
"""
import hashlib
import threading
import time
from collections import deque

from django.conf import settings
from rest_framework.throttling import BaseThrottle

from core.phase3_services import log_system

_WINDOW_SECONDS = 60
_store = {}
_lock = threading.Lock()


def _now():
    return time.monotonic()


def reset_rate_limits():
    """Clear all windows — used by dedicated tests only."""
    with _lock:
        _store.clear()


def hit(key, limit, window=_WINDOW_SECONDS):
    """Return (allowed, wait_seconds). Rejected requests do not consume a slot."""
    now = _now()
    with _lock:
        bucket = _store.setdefault(key, deque())
        while bucket and now - bucket[0] >= window:
            bucket.popleft()
        if len(bucket) >= limit:
            return False, max(0.01, window - (now - bucket[0]))
        bucket.append(now)
        return True, 0.0


def _hash(value):
    return hashlib.sha256(str(value).encode("utf-8")).hexdigest()[:16]


class _BaseRateThrottle(BaseThrottle):
    scope = "base"

    def _enabled(self, request):
        if not getattr(settings, "AUTODS_RATE_LIMIT_ENABLED", True):
            return False
        # WHMCS HMAC endpoints have their own limiter (docs/04 §5).
        if request.path.startswith("/api/v1/whmcs/"):
            return False
        return True

    def _limit(self, request):
        # Authenticated admins get the higher limit: their own polling
        # (see the module docstring) legitimately exceeds the anonymous
        # 60/min. Anonymous requests keep 60/min. request.user is
        # already resolved here — DRF authenticates before throttling —
        # and is None for anonymous callers (UNAUTHENTICATED_USER=None).
        admin = getattr(request, "user", None)
        if admin is not None and getattr(admin, "id", None):
            return int(getattr(settings, "AUTODS_API_RATE_LIMIT_PER_MIN_AUTH", 300))
        return int(getattr(settings, "AUTODS_API_RATE_LIMIT_PER_MIN", 60))

    def _identity(self, request):
        raise NotImplementedError

    def allow_request(self, request, view):
        self.wait_seconds = 0.0
        if not self._enabled(request):
            return True
        identity = self._identity(request)
        if identity is None:
            return True
        limit = self._limit(request)
        allowed, wait = hit("%s:%s" % (self.scope, identity), limit)
        self.wait_seconds = wait
        if not allowed:
            log_system("warn", "api", "rate limit exceeded", {
                "scope": self.scope,
                "identity_hash": _hash(identity),
                "path": request.path[:120],
                "limit": limit,
                "window_seconds": _WINDOW_SECONDS,
            })
        return allowed

    def wait(self):
        return self.wait_seconds


class IpRateThrottle(_BaseRateThrottle):
    scope = "ip"

    def _identity(self, request):
        # X-Forwarded-For is not trusted by default (Phase 7, D-94).
        ip = request.META.get("REMOTE_ADDR") or ""
        return "anon" if not ip else _hash(ip)


class UserRateThrottle(_BaseRateThrottle):
    scope = "user"

    def _identity(self, request):
        admin = getattr(request, "user", None)
        if admin is None or not getattr(admin, "id", None):
            return None
        return str(admin.id)
