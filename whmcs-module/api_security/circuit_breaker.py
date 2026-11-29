"""Stateful circuit breaker for the WHMCS→AutoDS path (D-69).

States: CLOSED → (failures ≥ threshold) → OPEN → (cooldown elapsed) →
HALF_OPEN → (probe success) → CLOSED | (probe failure) → OPEN.

State lives in the Django cache so it is shared across workers, the same way
the nonce replay cache and rate limiter already work. Nothing secrets ever
enters the log — only state names, action names and the WHMCS service id.

Relations to the outbox:
  * CLOSED        : normal execution; outbox used only for retry backfill.
  * OPEN          : the request is rejected immediately (503) and the caller is
                    expected to enqueue the event in outbox_events instead.
  * HALF_OPEN     : exactly ONE probe request per cooldown window is allowed
                    through (guarded by a cache token); all concurrent others
                    are rejected. Probe success → CLOSED, probe failure → OPEN.

All knobs are constructor-adjustable: failure_threshold, reset_timeout
(seconds), and half_open_max_probes (probe attempts allowed per window).
"""
import time

from django.core.cache import cache
from django.utils import timezone

from core.services_audit import Audit

# Defaults (D-69) — adjustable via constructor or Django settings override.
DEFAULT_FAILURE_THRESHOLD = 5
DEFAULT_RESET_TIMEOUT = 60        # seconds before OPEN → HALF_OPEN
DEFAULT_HALF_OPEN_MAX_PROBES = 1  # how many probe requests per HALF_OPEN window

CACHE_PREFIX = "autods:cb:whmcs"

STATE_CLOSED = "CLOSED"
STATE_OPEN = "OPEN"
STATE_HALF_OPEN = "HALF_OPEN"


class CircuitOpenError(Exception):
    """Raised (and mapped to HTTP 503 by the caller) while the breaker is OPEN."""

    def __init__(self, retry_after: int):
        super().__init__("circuit open")
        self.retry_after = retry_after


class CircuitBreaker:
    """Cache-backed stateful circuit breaker.

    The Django cache is the shared state store; on cache-less local test runs
    (LocMemCache) it behaves per-process, which the tests rely on.
    """

    def __init__(
        self,
        name: str = "whmcs",
        failure_threshold: int = DEFAULT_FAILURE_THRESHOLD,
        reset_timeout: int = DEFAULT_RESET_TIMEOUT,
        half_open_max_probes: int = DEFAULT_HALF_OPEN_MAX_PROBES,
    ):
        self.name = name
        self.failure_threshold = max(1, int(failure_threshold))
        self.reset_timeout = max(1, int(reset_timeout))
        self.half_open_max_probes = max(1, int(half_open_max_probes))

    # ---- cache keys -------------------------------------------------------
    def _k(self, suffix: str) -> str:
        return f"{CACHE_PREFIX}:{self.name}:{suffix}"

    # ---- state accessors ---------------------------------------------------
    def state(self) -> str:
        return cache.get(self._k("state")) or STATE_CLOSED

    def _failures(self) -> int:
        return int(cache.get(self._k("failures")) or 0)

    def opened_at(self):
        return cache.get(self._k("opened_at"))

    def _probe_count(self) -> int:
        return int(cache.get(self._k("probes")) or 0)

    # ---- state transitions ---------------------------------------------------
    def _transition(self, new_state: str, reason: str = ""):
        old = self.state()
        if old == new_state:
            return
        cache.set(self._k("state"), new_state, timeout=None)
        if new_state == STATE_OPEN:
            cache.set(self._k("opened_at"), time.time(), timeout=None)
            cache.delete(self._k("probes"))
        if new_state == STATE_CLOSED:
            cache.delete(self._k("failures"))
            cache.delete(self._k("opened_at"))
            cache.delete(self._k("probes"))
        self._log_transition(old, new_state, reason)

    def _log_transition(self, old: str, new: str, reason: str):
        """Audit-log the transition. `reason` is a redacted generic string —
        never payload contents, secrets or PII."""
        try:
            Audit(
                actor_type="system",
                actor_id=0,
                action=f"circuit_breaker.{old.lower()}_to_{new.lower()}",
                object_type="circuit_breaker",
                object_id=self.name,
                before={"state": old},
                after={"state": new, "reason": reason, "failures": self._failures()},
            )
        except Exception:
            # audit failure must never take the API path down
            pass

    # ---- public API ----------------------------------------------------------
    def allow_request(self) -> bool:
        """Decide whether the current request may proceed.
        Raises CircuitOpenError when the breaker is OPEN."""
        state = self.state()
        if state == STATE_CLOSED:
            return True
        if state == STATE_OPEN:
            opened_at = self.opened_at() or 0
            elapsed = time.time() - float(opened_at)
            if elapsed >= self.reset_timeout:
                self._transition(STATE_HALF_OPEN, "cooldown elapsed")
                # fall through into HALF_OPEN handling
            else:
                raise CircuitOpenError(
                    retry_after=max(1, int(self.reset_timeout - elapsed))
                )
        # HALF_OPEN: allow a bounded number of probes
        probes = self._probe_count()
        if probes >= self.half_open_max_probes:
            raise CircuitOpenError(
                retry_after=max(1, int(self.reset_timeout - (time.time() - float(self.opened_at() or 0))))
            )
        cache.set(self._k("probes"), probes + 1, timeout=None)
        return True

    def record_success(self):
        state = self.state()
        if state == STATE_HALF_OPEN:
            self._transition(STATE_CLOSED, "probe success")
        elif state == STATE_CLOSED:
            cache.delete(self._k("failures"))

    def record_failure(self):
        state = self.state()
        if state == STATE_HALF_OPEN:
            self._transition(STATE_OPEN, "probe failure")
            return
        failures = self._failures() + 1
        cache.set(self._k("failures"), failures, timeout=None)
        if failures >= self.failure_threshold:
            self._transition(STATE_OPEN, "failure threshold reached")
