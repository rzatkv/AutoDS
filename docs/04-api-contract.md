# 04 - API Contract v1 (complete design)

Status: COMPLETE as a design document. The machine-readable contract is `openapi.yaml` (same folder). Business-rule details that depend on WHMCS/router facts are marked `OPEN` and listed in 13-open-questions.md.

## 1. Base and transport
- Base URL: `https://autods.mirrorservice.ir/api/v1`
- TLS 1.2+ only, HSTS on nginx, HTTP/1.1 or HTTP/2.
- Content-Type: `application/json; charset=utf-8` (request and response). Timestamps: RFC 3339 UTC (`2026-11-22T11:00:00Z`).
- IDs: externally visible IDs are UUID strings. `public_id` format `ADS-SRV-YYYY-NNNNNN`.
- Money: not used in v1. Traffic: integer bytes. Rate: integer bits per second.

## 2. Authentication
Every request requires all of:

| Header | Required | Meaning |
|---|---|---|
| `X-API-Key` | yes | Scoped key id (`ak_` + 32 base32 chars). Only a hash is stored server-side. |
| `X-AutoDS-Timestamp` | yes | Unix seconds (UTC) at request time. |
| `X-AutoDS-Nonce` | yes | 16–64 random chars. Must be unique per key within the window. |
| `X-AutoDS-Signature` | yes | Base64 HMAC-SHA256 (see §3). |
| `Idempotency-Key` | yes on POST/PUT/PATCH/DELETE | 16–128 chars, `[A-Za-z0-9._:-]`. |
| `X-Request-ID` | no | Echoed back. Generated if absent. |

Key rules:
- Key scopes: `services:read`, `services:write`, `usage:read`, `usage:write` (manual correction), `policies:write`, `templates:read`, `templates:dry_run`, `templates:execute`, `reports:read`, `audit:read`. A key holds only what it needs.
- Keys are bound to an IP allowlist. Requests from other IPs return 403 before the body is parsed.
- Clock window: ±300 s (D-06, proposed). Outside it: 401 `timestamp_out_of_window`.
- Nonce cache: 10 minutes. Reuse: 401 `nonce_reused`.

## 3. HMAC signing
Canonical string (lines joined with `\n`, no trailing newline):
```
METHOD                      (uppercase, e.g. POST)
PATH                        (path with query string, e.g. /api/v1/services?status=active)
TIMESTAMP                   (X-AutoDS-Timestamp value)
NONCE                       (X-AutoDS-Nonce value)
SHA256_HEX(BODY)            (hex of SHA-256 over raw body bytes; empty body = SHA-256 of "")
```
`signature = base64( HMAC_SHA256( secret, canonical_string ) )`. The secret is the API key secret (separate from the key id). Compare with constant-time equality.

Example (secret `s3cr3t-example`, values are illustrative only):
```
POST
/api/v1/services/9f1c2e7a-0b1d-7c44-9a10-3e5f2a6b8c91/suspend
1763800000
n0nC3_example_0123456789
e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
```

## 4. Idempotency
- Stored per `(api_key_id, Idempotency-Key)` for 24 h with: request hash, response status, response body, created_at.
- Same key + same request hash: return the stored response with header `Idempotent-Replayed: true`.
- Same key + different request hash: 409 `idempotency_key_reused`.
- Still processing: 409 `idempotency_in_progress` with `Retry-After: 2`.
- Network actions (`apply-policy`, `command-templates/*/execute`) also store the outbox `idempotency_key`; a replayed HTTP request never creates a second execution.

## 5. Rate limits
Per API key, sliding window, returned in headers `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`.

| Class | Limit | Notes |
|---|---|---|
| Read (GET) | 300 / min | per key |
| Write (POST/PUT) | 60 / min | per key |
| Execute (`execute`, `apply-policy`) | 10 / min | per key, plus 1 in-flight per device |
| Per IP (all) | 600 / min | global guard |

Exceeded: 429 with `Retry-After`. Numbers are proposals (D-06); final values after load test in Phase 6.

## 6. Error model (RFC 7807)
```json
{
  "type": "https://autods.mirrorservice.ir/problems/validation-error",
  "title": "Validation failed",
  "status": 400,
  "detail": "monthly_quota_bytes must be > 0",
  "instance": "/api/v1/services",
  "code": "validation_error",
  "errors": [{"field": "monthly_quota_bytes", "message": "must be > 0"}],
  "request_id": "req_01JF0Z8Q4V3K7N2M5P9R1S6T8W"
}
```

| HTTP | `code` | When |
|---|---|---|
| 400 | `validation_error` | Schema or format invalid |
| 401 | `auth_missing`, `auth_invalid`, `timestamp_out_of_window`, `nonce_reused` | Authentication |
| 403 | `scope_denied`, `ip_not_allowed`, `approval_required` | Authorization |
| 404 | `not_found` | Unknown id |
| 409 | `idempotency_key_reused`, `idempotency_in_progress`, `state_conflict` | Idempotency or state |
| 422 | `business_rule` (with `rule` field) | e.g. suspend a terminated service |
| 429 | `rate_limited` | Rate limit |
| 500 | `internal_error` | Unexpected; `request_id` for support |
| 503 | `dependency_unavailable` (`dependency`: `redis`, `mysql`, `ssh`, `nfsen`) | Dependency down |

## 7. Pagination, filtering, sorting
- Cursor pagination: `?limit=50` (max 200) & `?cursor=...`. Response: `{"data": [...], "next_cursor": "..."|null}`.
- Sorting: `?sort=-created_at`.
- Date ranges: `?from=2026-11-01T00:00:00Z&to=2026-11-30T23:59:59Z`.

## 8. Shared schemas
- `Service`: `id` (uuid), `public_id`, `whmcs_service_id`, `client_id`, `status` (`pending|active|suspended|terminated|action_failed`), `package`, `monthly_quota_bytes`, `period_start`, `period_end`, `next_due_date`, `terminated_at`, `customer_group_id`, `service_profile_id`, `nfsen_source_id`, `interfaces[]`, `ip_ranges[]`, `created_at`, `updated_at`.
- `Interface`: `ifname`, `ifindex`, `vlan_id` (1–4094), `device_id`.
- `IpRange`: `cidr` (IPv4/IPv6), `family`.
- `UsageSummary`: `period_start`, `period_end`, `quota_bytes`, `used_bytes`, `remaining_bytes`, `used_percent` (2 decimals), `bytes_in`, `bytes_out`, `is_incomplete`.
- `Policy`: `action` (`throttle|block_internet|shutdown_interface|custom`), `template_version_id`, `params` (object, validated per action).
- `CommandExecution`: `id`, `template_id`, `template_version`, `device_id`, `mode` (`dry_run|execute`), `status` (`pending|running|succeeded|failed|rolled_back`), `rendered_text`, `output`, `error`, `requested_by`, `started_at`, `finished_at`.
- `AuditLog`: `id`, `actor_type`, `actor_id`, `action`, `object_type`, `object_id`, `before`, `after`, `ip`, `created_at`.

## 9. Endpoints

### 9.1 Services
| # | Method | Path | Scope | Idem | Success | Notes |
|---|---|---|---|---|---|---|
| S1 | POST | /services | services:write | yes | 201 | Create from WHMCS Create hook |
| S2 | GET | /services | services:read | - | 200 | List, filters: `status`, `client_id`, `public_id`, `ip`, `nfsen_source_id` |
| S3 | GET | /services/{id} | services:read | - | 200 | Detail |
| S4 | PATCH | /services/{id} | services:write | yes | 200 | Partial update (package, quota, dates, interfaces, IP ranges) |
| S5 | POST | /services/{id}/suspend | services:write | yes | 202 | Applies suspend policy (see §10) |
| S6 | POST | /services/{id}/unsuspend | services:write | yes | 202 | Lifts restriction |
| S7 | POST | /services/{id}/terminate | services:write | yes | 202 | Closes public_id; archives |
| S8 | POST | /services/{id}/renew | services:write | yes | 202 | Lifts restrictions; sets new period |
| S9 | POST | /services/{id}/reset-quota | usage:write | yes | 202 | Starts a new period |
| S10 | POST | /services/{id}/change-package | services:write | yes | 202 | Quota and profile change |
| S11 | POST | /services/{id}/apply-policy | policies:write | yes | 202 | Creates pending action; requires approval for network actions |

202 responses return an operation handle:
```json
{"operation_id": "op_01JF0ZB9...", "status": "pending", "status_url": "/api/v1/operations/op_01JF0ZB9..."}
```
Operations endpoint:
- O1 GET `/operations/{op_id}` (services:read): status, result, error.

### 9.2 Usage
| # | Method | Path | Scope | Notes |
|---|---|---|---|---|
| U1 | GET | /services/{id}/usage | usage:read | Current period `UsageSummary` |
| U2 | GET | /services/{id}/usage/hourly?from&to | usage:read | Hourly buckets |
| U3 | GET | /services/{id}/usage/daily?from&to | usage:read | Daily buckets |
| U4 | GET | /services/{id}/usage/monthly?from&to | usage:read | Monthly buckets |
| U5 | POST | /services/{id}/usage/corrections | usage:write | Manual correction; requires `reason` (min 10 chars) and writes audit |
| U6 | GET | /services/{id}/alerts | usage:read | Threshold alerts 50/80/90/95/100 |

### 9.3 Reports
| # | Method | Path | Scope | Notes |
|---|---|---|---|---|
| R1 | GET | /reports/traffic?from&to&group_by | reports:read | group_by: `service`, `customer_group`, `nfsen_source`, `day` |
| R2 | GET | /reports/top-consumers?limit&period | reports:read | |
| R3 | GET | /reports/low-consumers?limit&period | reports:read | |
| R4 | GET | /reports/near-quota?threshold | reports:read | default 80 |
| R5 | GET | /reports/restricted | reports:read | throttled/blocked/shutdown list |
| R6 | GET | /reports/peak-analysis?from&to&granularity | reports:read | 1m/5m/1h/1d |
| R7 | GET | /reports/export?type&format | reports:read | format: `csv`, `xlsx`, `pdf`; returns 202 + operation |

### 9.4 Command templates
| # | Method | Path | Scope | Idem | Notes |
|---|---|---|---|---|---|
| T1 | GET | /command-templates | templates:read | - | list |
| T2 | POST | /command-templates | templates:write* | yes | create template (draft version 1) |
| T3 | GET | /command-templates/{id} | templates:read | - | includes versions |
| T4 | POST | /command-templates/{id}/versions | templates:write* | yes | new draft version |
| T5 | POST | /command-templates/{id}/versions/{v}/approve | templates:approve | yes | Super Admin only; requires a dry run record |
| T6 | POST | /command-templates/{id}/versions/{v}/dry-run | templates:dry_run | yes | renders text, sends NOTHING |
| T7 | POST | /command-templates/{id}/versions/{v}/execute | templates:execute | yes | approved versions only; needs approval token |
| T8 | GET | /command-executions?service_id&status | templates:read | - | history |
| T9 | GET | /command-executions/{id} | templates:read | - | includes logs |

*`templates:write` is not in the list of §2 scopes; it is added here: `templates:write` for T2 and T4.

### 9.5 Devices (read-only in v1)
| # | Method | Path | Scope | Notes |
|---|---|---|---|---|
| D1 | GET | /devices | services:read | device list, no credentials |
| D2 | GET | /devices/{id} | services:read | |

Credentials are never returned by any endpoint.

### 9.6 NfSen sources
| # | Method | Path | Scope | Notes |
|---|---|---|---|---|
| N1 | GET | /nfsen-sources | services:read | |
| N2 | POST | /nfsen-sources | services:write | create |
| N3 | GET | /nfsen-sources/{id}/health | services:read | last heartbeat, gap windows |

### 9.7 Audit and system
| # | Method | Path | Scope | Notes |
|---|---|---|---|---|
| A1 | GET | /audit-logs?from&to&actor&action | audit:read | append-only |
| A2 | GET | /system-logs?level&from&to | audit:read | |
| H1 | GET | /health | none (IP-allowed) | returns `ok` and dependency status (`mysql`, `redis`, `celery`) |

## 10. Business rules (API level)
- Suspend/Unsuspend/Renew/Terminate are idempotent. Re-applying an already-applied state returns 200 with `"changed": false`.
- Terminated services: any write except read returns 422 `business_rule` with `rule: "service_terminated"`.
- Network actions never run inline. `apply-policy` and `execute` create an outbox event and return 202.
- Policy priority: user > customer group > service profile > global default.
- Renew and reset-quota clear all active restrictions for the service (spec rule).
- Approval: `approval_required` (403) if a network action has no approved template version or no Super Admin approval token.

## 11. Examples

### 11.1 Create service (S1)
Request:
```http
POST /api/v1/services HTTP/1.1
Host: autods.mirrorservice.ir
X-API-Key: <API_KEY_ID>
X-AutoDS-Timestamp: 1763800000
X-AutoDS-Nonce: 8fT2bK0qLm9ZxR3wA7cP
X-AutoDS-Signature: 3k8Zq1pY0vJr5tL2wHn7sB4mC9dE6fG1hI2jK3lM4nO=
Idempotency-Key: whmcs-svc-10421-create-1
Content-Type: application/json

{
  "whmcs_service_id": 10421,
  "client_id": 77,
  "customer_group_id": 3,
  "service_profile_id": 2,
  "package": "DS-PRO-100",
  "monthly_quota_bytes": 10995116277760,
  "billing_cycle": "monthly",
  "period_start": "2026-11-01T00:00:00Z",
  "period_end": "2026-12-01T00:00:00Z",
  "next_due_date": "2026-12-01",
  "nfsen_source_id": "5b6f1c2e-9a4d-7e21-8c3f-0a1b2c3d4e5f",
  "interfaces": [{"ifname": "GigabitEthernet0/1", "vlan_id": 1204, "device_id": "2c1f0b7e-4d8a-7f11-9e2c-5a6b7c8d9e0f"}],
  "ip_ranges": [{"cidr": "185.10.20.0/29"}],
  "server": {"model": "HP ProLiant DL360 Gen10", "ilo_ip": "10.0.0.25", "cpu": "2x Xeon Gold 6130", "ram_gb": 128, "disk_summary": "4x 1.2TB SAS"}
}
```
Response `201 Created`:
```json
{
  "id": "9f1c2e7a-0b1d-7c44-9a10-3e5f2a6b8c91",
  "public_id": "ADS-SRV-2026-000001",
  "whmcs_service_id": 10421,
  "client_id": 77,
  "status": "active",
  "package": "DS-PRO-100",
  "monthly_quota_bytes": 10995116277760,
  "period_start": "2026-11-01T00:00:00Z",
  "period_end": "2026-12-01T00:00:00Z",
  "next_due_date": "2026-12-01",
  "customer_group_id": 3,
  "service_profile_id": 2,
  "nfsen_source_id": "5b6f1c2e-9a4d-7e21-8c3f-0a1b2c3d4e5f",
  "interfaces": [{"ifname": "GigabitEthernet0/1", "vlan_id": 1204, "device_id": "2c1f0b7e-4d8a-7f11-9e2c-5a6b7c8d9e0f"}],
  "ip_ranges": [{"cidr": "185.10.20.0/29", "family": 4}],
  "created_at": "2026-11-22T11:00:00Z",
  "updated_at": "2026-11-22T11:00:00Z"
}
```
Note: the example values are illustrative. Real WHMCS IDs and hardware come from the owner's data (Q-01, Q-04). The server's current WHMCS has 0 services, so no real IDs exist yet.

### 11.2 Suspend (S5), replay-safe
Request: `POST /api/v1/services/9f1c2e7a-0b1d-7c44-9a10-3e5f2a6b8c91/suspend`, `Idempotency-Key: whmcs-svc-10421-suspend-7`, empty JSON body `{}`.
Response `202 Accepted`:
```json
{"operation_id": "op_01JF0ZB9Q2N5M8K1T4W7X0Y3Z6", "status": "pending", "status_url": "/api/v1/operations/op_01JF0ZB9Q2N5M8K1T4W7X0Y3Z6"}
```
Replay with the same key and body: `202` with header `Idempotent-Replayed: true` and the same body.

### 11.3 Usage (U1)
Response `200`:
```json
{
  "service_id": "9f1c2e7a-0b1d-7c44-9a10-3e5f2a6b8c91",
  "period_start": "2026-11-01T00:00:00Z",
  "period_end": "2026-12-01T00:00:00Z",
  "quota_bytes": 10995116277760,
  "used_bytes": 3298534883328,
  "remaining_bytes": 7696581394432,
  "used_percent": 30.00,
  "bytes_in": 1099511627776,
  "bytes_out": 2199023255552,
  "is_incomplete": false,
  "last_collected_at": "2026-11-22T10:55:00Z"
}
```

### 11.4 Error example
`429`:
```http
HTTP/1.1 429 Too Many Requests
Retry-After: 12
RateLimit-Limit: 60
RateLimit-Remaining: 0
RateLimit-Reset: 12
Content-Type: application/problem+json
```
```json
{"type": "https://autods.mirrorservice.ir/problems/rate-limited", "title": "Rate limit exceeded", "status": 429, "code": "rate_limited", "detail": "60 write requests per minute exceeded", "request_id": "req_01JF0ZC1R3S6T9U2V5W8X1Y4Z7"}
```

### 11.5 Dry run (T6)
Request body: `{"variables": {"interface": "GigabitEthernet0/1", "policy_name": "AUTODS-THR-2026-11", "rate_bps": 100000000, "burst_bytes": 12500000}}`
Response `200`:
```json
{"template_id": "c1d2e3f4-0000-7000-8000-000000000001", "version": 1, "mode": "dry_run", "rendered_text": "configure terminal\npolicy-map AUTODS-THR-2026-11\n class class-default\n  police 100000000 12500000 conform-action transmit exceed-action drop\n exit\nexit\ninterface GigabitEthernet0/1\nservice-policy output AUTODS-THR-2026-11\nexit\nend\nwrite memory", "sent_to_device": false}
```
`sent_to_device` is always `false` for dry runs.

## 12. OpenAPI
Full contract: `docs/openapi.yaml`. It must pass validation (see 11-testing-plan.md, check API-01).

## 13. Open items (exact)
- `OPEN-API-1`: final rate-limit numbers (D-06).
- `OPEN-API-2`: whether `package` is a free string or enum from WHMCS product names (depends on WHMCS products; none exist yet, see 05).
- `OPEN-API-3`: `monthly_quota_bytes` unit confirmation with owner (bytes assumed).
- `OPEN-API-4`: `ilo_ip` storage and exposure rules (admin only).

## Phase 9 final status
The implemented API adds phase 3 (`/nfsen-sources`, `/command-templates`,
`/policies`, `/command-queue`, `/audit-logs`, `/system-logs`), phase 4
(`/usage/*`, `/reports/usage`, `/reports/alerts`), phase 6
(`/notifications/*`) and phase 8 (backup is script-based, not an HTTP API).
`docs/openapi.yaml` now documents 95 paths and `docs/openapi-auth.yaml` 15
paths; both are version 1.0.0, every operation has an `operationId`, and both
pass `openapi_spec_validator.validate()`. CSV/JSON report endpoints
use the `output` query parameter because DRF reserves `format`.

