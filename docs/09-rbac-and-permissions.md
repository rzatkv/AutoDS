# 09 - RBAC and Permissions (complete design)

Status: COMPLETE as design. Role names are proposals; owner confirmation is open (Q-09, OPEN-RBAC-1). Permissions are enforced on the server for every endpoint.

## 1. Roles
| Role | Purpose | Default 2FA | Created by |
|---|---|---|---|
| Super Admin | Full control; approves production template versions and destructive network actions | mandatory | bootstrap only (first admin) |
| Admin | Day-to-day operations, services, policies, reports; approves non-destructive template runs | mandatory | Super Admin |
| NOC Operator | Views services and devices, runs dry runs and pre-checks, executes approved non-destructive templates | recommended (OPEN-SEC-2) | Admin |
| Billing Viewer | Read-only service and usage reports, no network access | optional | Admin |
| Auditor | Read-only audit and system logs, reports export | optional | Super Admin |
| API Client | Non-human principal (WHMCS module). Not an admin role; uses API keys with scopes | n/a | Super Admin |

Bootstrap: first Super Admin created by CLI on the host (`autods-admin create-superadmin`), password prompted, TOTP enrolled at first login. The CLI is not exposed over the network.

## 2. Permissions (catalogue)
| Code | Meaning |
|---|---|
| `services.read` | view services, status, hardware, interfaces, IP ranges |
| `services.write` | create, update, suspend, unsuspend, terminate, renew, change package |
| `services.sensitive.read` | view iLO IP, device credentials metadata (never secrets), internal IDs |
| `usage.read` | view usage, alerts, periods |
| `usage.correct` | manual usage adjustment (requires reason) |
| `policies.read` | view policies and assignments |
| `policies.write` | create/update policies, apply policy to service |
| `templates.read` | view templates, versions, execution history |
| `templates.write` | create template and draft versions |
| `templates.dry_run` | run dry run and pre-check (read-only commands on device) |
| `templates.execute` | execute approved template version on a device |
| `templates.approve` | approve a template version (requires sandbox record) |
| `devices.read` | view device list and interfaces |
| `devices.write` | add/update device, credentials (re-auth required) |
| `nfsen.read` | view NfSen sources and health |
| `nfsen.write` | add/update NfSen sources |
| `reports.read` | view reports |
| `reports.export` | export CSV/XLSX/PDF |
| `admins.manage` | create/disable admins, assign roles |
| `settings.manage` | global settings, notification channels, WHMCS connection |
| `audit.read` | view audit and system logs |
| `api_keys.manage` | create/rotate/revoke API keys (re-auth required) |

## 3. Permission matrix
Legend: ✔ allowed, ✖ denied, ◐ allowed with condition (see notes).

| Permission | Super Admin | Admin | NOC Operator | Billing Viewer | Auditor | API Client |
|---|---|---|---|---|---|---|
| services.read | ✔ | ✔ | ✔ | ✔ | ✔ | ◐ (scope) |
| services.write | ✔ | ✔ | ✖ | ✖ | ✖ | ◐ (scope) |
| services.sensitive.read | ✔ | ✔ | ✖ | ✖ | ✖ | ✖ |
| usage.read | ✔ | ✔ | ✔ | ✔ | ✔ | ◐ (scope) |
| usage.correct | ✔ | ✔ | ✖ | ✖ | ✖ | ◐ (scope) |
| policies.read | ✔ | ✔ | ✔ | ✖ | ✔ | ✖ |
| policies.write | ✔ | ✔ | ✖ | ✖ | ✖ | ◐ (scope) |
| templates.read | ✔ | ✔ | ✔ | ✖ | ✔ | ◐ (scope) |
| templates.write | ✔ | ✔ | ✖ | ✖ | ✖ | ✖ |
| templates.dry_run | ✔ | ✔ | ✔ | ✖ | ✖ | ◐ (scope) |
| templates.execute | ✔ | ◐ (approved, non-destructive) | ◐ (approved, non-destructive, with approval) | ✖ | ✖ | ✖ |
| templates.approve | ✔ | ✖ | ✖ | ✖ | ✖ | ✖ |
| devices.read | ✔ | ✔ | ✔ | ✖ | ✔ | ✖ |
| devices.write | ✔ | ✖ | ✖ | ✖ | ✖ | ✖ |
| nfsen.read | ✔ | ✔ | ✔ | ✖ | ✔ | ✖ |
| nfsen.write | ✔ | ✔ | ✖ | ✖ | ✖ | ✖ |
| reports.read | ✔ | ✔ | ✔ | ✔ | ✔ | ◐ (scope) |
| reports.export | ✔ | ✔ | ✖ | ✔ | ✔ | ✖ |
| admins.manage | ✔ | ✖ | ✖ | ✖ | ✖ | ✖ |
| settings.manage | ✔ | ✖ | ✖ | ✖ | ✖ | ✖ |
| audit.read | ✔ | ✔ | ✖ | ✖ | ✔ | ✖ |
| api_keys.manage | ✔ | ✖ | ✖ | ✖ | ✖ | ✖ |

Notes:
1. **Destructive templates** (T-03 BLOCK, T-04 SHUTDOWN) are executable only by Super Admin. Non-destructive templates (T-01 THROTTLE, T-02 REMOVE_THROTTLE, T-03R UNBLOCK, T-05 NO_SHUTDOWN, T-06 REMOVE_POLICY) may be executed by Admin, and by NOC Operator only when the execution has an approval record from Admin or Super Admin.
2. **API Client** permissions come only from the key scopes in 04 §2. A key never has `admins.manage`, `settings.manage`, `api_keys.manage` or `templates.approve`.
3. **Usage correction** is never done silently: reason required, audit entry, adjustment row (07 §12).

## 4. Separation of duties
- Requester and approver of a template version or execution cannot be the same person (DB constraint `approved_by <> created_by` checked in app and validated by test).
- Super Admin cannot approve their own template version if it was created by themselves in the same change set; a second Super Admin is required when more than one exists. If only one Super Admin exists, the owner is informed that separation is not enforced (OPEN-RBAC-2).
- Execution of a destructive template requires: (a) approved version, (b) sandbox record for that version, (c) an execution request by a user with `templates.execute`, (d) approval token from Super Admin with 10-minute expiry, (e) re-auth (password + TOTP) at execution time.
- Admin cannot disable a Super Admin; only another Super Admin can.
- The last active Super Admin cannot be disabled or demoted.

## 5. Approval workflow (network actions)
States: `requested` → `approved` | `rejected` → `executing` → `succeeded` | `failed` | `rolled_back`.
- Requested by user with `templates.execute` (or policy engine for automatic quota actions).
- Automatic quota actions (e.g. 100% quota → throttle) follow the policy's pre-approved template version. They still require the version to be approved; the policy only selects it. No ad-hoc approval per event.
- Approval record: approver id, timestamp, version id, variables hash, expiry, comment.
- Changing variables after approval invalidates the approval (hash mismatch → `approval_required`).

## 6. Scope mapping for API keys (04 §2)
| Scope | Maps to permission |
|---|---|
| `services:read` | services.read, usage.read, reports.read (limited to scope) |
| `services:write` | services.write |
| `usage:read` | usage.read |
| `usage:write` | usage.correct |
| `policies:write` | policies.write |
| `templates:read` | templates.read |
| `templates:dry_run` | templates.dry_run |
| `templates:execute` | templates.execute (still subject to approval) |
| `reports:read` | reports.read |
| `audit:read` | audit.read |

Note: `templates:write` (04 §9.4) is an admin-only permission and is NOT available via API key scopes. It is listed here for completeness and must be rejected for API keys.

## 7. Field-level visibility
| Field | Super Admin | Admin | NOC | Billing | Auditor | Client (WHMCS client area) |
|---|---|---|---|---|---|---|
| public_id | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| usage totals | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ (own service only) |
| iLO IP | ✔ | ✔ | ✖ | ✖ | ✖ | ✖ |
| interface names, device names | ✔ | ✔ | ✔ | ✖ | ✔ | ✖ |
| template body | ✔ | ✔ | ✖ | ✖ | ✔ | ✖ |
| credentials (any) | ✖ (never shown; can be replaced) | ✖ | ✖ | ✖ | ✖ | ✖ |
| command history | ✔ | ✔ | ✔ | ✖ | ✔ | ✖ |

Credentials are write-only: they can be set or rotated, but never read back, by any role.

## 8. Admin lifecycle
- Create: Super Admin or Admin with `admins.manage` (Admin does not have it; only Super Admin).
- Disable: revokes sessions immediately; keeps audit history.
- Password reset: by Super Admin; user must change at next login; 2FA re-enrollment required.
- Role change: takes effect at next request (permission cache TTL 30 s).
- Every change: audit entry.

## 9. Test cases (linked to 11)
- Each endpoint × each role: allowed or denied as per matrix.
- API key with missing scope → 403 `scope_denied`.
- Self-approval attempt → 403.
- Approval reused after variable change → 403 `approval_required`.
- Last Super Admin disable attempt → 422.
- Client area request for another client's service → 404 (not 403, to avoid enumeration).

## 10. Open items
- OPEN-RBAC-1: confirm role names and matrix with owner (Q-09).
- OPEN-RBAC-2: policy when only one Super Admin exists (separation of duties cannot be enforced).
- OPEN-RBAC-3: whether Admin may execute destructive templates after an explicit Super Admin approval token (current design: no).
