# AutoDS Traffic — WHMCS Module

Version 1.0.0 — for WHMCS 8.13.1 and AutoDS.

Connects WHMCS to AutoDS for dedicated-server traffic provisioning: when a
customer orders (and pays for) a product that uses this module, WHMCS
registers the service in AutoDS; suspension, unsuspension, termination,
renewal and package changes are all mapped to the AutoDS API. The client
area and the admin area embed the AutoDS panel itself in an iframe with
single sign-on — the customer and the admin never log in a second time.

## Installation

1. Copy the `modules/` folder from this package into your WHMCS
   installation root, so these files end up at:
   - `modules/servers/autods_traffic/autods_traffic.php`
   - `modules/servers/autods_traffic/hooks.php`
   - `modules/servers/autods_traffic/lib/*.php`
   - `modules/servers/autods_traffic/templates/*.tpl`
   - `modules/addons/autods_addon/autods_addon.php`
   - `modules/addons/autods_addon/templates/*.php`
2. In WHMCS, create a server (Setup → Products/Services → Servers):
   - **Type:** AutoDS Traffic
   - **Hostname:** your AutoDS API host
   - **Port:** 443 (or your API port), tick **Secure** for HTTPS
   - **Username:** API user (as configured on the AutoDS side)
   - **Password:** the API secret — used as the HMAC-SHA256 key for every
     API call and for signing the SSO tokens. It is stored by WHMCS
     (encrypted) and never logged, never put in a URL, and never shown to
     clients.
   - **Access Hash:** optional path prefix for the API base path.
3. Create or edit a product and select **AutoDS Traffic** as the module
   (Setup → Products/Services → Products/Services → Module Settings),
   attached to the server above.
4. Fill in the product's module settings (see Settings reference below).
   The **Panel URL** is required for the iframe/SSO to work — see
   "Panel domain — keep the two settings in sync" below.
5. Activate the addon (Setup → Addon Modules → **AutoDS Traffic Addon**)
   for the admin queue viewer, help/about pages and the admin panel page.
6. Use **Test Connection** on the product's Module Settings page: it calls
   `GET /whmcs/ping` and reports success, or a clear error.

**Fail closed:** a failed API call returns an error string (shown to staff)
and the action is queued in the local outbox for the daily cron flush —
nothing is ever reported as done while AutoDS has not confirmed it.

## Settings reference

### Server module — product ConfigOptions

| Option | What it is |
|---|---|
| Monthly Quota (GB) | Monthly traffic quota in GB (default 100) |
| Physical Interface | Router physical interface, e.g. `GigabitEthernet0/0/1` |
| VLAN ID | Customer VLAN id |
| IP Range | Assigned IP range (CIDR) |
| NfSen Source | NfSen source name |
| Server Model | Physical server model |
| CPU Cores | Dedicated CPU cores |
| RAM (GB) | Dedicated RAM in GB |
| Disk (GB) | Dedicated disk in GB |
| iLO IP | iLO address (server-side only, never shown to clients) |
| **Panel URL** | AutoDS panel base URL for the client-area iframe and SSO, e.g. `{panel_url}` (no trailing slash, no `#/services` part). Leave empty to derive it from the server hostname. |

> **The ConfigOptions above are product metadata only.** They describe the
> product in WHMCS; except for the Panel URL (used for the iframe/SSO
> links) they are **NOT applied at create time** — see "Identifier-only
> creation" below.

### Addon settings

| Field | What it is |
|---|---|
| Panel URL | Same panel base URL as above, for the admin panel page (`action=panel`). Leave empty to derive it from the first active AutoDS server record. |

## Panel domain — keep the two settings in sync

The AutoDS panel domain is configurable in **both** places, and the two
values **must match**:

1. **In AutoDS itself:** Settings → Site (SiteSettings singleton,
   admin-only) — the panel domain / base URL, e.g.
   `https://panel.example.com` (or the demo `https://rzatkv.github.io/AutoDS/`).
   AutoDS builds the password-reset links it sends from this value.
2. **In this WHMCS module:** the **Panel URL** setting (product
   ConfigOptions, and the addon's Panel URL field). The iframe `src` and
   the SSO redirect are built from this value:
   `{panel_url}/#/services?sso=<token>`

If the two differ, SSO/iframe links break (the iframe loads the wrong
origin, or the token is verified against a different panel URL than the
one the user landed on). Set both to the same value whenever the panel
domain changes — the panel domain is changeable from Settings on the
AutoDS side, and the module side follows it via its own Panel URL setting.

## Identifier-only creation — creation is NOT automatic

> **ساخت اتوماتیک نیست — فقط شناسه ساخته می‌شود.** At creation time
> (`CreateAccount`) WHMCS sends **only** these three identity fields to
> AutoDS, so AutoDS can create the identifier (public id) for the service:
>
> - `whmcs_service_id`
> - `whmcs_client_id`
> - `customer.display_name`
>
> It does **NOT** send quota, physical interface, VLAN, IP range, NfSen
> source, hardware (server model / CPU / RAM / disk / iLO), customer group
> or any legal-entity data at create time. **The admin enters the rest
> later in the AutoDS panel** — router/source, quota, actions and group.
> The WHMCS product ConfigOptions for quota/interface/VLAN etc. remain
> product metadata and are NOT applied at create time.
>
> The admin "Sync now" button is the explicit exception: it pushes the
> current WHMCS ConfigOptions to AutoDS as a full sync payload — use it
> only after the service has been completed in the panel.

## What it does

| WHMCS event | AutoDS action |
|---|---|
| Order paid / service created (`CreateAccount`) | Registers the service identity only (see above) |
| Invoice overdue (`SuspendAccount`) | Suspends the service |
| Overdue invoice paid (`UnsuspendAccount`) | Unsuspends the service |
| Service cancelled (`TerminateAccount`) | Closes the public id, archives the service (interface clean-up only via an approved Command Template in AutoDS) |
| Invoice paid for a renewal (`Renew`) | Advances the period, clears restrictions |
| Package change (`ChangePackage`) | Updates quota / policy / command parameters |
| Admin → "Sync now" button | Full sync of the current WHMCS ConfigOptions |
| Admin → "Reset monthly quota" button | Resets the monthly quota |
| Admin → "Dry-run preview" button | Dry-run with an approved template version (enqueued) |
| Admin → "Retry queue item" button | Retries failed outbox rows + flushes due rows |
| Invoice paid (`InvoicePaid` hook) | Enqueues a `renew` event for the service |
| Service edited (`ServiceEdit` hook) | Enqueues a `change_package` event |
| Daily cron (`DailyCronJob` hook) | Flushes due outbox rows (exponential backoff, max 6 attempts) |

If AutoDS is unreachable, the action fails **and** the event is queued in
the local outbox table (`tblautods_outbox`, created on addon activation;
kept on deactivation). Every request carries a deterministic
Idempotency-Key (action + service id + payload hash), so no action can
run twice — a retried event is deduplicated by AutoDS.

## SSO / iframe UI

The beautiful UI is the AutoDS panel itself, embedded in an iframe. The
WHMCS-side wrapper is styled to match it (magenta → violet gradient bar,
rounded glass card).

- **Client area:** the service overview tab is replaced by
  `templates/panel.tpl` — an iframe of `{panel_url}/#/services?sso=<token>`
  with an "open in a new tab" link using the same signed URL. If no panel
  URL can be resolved, the legacy native usage table
  (`templates/overview.tpl`) is used instead.
- **Admin area:** the addon page `action=panel` (with `&serviceid=N`)
  embeds the same panel for staff; without a service id it shows a small
  service-ID picker.
- **Native SSO buttons:** the module implements
  `autods_traffic_ServiceSingleSignOn` ("Login to AutoDS") and
  `autods_traffic_AdminSingleSignOn` ("Login to AutoDS as Admin"). Both
  redirect to the signed panel URL. If no signed URL can be built (panel
  URL / secret missing), they fall back to the plain panel URL (login
  page) and log the reason.

### SSO token contract

Agreed with the AutoDS backend (verify endpoint
`POST /api/v1/whmcs/sso`):

```
token = base64url(JSON {cid, sid, exp}) "." lowercase-hex HMAC-SHA256(secret, payload_base64url)
```

| Field | Meaning |
|---|---|
| `cid` | WHMCS client id (`0` = admin session, no client bound) |
| `sid` | WHMCS service id |
| `exp` | Unix timestamp, now + 300 seconds (5 minutes) |

- The secret is the module's API secret from the WHMCS server record —
  the **same secret** as the HMAC API auth (`AutodsClient`). It is used
  only as the HMAC key; it is never logged, never embedded in the page,
  and never sent except inside the token signature (which cannot be
  reversed to recover the secret).
- Iframe / redirect URL: `{panel_url}/#/services?sso=<token>` where
  `{panel_url}` is the module's Panel URL setting (see above).
- The token is minted server-side at page-render time, so its 5-minute
  lifetime only has to cover the redirect/iframe load, not the session —
  the backend opens the panel session after verifying the token.
- The admin SSO token uses `cid = 0`; the backend treats `cid = 0` as an
  admin SSO at `POST /api/v1/whmcs/sso`.

### API authentication (HMAC)

Every API request carries:

- `X-AutoDS-Timestamp` — seconds since epoch
- `X-AutoDS-Nonce` — 32 hex chars, unique per request
- `X-AutoDS-Signature` — `HMAC-SHA256(secret, METHOD|path|timestamp|nonce|sha256(body))`
- `Idempotency-Key` — deterministic per action + service (+ payload hash)

Body is always JSON over TLS (certificate verified). Secrets are never
part of the body or the URL. All log output goes through `lib/Redact.php`
(emails, long digit runs, passwords, tokens and national IDs are masked).

## Layout

| Layer | Files | Responsibility |
|---|---|---|
| Controller | `autods_traffic.php` | WHMCS entry points: lifecycle handlers, `ConfigOptions`, `TestConnection`, `ClientArea` (iframe), SSO functions, admin/client buttons |
| Model | `lib/AutodsClient.php` | HTTP only: HMAC signing, TLS verified, idempotency keys |
| Model | `lib/Mapper.php` | WHMCS `$params` → AutoDS payload (create is identity-only) |
| Model | `lib/Outbox.php` | Durable local queue (`tblautods_outbox`) + flush with backoff |
| Model | `lib/Redact.php` | Masking for logs / errors / UI |
| Model | `lib/SsoToken.php` | SSO token minting + panel-URL resolution |
| Hooks | `hooks.php` | React-only hooks: enqueue outbox events, daily cron flush |
| View | `templates/panel.tpl` | Client-area iframe wrapper (Smarty) |
| View | `templates/overview.tpl` | Legacy native usage table (fallback) |
| View | `templates/error.tpl` | Client-area error fallback |
| Addon | `modules/addons/autods_addon/` | Admin addon: queue viewer, admin iframe panel page, help, about |

## Requirements

- WHMCS 8.x (server module API v1.1).
- PHP with the cURL extension.
- A reachable AutoDS instance (API + panel) and the module API secret.
- The AutoDS backend must accept the identity-only create payload and
  must implement `POST /api/v1/whmcs/sso` per the token contract above.

## Files

- `modules/servers/autods_traffic/autods_traffic.php` — the module.
- `modules/servers/autods_traffic/hooks.php` — hooks (outbox enqueue + cron flush).
- `modules/servers/autods_traffic/lib/AutodsClient.php` — API client.
- `modules/servers/autods_traffic/lib/Mapper.php` — payload mapping.
- `modules/servers/autods_traffic/lib/Outbox.php` — local queue.
- `modules/servers/autods_traffic/lib/Redact.php` — log masking.
- `modules/servers/autods_traffic/lib/SsoToken.php` — SSO tokens.
- `modules/servers/autods_traffic/templates/panel.tpl` — client iframe.
- `modules/servers/autods_traffic/templates/overview.tpl` — fallback table.
- `modules/servers/autods_traffic/templates/error.tpl` — error fallback.
- `modules/addons/autods_addon/autods_addon.php` — admin addon.
- `modules/addons/autods_addon/templates/queue.php` — outbox viewer.
- `modules/addons/autods_addon/templates/panel.php` — admin iframe.
- `modules/addons/autods_addon/templates/help.php` — admin help.
- `modules/addons/autods_addon/templates/about.php` — about.

## Changes vs the backend import source

This distributable copy is built from `whmcs-module/` (the backend's
import source, left untouched) with these deliberate changes:

1. **Identity-only create** — `lib/Mapper.php`: the `create` payload now
   carries only `whmcs_service_id`, `whmcs_client_id` and
   `customer.display_name` (owner rule, 2026-11-29). `sync` still sends
   the full payload (explicit admin action).
2. **SSO / iframe UI (new)** — `lib/SsoToken.php`,
   `templates/panel.tpl`, `templates/panel.php` (addon), the
   `ServiceSingleSignOn` / `AdminSingleSignOn` functions and the
   iframe-first `ClientArea` in `autods_traffic.php`, plus the
   `Panel URL` config option (server module) and addon field.
3. **Bug fix** — `lib/AutodsClient.php`: the import source calls
   `AutodsClient::idempotencyKey()` but never defines it (fatal error on
   every module action). The method is defined here with the same
   algorithm as `AutodsOutbox::keyFor()`; keep the two in sync.
4. **Help text** — `templates/help.php`: documents the identifier-only
   rule and SSO; one garbled bullet in the source (" wpływ امنیتی") was
   corrected to "نکته امنیتی".
5. **Bug fix** — `autods_addon.php`: the import source's `activate()`
   required `__DIR__ . "/../servers/..."`, which resolves to the
   nonexistent `modules/addons/servers/` (activation would fatal). Fixed
   to `"/../../servers/..."` (`modules/servers/`).

## Troubleshooting

| Symptom | Likely cause / fix |
|---|---|
| `Test Connection` fails | Wrong hostname/port/secret, or AutoDS unreachable from the WHMCS server. Check the server record; `GET /whmcs/ping` must answer. |
| Client area shows the old usage table instead of the panel | No Panel URL resolved: set the product's **Panel URL** (or make sure the server record has a hostname). |
| Iframe is blank / refuses to load | Panel URL wrong or unreachable from the client's browser; or the AutoDS panel sends `X-Frame-Options: DENY` / a CSP `frame-ancestors` that excludes the WHMCS origin — the panel must allow framing from WHMCS. Check the "open in a new tab" link: if that works, it is a framing policy issue. |
| SSO redirect lands on the panel login page | Token expired (>5 min between render and load — reload the page) or the backend rejected it (wrong secret, or `POST /api/v1/whmcs/sso` not implemented / mismatched contract). Check the module log (`Utilities → Logs → Module Log`, redacted). |
| Panel loads but shows the wrong service / no service | The panel URL in the module does not match the panel domain in AutoDS Settings → Site — set both to the same value (see "Panel domain" above). |
| Actions fail with "AutoDS action failed" | See the outbox in the addon (Queue tab): the event is queued and retried by the daily cron; use "Retry queue item" on the service to retry now. |
| Queue rows stuck in `dead` | 6 attempts exhausted (exponential backoff 1–30 min). Fix the underlying cause, then use "Retry queue item" to revive them. |
| `Call to undefined method AutodsClient::idempotencyKey()` | You are running the old import-source copy, not this distributable — copy `modules/` from this package. |

## Honest caveat — not tested against a real WHMCS

This module was **not** tested against a real WHMCS installation: there
is no WHMCS in the VM. Function names, signatures and return contracts
follow the official WHMCS provisioning-module documentation (including
`ServiceSingleSignOn` / `AdminSingleSignOn` returning
`["redirectTo" => $url]`), and every PHP file was balance-checked, but the install flow, the iframe rendering inside a real
WHMCS theme, and the SSO handshake against the live AutoDS backend still
need a first run on a real WHMCS before production use. The PHP lint
status: `php -l` was unavailable in the VM (no PHP binary), so every PHP
file was verified with a manual brace/paren/bracket balance check instead
— same caveat as the LicenseManagerPro modules.

## Updates

### 2026-11-30 combined round (backend)
- No WHMCS-facing endpoint contract changed: the module only calls
  `/whmcs/*` (create/suspend/unsuspend/terminate/change-package/renew/
  sync/reset-quota/dry-run/sso/usage), and none of those routes, fields
  or HMAC signing changed in this round.
- New service field `origin` (`whmcs` | `manual`): services created
  through WHMCS keep `origin: "whmcs"` (the field defaults to `whmcs`;
  `manual` is only set by the panel's admin service-create endpoint).
  The module does not need to send or read it.
- New backend systems in this round (roles, stored languages, Telegram/
  SMS/webhook/social-login/captcha settings, per-admin theme preferences,
  connected accounts, sent-notification log, activity history, shell
  templates per device model/action, policy scopes) are panel-only and do
  not affect the WHMCS module.
- Still not tested against a real WHMCS (none in the VM); PHP files
  balance-checked only (no PHP binary in the VM, so `php -l` was not run).

New versions of this module are published with AutoDS releases.
