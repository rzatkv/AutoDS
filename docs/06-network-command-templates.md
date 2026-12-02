# 06 - Network Command Templates (Generic Cisco IOS / IOS-XE)

Status: COMPLETE as design. These are generic IOS templates. They are NOT tested on any device. Nothing here is executed on real equipment unless it has passed Dry Run, a Sandbox/mock run, and explicit owner approval (D-08).

## 1. Principles
1. AutoDS never builds a command string in code. Only versioned templates are rendered, using whitelisted variables.
2. Every template has: name, version, device type, variables with validation, command body, dry-run output, rollback template, idempotency check, approval level, and log fields.
3. Hard rate limits use `police`. `bandwidth` is NOT used as a limit (it is only a minimum under congestion).
4. Forbidden keywords (rejected at render time, even inside a template body): `reload`, `erase`, `format`, `write erase`, `delete`, `squeeze`, `copy` to/from arbitrary URLs, `debug`, `no logging`, `username`, `enable secret`, `crypto key`.
5. Each template ends with `end` followed by `write memory` (see D-09). Persisting config is in the template body, never a separate free command.
6. Pre-change snapshot: before any execution, the executor runs `show running-config interface {{interface}}` and `show policy-map interface {{interface}}` (read-only) and stores output in the execution log.

## 2. Device and version (unknown, generic)
- Device type: `cisco_ios` (generic, Netmiko-style name for documentation only; see 2.1).
- IOS / IOS-XE version: UNKNOWN (Q-02). Syntax is common to IOS 15.x and IOS-XE 16.x/17.x for the commands below; this must be checked on the actual model in the Sandbox phase.
- 2.1 The executor is not decided yet (Netmiko vs. raw SSH). This is an open design item (OPEN-CMD-1), not a guess.

## 3. Variables and validation
| Variable | Rule | Example |
|---|---|---|
| `interface` | regex `^(GigabitEthernet|TenGigabitEthernet|FastEthernet|Port-channel|Vlan)[0-9]+(/[0-9]+){0,3}(\.[0-9]{1,4})?$`; must exist in `device_interfaces` for that device | `GigabitEthernet0/1` |
| `vlan_id` | int 1..4094 | `1204` |
| `policy_name` | regex `^AUTODS-[A-Z0-9-]{1,48}$` | `AUTODS-THR-2026-11` |
| `acl_name` | regex `^AUTODS-ACL-[A-Z0-9-]{1,40}$` | `AUTODS-ACL-10421` |
| `customer_ip_range` | valid IPv4 CIDR, prefix /8 to /32, not RFC1918-wide unless allowed | `185.10.20.0/29` |
| `rate_bps` | int 64000..10000000000 | `100000000` |
| `burst_bytes` | int 1500..100000000 | `12500000` |

Any value not matching its rule causes a 400 at API level; nothing is rendered.

## 4. Templates

### T-01 APPLY_THROTTLE (police)
- Purpose: hard cap on customer egress/ingress on an interface.
- Variables: `interface`, `policy_name`, `rate_bps`, `burst_bytes`, `direction` (`out` or `in`, default `out`).
- Body:
```
configure terminal
policy-map {{policy_name}}
 class class-default
  police {{rate_bps}} {{burst_bytes}} conform-action transmit exceed-action drop
 exit
 exit
interface {{interface}}
service-policy {{direction}} {{policy_name}}
exit
end
write memory
```
- Dry run output: the rendered block above, `sent_to_device=false`.
- Idempotency check: before execution, run `show policy-map {{policy_name}}`; if the same police rate and burst already exist and the service-policy is attached, the execution is marked `no_change` and no config is sent.
- Rollback: T-02 with the same `interface` and `policy_name`.
- Approval: Admin for a template version already approved; Super Admin for a new version and for the first use on each device model.
- Log fields: template id, version, rendered text, pre-snapshot, post-snapshot, result, duration, requester, approver.

### T-02 REMOVE_THROTTLE
- Variables: `interface`, `policy_name`, `direction`.
- Body:
```
configure terminal
interface {{interface}}
no service-policy {{direction}} {{policy_name}}
exit
no policy-map {{policy_name}}
end
write memory
```
- Idempotency: if `show policy-map {{policy_name}}` shows no such map and no attachment, mark `no_change`.
- Rollback: T-01 using saved rate/burst from the execution log (values must be stored before T-02 runs).
- Approval: Admin.

### T-03 BLOCK_CUSTOMER_TRAFFIC (ACL, deny outbound from customer range)
- Variables: `interface`, `acl_name`, `customer_ip_range`, `direction` (default `in` = traffic entering the router from the customer side; to be confirmed per topology, OPEN-CMD-2).
- Body:
```
configure terminal
ip access-list extended {{acl_name}}
 deny ip {{customer_ip_range}} any
 permit ip any any
exit
interface {{interface}}
ip access-group {{acl_name}} {{direction}}
exit
end
write memory
```
- Idempotency: if `show ip access-lists {{acl_name}}` already matches the rendered entries and the access-group is attached, `no_change`.
- Rollback: T-04-ACL (below).
- Approval: Super Admin (blocks a whole customer).
- Warning: an ACL applied in the wrong direction can cut off the wrong traffic. Dry run must show the intended direction and the owner must confirm it before first use (OPEN-CMD-2).

### T-03R UNBLOCK_CUSTOMER_TRAFFIC (rollback of T-03)
- Variables: `interface`, `acl_name`, `direction`.
- Body:
```
configure terminal
interface {{interface}}
no ip access-group {{acl_name}} {{direction}}
exit
no ip access-list extended {{acl_name}}
end
write memory
```
- Approval: Admin.

### T-04 SHUTDOWN_INTERFACE
- Variables: `interface`.
- Body:
```
configure terminal
interface {{interface}}
shutdown
exit
end
write memory
```
- Idempotency: `show interfaces {{interface}}` shows `administratively down` → `no_change`.
- Rollback: T-05.
- Approval: Super Admin (takes the whole service offline). Dry run mandatory.

### T-05 NO_SHUTDOWN_INTERFACE
- Variables: `interface`.
- Body:
```
configure terminal
interface {{interface}}
no shutdown
exit
end
write memory
```
- Idempotency: `show interfaces {{interface}}` shows `up` or not administratively down → `no_change`.
- Rollback: T-04.
- Approval: Admin.

### T-06 REMOVE_POLICY (generic clear)
Used when the policy is lifted (purchase, renewal, manual clear). Combines T-02 and T-05 in order only if the service was shut down by AutoDS; never removes a config AutoDS did not create (checked by `policy_name` prefix `AUTODS-` and by the execution log).
- Body: execute T-02 (if throttle present), then T-05 (if shutdown present), each with its own pre- and post-snapshot.
- Rollback: re-apply the previous state from the log.
- Approval: Admin.

### T-04-ACL REMOVE_ACL (helper for T-03R, same content)
Not a separate action in the UI; part of T-03R.

## 5. Dry Run contract
- Input: template id, version, variables.
- Output: rendered text, list of commands in order, list of pre-checks (read-only show commands to run), `sent_to_device: false`.
- Dry run never opens SSH. It only renders and validates variables. A separate "Pre-check" (read-only `show`) requires the NOC role and is logged; it is not executed on production until Sandbox passes.

## 6. Sandbox requirement
- Before any new template version is approved, it must run on the sandbox mock router (phase 6) with: success path, rollback path, idempotent replay, and failure injection (SSH drop mid-way).
- Production execution is blocked until the sandbox run is recorded for that exact version (version id + sandbox execution id).

## 7. Approval matrix
| Template | Operator run | Admin run | Super Admin run | Super Admin approves new version |
|---|---|---|---|---|
| T-01 APPLY_THROTTLE | no | yes (approved version) | yes | yes |
| T-02 REMOVE_THROTTLE | no | yes | yes | yes |
| T-03 BLOCK | no | no | yes | yes |
| T-03R UNBLOCK | no | yes | yes | yes |
| T-04 SHUTDOWN | no | no | yes | yes |
| T-05 NO_SHUTDOWN | no | yes | yes | yes |
| T-06 REMOVE_POLICY | no | yes | yes | yes |

Rule: approval is recorded with the approver id and timestamp. The creator may approve their own version — no second approver is required (single-admin setups).

## 8. Execution log (mandatory fields)
`execution_id`, `template_id`, `template_version`, `device_id`, `service_id`, `variables` (validated values), `rendered_text`, `pre_snapshot`, `post_snapshot`, `commands_sent` (in order), `device_output` (truncated to 64 KB, secrets masked), `result` (`succeeded|failed|no_change|rolled_back`), `error`, `requested_by`, `approved_by`, `started_at`, `finished_at`, `duration_ms`, `idempotency_key`.

## 9. Failure handling
- SSH connect failure: retry per backoff (see 08); status `failed`; no partial rollback is attempted automatically; alert admin.
- Command error on device (`% Invalid input`, `% Incomplete command`): stop, do not continue; mark `failed`; capture output; alert.
- Post-check failure (policy not visible in `show policy-map`): mark `failed`; service status `action_failed`.
- Never retry a command that has partially succeeded without re-running the idempotency check first.

## 10. Open items
- OPEN-CMD-1: executor library and SSH method (decide in Phase 4).
- OPEN-CMD-2: direction of customer traffic on each interface (in/out) — needed before T-03 first use.
- OPEN-CMD-3: whether `police` is supported on the target platform/license level (IOS vs. IOS-XE feature set) — verify in Sandbox.
- OPEN-CMD-4: Device model list (Q-02).
