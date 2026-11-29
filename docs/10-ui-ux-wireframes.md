# 10 - UI/UX Wireframes (complete text design)

Status: COMPLETE as text wireframes and interaction specification. Visual mockups are a Phase 1 deliverable after owner approval. Nothing here changes any live system.

## 1. Stack and global rules
- React 18, Vite, TypeScript, TailwindCSS, TanStack Query, React Router, ECharts (charts), react-i18next (FA/EN), PWA (service worker, manifest, offline shell only; no offline data writes).
- Themes: light and dark; default follows OS, user can override.
- Languages: Persian (fa, RTL) and English (en, LTR). Language of the panel is per-user. Language of the WHMCS module is separate (05 §10).
- Numerals: Persian digits when `fa`, Latin digits when `en`, configurable.
- Dates: Jalali (fa) and Gregorian (en), both stored in UTC; displayed in the admin's timezone (default `Asia/Tehran`).
- Responsive breakpoints: mobile < 640 px, tablet 640–1024 px, desktop ≥ 1024 px. Sidebar collapses to bottom-sheet menu on mobile.
- Tables: sticky header, column chooser, server-side pagination (cursor), CSV/XLSX export button (permission `reports.export`).
- Every destructive action has a confirm dialog with: target, action, reason field, and re-auth prompt where 09 §4 requires it.
- Empty states, loading skeletons, error banners with `request_id`.
- Accessibility: WCAG 2.1 AA contrast; keyboard navigation; focus rings; ARIA labels in both languages.
- Session timeout warning 2 min before logout.

## 2. Global layout
```
+-----------------------------------------------------------------------+
| [Logo] AutoDS         [Search: public_id / IP / UUID / WHMCS id]  [Lang] [Theme] [Notifications 3] [Avatar▾] |
+--------------+--------------------------------------------------------+
| Dashboard    |  (page content)                                         |
| Services     |                                                        |
| Reports      |                                                        |
| Analyzer     |                                                        |
| Templates    |                                                        |
| Policies     |                                                        |
| NfSen        |                                                        |
| Devices      |                                                        |
| Admins       |                                                        |
| Settings     |                                                        |
| Audit/System |                                                        |
+--------------+--------------------------------------------------------+
| Status bar: API ●  Redis ●  MariaDB ●  Celery ●  Queue: 0  Last sync 10:55 |
+-----------------------------------------------------------------------+
```
- Menu items hidden when the user lacks the read permission for that page (09 §2).
- Status bar: green/amber/red dots from `/api/v1/health`; click opens dependency details (Super Admin, Admin, Auditor).
- Global search returns grouped results (services, devices, templates) and respects permissions.

## 3. Pages

### 3.1 Login (`/login`)
- Fields: username, password. Submit.
- Step 2 (if 2FA enabled): 6-digit TOTP field, auto-advance, paste support. "Use recovery code" link.
- Errors: "Invalid credentials" (generic). Lockout: "Too many attempts. Try again in N minutes."
- First login after bootstrap: forced TOTP enrolment (QR code + manual secret + 10 recovery codes shown once, with "I saved them" checkbox).
- Language switch on this page (FA/EN).

### 3.2 Dashboard (`/`)
- Row 1 KPI cards: Active services, Near-quota (≥ 80%), Throttled, Blocked, Shutdown, Failed jobs (24 h), Queue depth.
- Row 2 left: live usage chart (last 60 min, 5-min buckets, total in + out across all services, via WebSocket channel `dashboard`). Row 2 right: Collector health per NfSen source (green/amber/red with last file age).
- Row 3 left: Top 10 consumers (current period, % of quota, bar). Row 3 right: Low consumers (bottom 10, active services only).
- Row 4: Service status pie (pending/active/suspended/terminated/action_failed) and recent alerts list (last 20, with acknowledge button, permission `usage.read`).
- Refresh: live via WebSocket; falls back to 60 s polling.
- Mobile: KPI cards 2 per row; charts full width; tables switch to card list.

### 3.3 Services list (`/services`)
- Search box: public ID (`ADS-SRV-`), UUID, IP (IPv4/IPv6 or CIDR contains), client name/email, WHMCS service id, iLO IP (only if `services.sensitive.read`).
- Filters: status, customer group, service profile, NfSen source, quota % band (0–49, 50–79, 80–89, 90–99, 100+), restriction state, incomplete data flag.
- Table columns: Public ID, Client, Package, Status, Quota, Used %, Remaining, Restriction, Last update, Actions (⋯).
- Row actions: View, Sync, Suspend, Unsuspend (permission-based; destructive ones require re-auth).
- Bulk actions (Super Admin only, max 100 rows): export selected, apply approved non-destructive policy (requires approval record).
- Empty state: "No services yet. Services are created from WHMCS." with link to 05 setup guide.

### 3.4 Service detail (`/services/:uuid`)
Header: public ID (copy button), status badge, client (link to WHMCS client page), package, period (start → end), next due date.
Tabs:
1. **Overview**: quota card (quota, used, remaining, used % bar with thresholds at 50/80/90/95/100), restriction card (current action, since, approval id), data quality card (incomplete buckets count, last collected).
2. **Usage**: period selector; chart hourly/daily/monthly; in/out split; table of daily values with export. Button "Add correction" (permission `usage.correct`): modal with delta bytes (signed), reason (≥ 10 chars), confirm.
3. **Network**: interfaces (ifname, ifindex, vlan, device link), IP ranges (CIDR list), NfSen source link, last 20 collected buckets status.
4. **Hardware** (`services.sensitive.read` for iLO): model, CPU, RAM, disk, iLO IP (masked to last octet unless reveal with re-auth).
5. **Policy & actions**: current policy resolution (user > group > profile > global, with source shown), pending/approved/executed actions, buttons: Request throttle, Request block, Request shutdown, Lift restrictions (each opens confirm with approval hint).
6. **Commands**: execution list (template, version, result, requested_by, approved_by, time). Click opens log drawer (rendered text, pre/post snapshot, output). Hidden for Billing Viewer and clients.
7. **Alerts**: threshold alerts with triggered time and acknowledgement.
8. **History**: service status history, identifier history (public ID closed on terminate), WHMCS sync log, audit entries (filtered).

### 3.5 Reports (`/reports`)
- Left filter panel: date range (presets: today, 7 d, 30 d, this month, last month, custom), customer group, service profile, NfSen source, package, restriction state, direction (in/out/total).
- Report tabs:
  - Traffic summary (totals per group/day; stacked bar in/out).
  - Top consumers (N = 10/25/50/100).
  - Low consumers.
  - Near-quota list (threshold selectable 50/80/90/95).
  - Restricted list (throttled/blocked/shutdown with since and approval).
  - By IP range (aggregated per CIDR).
  - Peaks (hour-of-day × day heatmap).
- Export: CSV, XLSX (with header row, Persian headers when fa), PDF (A4 landscape, page numbers, generated server-side). Export runs as operation; shows progress and download link.
- Report footer: generation time, filter summary, data completeness (% of buckets complete).

### 3.6 Analyzer (`/analyzer`)
- Purpose: deep dive into one or more services over a time window.
- Controls: service multi-select (max 10), range (today, 7 d, 30 d, month, custom), granularity (1 min, 5 min, 1 h, 1 d), direction (in/out/total), compare-to-previous-period toggle.
- Output:
  - Line chart (zoomable, brush selection).
  - Statistics table: mean, max, min, p50, p90, p95, p99 (Mbps), total bytes, peak time.
  - Peak-hour heatmap (day × hour).
  - Gap markers on chart (incomplete buckets shown hatched).
- Export chart as PNG and data as CSV.
- Mobile: single chart with service picker; stats collapse into accordion.

### 3.7 Command Templates (`/templates`)
- List: name, device type, purpose, active version, status (draft/approved/retired), last executed, owner. Filter by status.
- Template detail:
  - Header: name, device type (generic Cisco IOS), purpose, rollback template link.
  - Variables panel: name, type, validation rule (read-only text), example.
  - Editor (left): body with `{{var}}` highlighting; forbidden keyword warnings inline (06 §1). Editing creates a new draft version; the previous approved version stays active.
  - Preview (right): rendered text using sample values (dry-run only, no device contact), with `sent_to_device: false` badge.
  - Versions list: version, status, author, approver, approved_at, sandbox record id.
  - Buttons: Save draft (templates.write), Run dry run (templates.dry_run), Request approval (templates.write), Approve (templates.approve; requires sandbox record and re-auth; cannot be self), Retire.
- Execution history: table of executions for this template (filters: device, result). Row opens log drawer.
- Pre-check panel (read-only `show` commands) with permission `templates.dry_run` and device selector; clearly labelled "read-only".
- Safety banner on every execute screen: "This runs on a real device. Dry run first." Execute button disabled until dry run exists for the same variables hash.

### 3.8 Policies (`/policies`)
- Tabs: Global default, Service profiles, Customer groups, User overrides.
- Each policy row: name, action (throttle/block_internet/shutdown_interface/custom), template version, trigger (quota %, non-renewal, manual), status.
- Resolution viewer: enter a service, see which policy applies and why (priority chain user > group > profile > global).
- Create/edit form: action select, template version select (approved only), parameters (rate_bps, burst_bytes, direction) with validation; preview of rendered command (dry run).
- Warnings: changing a policy affects future triggers only; running restrictions are not changed automatically (shows "apply to active services" button with approval).

### 3.9 NfSen Sources (`/nfsen`)
- Table: name, collector host, port, flow version (v9/IPFIX/v5 with v5 badge "optional"), data root, last file age, status (ok/degraded/down), services attached count.
- Detail: health history chart (last 24 h), gap windows list, recovery jobs with status, config fields (rotation seconds, timezone check result, sampling rate).
- Actions: Add source, Edit, Run health check (immediate), Disable (blocked if attached services are active; shows list).
- Add-source form validation: collector port 1–65535, flow version enum, data root path must be absolute and read-only mount (checked by wrapper health check).

### 3.10 Devices (`/devices`)
- Table: name, mgmt IP, device type, IOS version (or "unknown"), interfaces count, credential status (set/not set, never the value), last reachability check, breaker state.
- Detail: interface list (ifname, ifindex, description, linked service), recent executions.
- Add/edit: super admin only; credentials write-only fields; "Test connection" runs read-only `show version` after re-auth.

### 3.11 Admins and Roles (`/admins`)
- Admins table: username, full name, roles, 2FA status (enabled/not), last login, status (active/disabled).
- Roles table: role name, permission count, users count; read-only matrix view (09).
- Create admin: username, name, email, role, force password change; sends one-time link.
- Actions: disable (Super Admin only; blocked for last Super Admin), reset password, reset 2FA (requires re-auth; audit).
- API keys sub-tab (Super Admin): key id, name, scopes (chips), IP allowlist, created_by, last used, status; actions create (shows secret once with copy button), rotate, revoke.

### 3.12 Settings (`/settings`)
Tabs:
- **General**: system name, public base URL (`https://autods.mirrorservice.ir`), default timezone, default language, default currency (not used in v1).
- **Security**: session timeouts, lockout thresholds, 2FA policy by role, IP allowlist for admin panel (optional).
- **Notifications**: SMTP (host, port, TLS, from), SMS provider (name, sender id; secret write-only), Telegram/webhook (URL write-only), test send buttons.
- **Alert thresholds**: 50/80/90/95/100 with enable switch and channel mapping.
- **WHMCS connection**: base URL of WHMCS (`https://crm.mirrorservice.ir`), API key id (secret write-only), test connection, allowed WHMCS IP list.
- **Defaults**: default non-renewal action, default quota unit, default restriction template per profile.
- **Language and display**: default language for panel users, date system.
- Every change: audit entry with before/after (secrets masked).

### 3.13 Notifications (`/notifications`)
- Inbox for in-panel alerts: type (quota, failure, collector down, approval request), severity, created_at, status (new/acknowledged/resolved), link to object.
- Approval requests appear here for Super Admin with Approve/Reject buttons (re-auth).

### 3.14 Audit log (`/audit`)
- Filters: date range, actor, action, object type, IP. Export CSV (permission `reports.export`).
- Row shows: time (UTC and local), actor, action, object link, IP, request id. Expand to see before/after diff (secrets masked).
- Read-only. No delete or edit control anywhere.

### 3.15 System log (`/system`)
- Level filter (info, warn, error), component (api, worker, beat, collector, executor, whmcs-sync), search.
- Shows recovery jobs, outbox backlog, breaker states, rate-limit hits.

### 3.16 Profile (`/me`)
- Change password, language, theme, 2FA management (enable/disable with re-auth), recovery code regeneration, active sessions list with revoke.

## 4. WHMCS widgets

### 4.1 Client Area (service page in WHMCS)
```
┌──────────────────────────────────────────────────────────┐
│ Dedicated Server Traffic           ADS-SRV-2026-000001     │
│ Period: 1 Nov 2026 → 1 Dec 2026                            │
│ Quota: 10 TB  |  Used: 3.0 TB  |  Remaining: 7.0 TB        │
│ [████████░░░░░░░░░░░░] 30.00%                              │
│ Status: Normal                                             │
│ Chart: daily usage (last 30 days)                          │
│ Last updated: 22 Nov 2026 10:55 (UTC+03:30)                │
│ Alerts: 50% reached on 15 Nov                              │
└──────────────────────────────────────────────────────────┘
```
Rules:
- Shows only the client's own service. Never shows bandwidth limits, template names, device or interface names, iLO, IP ranges of other clients, command history, or internal IDs.
- Restriction status shows plain labels: "Normal", "Limited", "Restricted", "Suspended". No technical reason text.
- Stale data: if AutoDS was unreachable, show warning "Data may be delayed".
- Language follows WHMCS client language. Layout uses WHMCS template CSS variables, RTL-aware.
- Chart data: JSON endpoint in WHMCS module, session-protected (05 §7).

### 4.2 Admin Area (service tab in WHMCS)
- Read-only panel: public ID, AutoDS status, quota, used %, last sync, queue state (pending count, oldest age), last error (masked).
- Buttons: Sync now, Open in AutoDS (link), Retry queue item.
- No network action buttons (those live in AutoDS only; 05 §5.2).

### 4.3 Addon module pages (WHMCS admin)
- Configuration (API base URL, key id, secret write-only, timeouts), Queue viewer (filter by status, retry, mark dead), Help and About pages (English and Persian).

## 5. Interaction rules (cross-cutting)
- Real-time: WebSocket channels `dashboard`, `service:{id}`, `notifications`. Channels only carry data already committed in MariaDB (02 §4).
- Optimistic updates are NOT used for any network action; the UI shows "pending" until the operation completes.
- Every async operation shows: status chip (pending/running/succeeded/failed), operation id, and a "View logs" link.
- Errors map to 04 §6 codes; user sees translated message plus request_id.

## 6. Test hooks (linked to 11)
- `data-testid` on every interactive element, names listed in 11 §5.
- Snapshot tests for RTL and LTR layouts at 3 breakpoints.

## 7. Open items
- OPEN-UI-1: owner approval of menu structure and default language (fa).
- OPEN-UI-2: Jalali calendar library choice (decide in Phase 1).
- OPEN-UI-3: chart threshold colours (decide with brand).
