"""Phase 6 services: notification channels, templates, preferences and delivery.

Email delivery uses the admin-configured SMTP server (core.services_round)
when one is configured and the channel has a destination address; every
other channel (SMS, Telegram, webhook) and every email without SMTP stays
Mock. All state lives in the existing generic DDL tables: settings,
notifications, outbox_events and system_logs. No schema change is made.
"""
import json
from datetime import timedelta

from django.conf import settings
from django.utils import timezone

from core.models_generated import Notifications, Settings
from core.phase3_services import enqueue, log_system
from core.services_common import _audit, _reset_stale_lease
# mask_structure was a byte-identical copy of phase3_engine.mask_structure;
# import the engine's copy (the name stays available in this module).
from core.phase3_engine import mask_secrets, mask_structure  # noqa: F401

CHANNEL_TYPES = ("email", "sms", "telegram", "webhook")
TEMPLATE_LANGS = ("fa", "en")
SEVERITIES = ("info", "warning", "critical")
THRESHOLDS = (50, 80, 90, 95, 100)
VARIABLES = (
    "user_name", "service_public_id", "used_percent", "quota_bytes",
    "used_bytes", "remaining_bytes", "threshold_percent", "event_type",
    "occurred_at",
)
BACKOFF_MINUTES = (1, 2, 4, 8, 16, 30)
MAX_ATTEMPTS = 6
PREFIX_CHANNEL = "notify.channel:"
PREFIX_TEMPLATE = "notify.template:"
PREFIX_PREFS = "notify.prefs:"


class Phase6Error(ValueError):
    """Validation or business rule failure; views map it to HTTP 400."""


def _now():
    return timezone.now().isoformat()


def _get(key):
    row = Settings.objects.filter(setting_key=key).first()
    return row.value_json if row else None


def _put(key, value, admin=None):
    Settings.objects.update_or_create(
        setting_key=key,
        defaults={
            "value_json": mask_structure(value),
            "updated_by": admin,
            "updated_at": timezone.now(),
        },
    )
    return value


# _audit now lives once in services_common (shared with services_round
# and phase3_services); imported below.
def _all_with_prefix(prefix):
    rows = Settings.objects.filter(setting_key__startswith=prefix)
    values = []
    for row in rows:
        value = row.value_json
        if isinstance(value, dict):
            values.append(value)
    return sorted(values, key=lambda item: int(item.get("id", 0)))


def _next_id(prefix):
    values = _all_with_prefix(prefix)
    return max([int(v.get("id", 0)) for v in values] or [0]) + 1


def _reject_secret_keys(data, allowed):
    for key in data:
        lowered = str(key).lower()
        if any(word in lowered for word in ("password", "secret", "token", "api_key", "credential")):
            raise Phase6Error("secret-like fields are not accepted: " + str(key))
        if key not in allowed:
            raise Phase6Error("unknown field: " + str(key))


# --------------------------------------------------------------- channels --

def channel_create(data, admin=None):
    _reject_secret_keys(data, {"name", "type", "is_active", "endpoint_masked", "note"})
    kind = data.get("type")
    if kind not in CHANNEL_TYPES:
        raise Phase6Error("channel type must be one of " + ", ".join(CHANNEL_TYPES))
    name = str(data.get("name", "")).strip()
    if not name or len(name) > 100:
        raise Phase6Error("name must be 1..100 characters")
    endpoint = str(data.get("endpoint_masked", ""))
    if mask_secrets(endpoint) != endpoint:
        raise Phase6Error("endpoint must not contain a secret")
    channel = {
        "id": _next_id(PREFIX_CHANNEL),
        "name": name,
        "type": kind,
        "is_active": bool(data.get("is_active", True)),
        "endpoint_masked": endpoint,
        "note": str(data.get("note", ""))[:200],
        "deleted": False,
        "created_at": _now(),
        "updated_at": _now(),
    }
    _put(PREFIX_CHANNEL + str(channel["id"]), channel, admin)
    _audit(admin, "notify.channel.created", "notification_channel", channel["id"],
           after={"name": name, "type": kind})
    log_system("info", "notifier", "notification channel created (mock)",
               {"channel_id": channel["id"], "type": kind})
    return channel


def channel_list(include_inactive=True):
    rows = [c for c in _all_with_prefix(PREFIX_CHANNEL) if not c.get("deleted")]
    return rows if include_inactive else [c for c in rows if c.get("is_active")]


def channel_get(channel_id):
    value = _get(PREFIX_CHANNEL + str(channel_id))
    return value if value and not value.get("deleted") else None


def channel_update(channel_id, data, admin=None):
    channel = channel_get(channel_id)
    if channel is None:
        return None
    _reject_secret_keys(data, {"name", "is_active", "endpoint_masked", "note"})
    before = dict(channel)
    for key in ("name", "is_active", "endpoint_masked", "note"):
        if key in data:
            channel[key] = data[key]
    if mask_secrets(str(channel.get("endpoint_masked", ""))) != str(channel.get("endpoint_masked", "")):
        raise Phase6Error("endpoint must not contain a secret")
    channel["updated_at"] = _now()
    _put(PREFIX_CHANNEL + str(channel_id), channel, admin)
    _audit(admin, "notify.channel.updated", "notification_channel", channel_id,
           before={"name": before["name"], "is_active": before["is_active"]},
           after={"name": channel["name"], "is_active": channel["is_active"]})
    return channel


def channel_toggle(channel_id, is_active, admin=None):
    channel = channel_get(channel_id)
    if channel is None:
        return None
    channel["is_active"] = bool(is_active)
    channel["updated_at"] = _now()
    _put(PREFIX_CHANNEL + str(channel_id), channel, admin)
    _audit(admin, "notify.channel.activated" if is_active else "notify.channel.deactivated",
           "notification_channel", channel_id, after={"is_active": is_active})
    return channel


def channel_delete(channel_id, admin=None):
    channel = channel_get(channel_id)
    if channel is None:
        return None
    channel["deleted"] = True
    channel["is_active"] = False
    channel["updated_at"] = _now()
    _put(PREFIX_CHANNEL + str(channel_id), channel, admin)
    _audit(admin, "notify.channel.deleted", "notification_channel", channel_id)
    return channel


# --------------------------------------------------------------- templates --

def _validate_template_body(body, lang):
    if not isinstance(body, str) or not body.strip():
        raise Phase6Error("template body must not be empty")
    if lang not in TEMPLATE_LANGS:
        raise Phase6Error("template language must be fa or en")
    if mask_secrets(body) != body:
        raise Phase6Error("template must not contain a secret or password")
    import re
    names = re.findall(r"\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}", body)
    unknown = [n for n in names if n not in VARIABLES]
    if unknown:
        raise Phase6Error("unknown template variable(s): " + ", ".join(sorted(set(unknown))))
    return body


def template_create(data, admin=None):
    _reject_secret_keys(data, {"name", "lang", "subject", "body"})
    lang = data.get("lang")
    body = _validate_template_body(data.get("body", ""), lang)
    subject = _validate_template_body(data.get("subject", ""), lang)
    template = {
        "id": _next_id(PREFIX_TEMPLATE),
        "name": str(data.get("name", "")).strip(),
        "lang": lang,
        "subject": subject,
        "body": body,
        "deleted": False,
        "created_at": _now(),
        "updated_at": _now(),
    }
    if not template["name"] or len(template["name"]) > 100:
        raise Phase6Error("name must be 1..100 characters")
    _put(PREFIX_TEMPLATE + str(template["id"]), template, admin)
    _audit(admin, "notify.template.created", "notification_template", template["id"],
           after={"name": template["name"], "lang": lang})
    return template


def template_list():
    return [t for t in _all_with_prefix(PREFIX_TEMPLATE) if not t.get("deleted")]


def template_get(template_id):
    value = _get(PREFIX_TEMPLATE + str(template_id))
    return value if value and not value.get("deleted") else None


def template_update(template_id, data, admin=None):
    template = template_get(template_id)
    if template is None:
        return None
    _reject_secret_keys(data, {"name", "subject", "body"})
    before = dict(template)
    if "subject" in data:
        template["subject"] = _validate_template_body(data["subject"], template["lang"])
    if "body" in data:
        template["body"] = _validate_template_body(data["body"], template["lang"])
    if "name" in data:
        template["name"] = str(data["name"]).strip()
    template["updated_at"] = _now()
    _put(PREFIX_TEMPLATE + str(template_id), template, admin)
    _audit(admin, "notify.template.updated", "notification_template", template_id,
           before={"name": before["name"]}, after={"name": template["name"]})
    return template


def template_delete(template_id, admin=None):
    template = template_get(template_id)
    if template is None:
        return None
    template["deleted"] = True
    template["updated_at"] = _now()
    _put(PREFIX_TEMPLATE + str(template_id), template, admin)
    _audit(admin, "notify.template.deleted", "notification_template", template_id)
    return template


def render_template(template, variables):
    import re
    if not isinstance(variables, dict):
        raise Phase6Error("variables must be an object")
    unknown = [k for k in variables if k not in VARIABLES]
    if unknown:
        raise Phase6Error("unknown variable(s): " + ", ".join(sorted(unknown)))
    def replace(match):
        name = match.group(1)
        if name not in variables:
            raise Phase6Error("missing variable: " + name)
        return str(variables[name])
    subject = re.sub(r"\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}", replace, template["subject"])
    body = re.sub(r"\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}", replace, template["body"])
    if "{{" in body or "{{" in subject:
        raise Phase6Error("unresolved variable after render")
    return mask_secrets(subject), mask_secrets(body)


# ----------------------------------------------------------- preferences ---

def prefs_get(service_id):
    value = _get(PREFIX_PREFS + str(service_id))
    if value is None:
        return {
            "service_id": int(service_id),
            "channels": [{"type": kind, "enabled": kind == "email"} for kind in CHANNEL_TYPES],
            "threshold": 80,
            "lang": "fa",
        }
    return value


def prefs_set(service_id, data, admin=None):
    _reject_secret_keys(data, {"channels", "threshold", "lang", "service_id"})
    prefs = prefs_get(service_id)
    if "lang" in data:
        if data["lang"] not in TEMPLATE_LANGS:
            raise Phase6Error("lang must be fa or en")
        prefs["lang"] = data["lang"]
    if "threshold" in data:
        if int(data["threshold"]) not in THRESHOLDS:
            raise Phase6Error("threshold must be one of " + ", ".join(str(t) for t in THRESHOLDS))
        prefs["threshold"] = int(data["threshold"])
    if "channels" in data:
        if not isinstance(data["channels"], list):
            raise Phase6Error("channels must be a list")
        seen = set()
        for entry in data["channels"]:
            kind = entry.get("type")
            if kind not in CHANNEL_TYPES or kind in seen:
                raise Phase6Error("invalid or duplicate channel type")
            seen.add(kind)
            prefs["channels"] = [c for c in prefs["channels"] if c["type"] != kind]
            prefs["channels"].append({"type": kind, "enabled": bool(entry.get("enabled", False))})
        prefs["channels"].sort(key=lambda c: CHANNEL_TYPES.index(c["type"]))
    prefs["service_id"] = int(service_id)
    prefs["updated_at"] = _now()
    _put(PREFIX_PREFS + str(service_id), prefs, admin)
    _audit(admin, "notify.prefs.updated", "notification_preferences", service_id,
           after={"threshold": prefs["threshold"], "lang": prefs["lang"]})
    return prefs


# --------------------------------------------------------------- delivery --

def queue_status(event):
    if event.status == "sent":
        return "sent"
    if event.status == "failed":
        return "retry"
    return event.status


def send_notification(event_type, service, template, channel, variables,
                      recipient="user", admin=None):
    """Create a notification row and a durable outbox event. No real delivery."""
    if channel.get("deleted") or not channel.get("is_active"):
        raise Phase6Error("channel is not active")
    subject, body = render_template(template, variables)
    key = "notify|%s|%s|%s|%s|%s|%s" % (
        event_type, service.id, channel["id"], template["id"], recipient,
        json.dumps(mask_structure(variables), sort_keys=True, default=str),
    )
    import hashlib
    idem = hashlib.sha256(key.encode()).hexdigest()
    existing = __import__("core.models_generated", fromlist=["OutboxEvents"]).OutboxEvents.objects.filter(
        idempotency_key=idem
    ).first()
    if existing:
        return None, existing, False
    event, created = enqueue(
        event_type="notify.send",
        aggregate_type="notification",
        aggregate_id=str(service.id),
        payload={
            "event_type": event_type,
            "service_id": int(service.id),
            "public_id": service.public_id,
            "channel_id": int(channel["id"]),
            "channel_type": channel["type"],
            "template_id": int(template["id"]),
            "recipient": recipient,
            "subject": subject,
            "body": body,
        },
        idempotency_key=idem,
    )
    notification = Notifications.objects.create(
        type=event_type[:40],
        severity="warning" if event_type == "quota" else "info",
        title_en=subject[:200],
        title_fa=subject[:200],
        object_type="notification_event",
        object_id=str(event.id),
        status="new",
    )
    log_system("info", "notifier", "notification queued (mock, no real delivery)",
               {"event_id": event.id, "channel_type": channel["type"],
                "recipient": recipient, "channel": "mock"})
    _audit(admin, "notify.queued", "notification", notification.id,
           after={"event_id": event.id, "channel_type": channel["type"]})
    return notification, event, created


def _deliver_email_event(event, payload):
    """Try real SMTP delivery for an email-channel event. Returns True
    when the event was handled (sent, or failed with a retry scheduled);
    False when SMTP is not configured or the channel has no destination
    address — the caller then falls back to the Mock delivery."""
    from core.services_round import get_email_settings, send_email

    channel = _get(PREFIX_CHANNEL + str(payload.get("channel_id"))) or {}
    address = str(channel.get("endpoint_masked") or "").strip()
    if not address or "@" not in address:
        return False
    if not get_email_settings().smtp_host:
        return False
    sent, error = send_email(
        address, payload.get("subject", "") or "", payload.get("body", "") or ""
    )
    if sent:
        event.status = "sent"
        event.sent_at = timezone.now()
        event.lease_until = None
        event.save(update_fields=["status", "sent_at", "lease_until"])
        log_system(
            "info", "notifier", "email delivered via configured SMTP",
            {"event_id": event.id, "recipient": mask_secrets(address),
             "channel": "smtp", "real_delivery": True},
        )
        return True
    fail_notification(event, error or "smtp delivery failed")
    return True


def _record_sent_delivery(event, payload):
    """§4: write one row to the sent-notification log for every delivery
    (real SMTP or Mock). Only email/sms channels with a service id are
    logged; failures are not (they stay pending/failed in the outbox)."""
    from core.models_generated import Services
    from core.services_new import record_notification_delivery

    channel = payload.get("channel_type")
    service_id = payload.get("service_id")
    if channel not in ("email", "sms") or not service_id:
        return
    try:
        service = Services.objects.filter(id=int(service_id)).first()
    except (TypeError, ValueError):
        return
    if service is None:
        return
    try:
        record_notification_delivery(
            service, channel, title=str(payload.get("subject") or "")[:200])
    except Exception:
        # The sent-log must never break delivery itself.
        pass


def dispatch_notifications(limit=20):
    """Deliver due notifications: email-channel events go out over the
    configured SMTP server when one exists (see _deliver_email_event);
    everything else is Mock delivery (log only) — DEMO MODE ONLY. In
    production an event with no real delivery channel stays pending
    (retried in an hour) instead of being marked "sent" without
    anything being delivered (user, 2026-12-07 — demo data on the
    live site). Handles lease recovery."""
    from core.models_generated import OutboxEvents
    now = timezone.now()
    stale = list(OutboxEvents.objects.filter(
        aggregate_type="notification", status="running", lease_until__lt=now
    ))
    for event in stale:
        _reset_stale_lease(event, now)
        log_system("warn", "notifier", "stale notification lease recovered",
                   {"event_id": event.id})
    due = list(OutboxEvents.objects.filter(
        aggregate_type="notification", status="pending", next_attempt_at__lte=now
    ).order_by("id")[:limit])
    processed = []
    for event in due:
        if event.status != "pending":
            continue
        event.status = "running"
        event.lease_until = now + timedelta(seconds=60)
        event.save(update_fields=["status", "lease_until"])
        payload = event.payload
        if payload.get("channel_type") == "email" and _deliver_email_event(event, payload):
            _record_sent_delivery(event, payload)
            processed.append(event)
            continue
        if not settings.DEMO_MODE:
            # No real delivery channel for this event (SMS / Telegram /
            # webhook have no real sender; email has no SMTP): leave it
            # pending instead of faking a "sent" delivery.
            event.status = "pending"
            event.lease_until = None
            event.next_attempt_at = now + timedelta(hours=1)
            event.last_error = "no delivery channel configured"
            event.save(update_fields=[
                "status", "lease_until", "next_attempt_at", "last_error"])
            log_system(
                "warn", "notifier",
                "notification delivery skipped (no delivery channel configured)",
                {"event_id": event.id,
                 "channel_type": payload.get("channel_type"),
                 "recipient": payload.get("recipient"),
                 "real_delivery": False},
            )
            continue
        log_system(
            "info", "notifier",
            "MOCK delivered: no email/SMS/Telegram/webhook contact",
            {"event_id": event.id, "channel_type": payload.get("channel_type"),
             "recipient": payload.get("recipient"), "channel": "mock",
             "real_delivery": False},
        )
        event.status = "sent"
        event.sent_at = timezone.now()
        event.lease_until = None
        event.save(update_fields=["status", "sent_at", "lease_until"])
        _record_sent_delivery(event, payload)
        processed.append(event)
    return processed, stale


def fail_notification(event, error):
    """Simulated transport failure for retry tests; never contacts a real channel."""
    event.attempts = int(event.attempts) + 1
    event.last_error = mask_secrets(str(error))[:500]
    if event.attempts >= MAX_ATTEMPTS:
        event.status = "dead"
    else:
        event.status = "failed"
        event.next_attempt_at = timezone.now() + timedelta(
            minutes=BACKOFF_MINUTES[event.attempts - 1]
        )
    event.lease_until = None
    event.save(update_fields=[
        "status", "attempts", "last_error", "next_attempt_at", "lease_until",
    ])
    log_system("warn", "notifier", "mock notification delivery failed",
               {"event_id": event.id, "attempts": event.attempts, "status": event.status})
    return event


def retry_notification(event, admin=None):
    if event.status not in ("failed", "dead"):
        raise Phase6Error("only failed or dead events can be retried")
    event.status = "pending"
    event.next_attempt_at = timezone.now()
    event.lease_until = None
    event.last_error = None
    event.save(update_fields=["status", "next_attempt_at", "lease_until", "last_error"])
    _audit(admin, "notify.retried", "notification", event.id)
    return event


# --------------------------------------------------------------- history ---

def notification_history(filters=None):
    from core.models_generated import OutboxEvents
    filters = filters or {}
    rows = []
    for note in Notifications.objects.filter(object_type="notification_event").order_by("-created_at"):
        event = OutboxEvents.objects.filter(id=int(note.object_id)).first()
        if event is None:
            continue
        item = {
            "id": note.id,
            "type": note.type,
            "severity": note.severity,
            "title": note.title_fa or note.title_en,
            "channel_type": event.payload.get("channel_type"),
            "recipient": event.payload.get("recipient"),
            "status": queue_status(event),
            "attempts": int(event.attempts),
            "created_at": note.created_at.isoformat(),
        }
        if filters.get("type") and item["type"] != filters["type"]:
            continue
        if filters.get("status") and item["status"] != filters["status"]:
            continue
        if filters.get("date_from") and item["created_at"] < str(filters["date_from"]):
            continue
        if filters.get("date_to") and item["created_at"] > str(filters["date_to"]):
            continue
        rows.append(item)
    return rows[:500]


def history_output(rows, output="json"):
    if output == "json":
        return {"format": "json", "rows": rows}
    if output != "csv":
        raise Phase6Error("output must be json or csv")
    import csv
    import io
    headers = ["id", "type", "severity", "title", "channel_type",
               "recipient", "status", "attempts", "created_at"]
    stream = io.StringIO()
    writer = csv.writer(stream, lineterminator="\n")
    writer.writerow(headers)
    for row in rows:
        writer.writerow([row.get(h, "") for h in headers])
    return {"format": "csv", "body": stream.getvalue()}
