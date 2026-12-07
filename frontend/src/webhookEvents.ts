// Webhook event names (outbound AutoDS -> WHMCS, inbound WHMCS ->
// AutoDS). Mirrors the backend contract; used by the real Settings
// page in every build. No canned data lives here.

export const WEBHOOK_EVENTS = ['usage.push', 'service.created', 'service.suspended', 'service.terminated', 'traffic.purchased'] as const
// Inbound events the backend accepts from WHMCS (core/models.py
// INBOUND_WEBHOOK_EVENTS) — a different set from the outbound one; the
// frontend used to offer the outbound list on both sides, which the
// backend silently dropped (it only reads accepted_events).
export const INBOUND_WEBHOOK_EVENTS = ['service.purchased', 'service.cancelled', 'service.suspended', 'client.updated'] as const
