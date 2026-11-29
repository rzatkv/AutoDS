# 05 - WHMCS Integration (design, verified against WHMCS 8.13.1 sources)

Status: **Complete (design)**. Function names, signatures, return contract, hook names, hook parameters, module parameters and billing-cycle rules are verified against the official WHMCS sources listed in `vendor/whmcs-reference/SOURCES.md` (S1–S10). The installed WHMCS core and bundled modules are ionCube-encoded, so their code could not be read locally; verification relies on the official sources. Items that cannot be settled from those sources are listed in §10 and in `13-open-questions.md`. No WHMCS file or database was changed.

## 1. Verified facts about this install (read-only, 2026-11-22)

| Item | Value | Source |
|---|---|---|
| WHMCS version | 8.13.1-release.1 | `tblconfiguration.Version` |
| System URL | https://crm.mirrorservice.ir/ | `tblconfiguration.SystemURL` |
| Products / servers / client groups / custom fields / services / clients | 0 / 0 / 0 / 0 / 0 / 1 | `SELECT COUNT(*)` |
| Server modules folder | 24 entries, no AutoDS module | `modules/servers/` |
| Core encoding | `includes/*.php` and bundled server modules are ionCube-encoded (`//ICB0` header) | file header |

Columns confirmed with `information_schema.columns`:
- `tblhosting`: `id`, `userid`, `orderid`, `packageid`, `server`, `regdate`, `domain`, `paymentmethod`, `qty`, `firstpaymentamount`, `amount`, `billingcycle`, `nextduedate`, `nextinvoicedate`, `termination_date`, `completed_date`, `domainstatus`, `username`, `password`, `notes`, `subscriptionid`, `promoid`, `overideautosuspend`, `overidesuspenduntil`, `dedicatedip`, `assignedips`, `ns1`, `ns2`, `diskusage`, `disklimit`, `bwusage`, `bwlimit`, `lastupdate`, `created_at`, `updated_at`.
- `tblclients`: `id`, `uuid`, `firstname`, `lastname`, `companyname`, `email`, `address1`, `address2`, `city`, `state`, `postcode`, `country`, `phonenumber`, `tax_id`, `groupid`, `status`, `language`, `datecreated`, `created_at`, `updated_at`.
- `tblproducts`: `id`, `type`, `gid`, `name`, `servertype`, `servergroup`, `configoption1..24`, `paytype`, `autosetup`, `retired`.
- `tblclientgroups`: `id`, `groupname`, `groupcolour`, `discountpercent`.
- `tblcustomfields`: `id`, `type`, `relid`, `fieldname`, `fieldtype`, `description`, `fieldoptions`, `regexpr`, `adminonly`, `required`, `showorder`, `showinvoice`, `sortorder`.
- `tblhostingconfigoptions`: `id`, `relid`, `configid`, `optionid`, `qty`.

**Important:** `tblclients` has `companyname` and `tax_id` but **no** national ID, economic code, company registration number or separate representative field. These must come from custom fields (see §11).

## 2. Module layout
```
modules/servers/autods_traffic/
  autods_traffic.php          provisioning functions (§3)
  hooks.php                   hook registrations (§4)
  lib/AutodsClient.php        HTTPS + HMAC + Idempotency-Key client (no secrets in logs)
  lib/Outbox.php              local queue tblautods_outbox (§6)
  lib/Mapper.php              WHMCS params -> AutoDS payload (§7)
  lib/Redact.php              masks email, mobile, national ID, economic code, tax ID in logs
  templates/clientarea.tpl    Client Area overview
  templates/admin_tab.tpl     admin services tab
  lang/english.php, lang/persian.php
modules/addons/autods_addon/
  autods_addon.php            addon: config, queue viewer, help, about
```
Naming rule (from the WHMCS sample): module folder `autods_traffic` (lowercase, letters and digits, starts with a letter); every function name starts with `autods_traffic_`.

## 3. Provisioning module functions (verified)

### 3.1 Signatures and return contract
Verified from S1 (official sample module) and S2 (core functions):

| Function | Signature (verified form) | Return on success | Return on failure |
|---|---|---|---|
| `autods_traffic_MetaData()` | `(): array` | array with `DisplayName`, `APIVersion` ('1.1'), `RequiresServer` (true), `DefaultNonSSLPort`, `DefaultSSLPort`, `ServiceSingleSignOnLabel`, `AdminSingleSignOnLabel` | n/a |
| `autods_traffic_ConfigOptions()` | `(): array` (no `$params`) | array of config option definitions (types text, password, yesno, dropdown, radio, textarea; max 24) | n/a |
| `autods_traffic_CreateAccount(array $params)` | `: string` | the string **`success`** | any other string = error message shown to staff |
| `autods_traffic_SuspendAccount(array $params)` | `: string` | `success` | error string |
| `autods_traffic_UnsuspendAccount(array $params)` | `: string` | `success` | error string |
| `autods_traffic_TerminateAccount(array $params)` | `: string` | `success` | error string |
| `autods_traffic_ChangePackage(array $params)` | `: string` | `success` | error string |
| `autods_traffic_Renew(array $params)` | `: string` | `success` | error string |
| `autods_traffic_ChangePassword(array $params)` | `: string` | `success` | error string (not used by AutoDS; see §3.3) |
| `autods_traffic_TestConnection(array $params)` | `: array` | `['success' => true, 'error' => '']` | `['success' => false, 'error' => '<message>']` |
| `autods_traffic_AdminCustomButtonArray()` | `(): array` | map of label => function name | n/a |
| `autods_traffic_ClientAreaCustomButtonArray()` | `(): array` | map of label => function name | n/a |
| `autods_traffic_ClientArea(array $params)` | `: array` | `['tabOverviewReplacementTemplate' => 'templates/overview.tpl', 'templateVariables' => [...]]` | same keys with `error.tpl` and `usefulErrorHelper` |
| `autods_traffic_AdminServicesTabFields(array $params)` | `: array` | map of label => value (may include HTML for editable fields) | `array()` (no extra fields) |
| `autods_traffic_AdminServicesTabFieldsSave(array $params)` | `: void` | none | errors logged only |
| `autods_traffic_ServiceSingleSignOn(array $params)` | `: array` | `['success' => true, 'redirectTo' => $url]` | `['success' => false, 'errorMsg' => $msg]` |
| `autods_traffic_AdminSingleSignOn(array $params)` | `: array` | `['success' => true, 'redirectTo' => $url]` | `['success' => false, 'errorMsg' => $msg]` |

Rules for every string-return function (verified in S1 and S2):
- Return exactly `'success'` only when the remote action is confirmed. S2: CreateAccount moves the service to Active and sends the welcome email. The sample comment explicitly warns not to report success before the remote system confirms the account.
- On any exception: `logModuleCall(...)` and return `$e->getMessage()`. The message must be user-understandable (shown to staff). It must never contain a secret, an API key or a customer's personal data (§9).

### 3.2 Parameters delivered to every function (verified, S3)
Every function except `ConfigOptions` receives `$params`.

| Key | Meaning / WHMCS source |
|---|---|
| `serviceid` | `tblhosting.id` |
| `userid` | `tblhosting.userid` (owner client id) |
| `pid` | `tblhosting.packageid` |
| `serverid` | `tblhosting.server` (`tblservers.id`) |
| `domain` | `tblhosting.domain` |
| `username`, `password` | `tblhosting.username`, `tblhosting.password` |
| `producttype` | `server`, `hostingaccount`, `reselleraccount` or `other` |
| `moduletype` | module name (`autods_traffic`) |
| `configoption1` … `configoption24` | module settings from the product's ConfigOptions |
| `clientsdetails` | array of client fields, includes `firstname`, `lastname`, `email`, `address1`, `country`, `companyname` (exact list per install, verified by key name in S3) |
| `customfields` | array keyed by custom-field name, e.g. `$params['customfields']['Company National ID']` |
| `configoptions` | array keyed by configurable-option name |
| `server`, `serverip`, `serverhostname`, `serverusername`, `serverpassword`, `serveraccesshash`, `serversecure`, `serverport` | server connection details |

Note: `clientsdetails` is documented as containing "firstname, lastname, email, address1, country, etc." (S3). The full key list is not enumerated in S3; the AutoDS mapper must read only the keys it needs and must not dump the whole array to a log.

### 3.3 Functions AutoDS does not implement
- `ChangePassword`: not defined. The service has no separate credential that AutoDS changes, and S1 says: "If your module... does not support a given function, you should not define that function."
- `LoginLink` / `ServiceSingleSignOn`: optional. Define only if a per-service AutoDS page is required for the client; default is not to define it.

### 3.4 Mapping the functions requested in the brief
| Brief name | Verified WHMCS function | Note |
|---|---|---|
| Create | `CreateAccount` | verified |
| Suspend | `SuspendAccount` | verified |
| Unsuspend | `UnsuspendAccount` | verified |
| Terminate | `TerminateAccount` | verified |
| ChangePackage | `ChangePackage` | verified |
| Renew | `Renew` | verified (S1, S2) |
| SyncService | not a WHMCS function name | **not a standard WHMCS provisioning function**. Implemented as an AutoDS-side job and an admin button (`AdminCustomButtonArray`), not as a WHMCS-called function. |
| ResetMonthlyQuota | not a WHMCS function name | **not standard**. Implemented in AutoDS (§8), not in WHMCS. |
| CustomButtonArray | not a standard name | **not found.** Official names are `AdminCustomButtonArray` and `ClientAreaCustomButtonArray`. |
| ClientArea | `ClientArea` | verified |
| AdminCustomButtonArray | `AdminCustomButtonArray` | verified |
| AdminServicesTabFields | `AdminServicesTabFields` | verified (plus `AdminServicesTabFieldsSave`) |

## 4. Hooks (verified from official hook pages S4–S8)

| Event | Hook names (verified) | Parameters (verified) | Use in AutoDS |
|---|---|---|---|
| Create | `PreModuleCreate`, `AfterModuleCreate`, `AfterModuleCreateFailed` | `params`; failed: `params`, `failureResponseMessage` | confirm creation and store `public_id` |
| Suspend | `PreModuleSuspend` (can abort via `abortcmd=true`), `AfterModuleSuspend`, `AfterModuleSuspendFailed` | `params`; failed: also `failureResponseMessage` | confirm suspension |
| Unsuspend | `PreModuleUnsuspend`, `AfterModuleUnsuspend`, `AfterModuleUnsuspendFailed` | same pattern | confirm unsuspension |
| Terminate | `PreModuleTerminate`, `AfterModuleTerminate`, `AfterModuleTerminateFailed` | same pattern | close public ID |
| ChangePackage | `PreModuleChangePackage`, `AfterModuleChangePackage`, `AfterModuleChangePackageFailed` | same pattern | enqueue quota/profile update |
| Renew | `PreModuleRenew` (verified). **No `AfterModuleRenew`** exists in the official hook index (S4). | `PreModuleRenew`: `params` | renewal is handled by the module function `Renew` (§3); no after-hook |
| InvoicePaid | `InvoicePaid` (verified, S7); also `InvoicePaidPreEmail` | `invoiceid` (int), `invoice` (`\WHMCS\Billing\Invoice`) | use only to detect a paid renewal invoice; WHMCS calls `Renew` itself (S2/S1) |
| Service edit | `PreServiceEdit`, `ServiceEdit` | `PreServiceEdit`: `serviceid`; `ServiceEdit`: `userid`, `serviceid` | enqueue PATCH when package, dates or status change |
| Service delete | `ServiceDelete` | `userid`, `clientId`, `serviceid` | close public ID |
| Recurring limit | `ServiceRecurringCompleted` | `serviceid`, `recurringinvoices` | optional |
| Cron | `DailyCronJob`, `AfterCronJob`, `PreCronJob` | **no parameters** (verified, S8) | queue flush trigger only |
| Client area nav | `ClientAreaPrimaryNavbar` (present in this install's licensing module) | menu object | optional |

Hook rules (from S5, S6, S7, S8):
- Every hook above returns "No response supported" except `PreModule*`, which may return override key/value pairs or `abortcmd=true`. AutoDS uses `PreModule*` only to observe, never to override.
- Hooks are for reaction only. Provisioning work is done by the module functions in §3.

## 5. Widgets

### 5.1 Client Area (`ClientArea`)
Returns `tabOverviewReplacementTemplate` = `templates/overview.tpl` (the module controls the full overview) with variables:
`publicId`, `periodStart`, `periodEnd`, `quotaGb`, `usedGb`, `remainingGb`, `usedPercent`, `restrictionLabel` (Normal / Limited / Restricted / Suspended), `lastUpdated`, `stale` (bool), `daily` (last 30 days).

Hidden from clients (never sent to the template): bandwidth limits, template names or bodies, iLO IP, device and interface names, IP ranges of other clients, command history, router credentials, internal AutoDS ids, any other customer's data.

Data flow: `ClientArea` calls `GET /services/{id}/usage` and `/usage/daily` on AutoDS, cached 60 s. A client may request only their own service (`tblhosting.userid` must equal the logged-in client); otherwise "not found".

Error case: `ClientArea` returns `error.tpl` with `usefulErrorHelper` (a safe message) and logs the detail with `logModuleCall`.

### 5.2 Admin Area (`AdminServicesTabFields` + `AdminCustomButtonArray`)
- `AdminServicesTabFields` returns read-only rows: public ID, AutoDS status, quota, used, used %, last sync, queue depth, oldest pending age, last error (masked).
- `AdminCustomButtonArray` returns: `Sync now` → `sync_now`, `Dry-run preview` → `dry_run_preview`, `Open in AutoDS` → `open_autods`, `Retry queue item` → `retry_queue`. Each function returns `success` or an error message (verified pattern in S1).
- Network-changing actions are **not** WHMCS buttons. They happen only in AutoDS with approval (docs/08 §5, docs/09 §5).

## 6. Synchronisation queue, retry and idempotency

### 6.1 Local queue `tblautods_outbox` (WHMCS side)
Created by the addon's activation routine (not by hand), in the WHMCS database, as an AutoDS-owned table. It is not one of WHMCS's core tables.

| Column | Type | Meaning |
|---|---|---|
| id | INT UNSIGNED AUTO_INCREMENT PK | |
| service_id | INT UNSIGNED | `tblhosting.id` |
| action | VARCHAR(32) | create, suspend, unsuspend, terminate, change_package, renew, sync, reset_quota |
| idempotency_key | VARCHAR(128) UNIQUE | e.g. `wh-10101-suspend-42` |
| payload | MEDIUMTEXT (JSON) | request body; no secrets; personal data redacted per §9 |
| status | ENUM('pending','sent','failed','dead') | |
| attempts | SMALLINT UNSIGNED | |
| next_attempt_at | DATETIME(6) | |
| last_error | VARCHAR(500) | masked |
| created_at, updated_at | DATETIME(6) | |

Indexes: `(status, next_attempt_at)`, `(service_id)`.

### 6.2 Enqueue
Each lifecycle event writes an outbox row in the same WHMCS transaction. The HTTP call is tried at once; success marks the row `sent`.

### 6.3 Retry
- Backoff: 30 s, 2 min, 10 min, 1 h, 6 h, then every 6 h.
- `dead` after 50 attempts (about 7 days); admin email on `dead`.
- Retried: network error, timeout, HTTP 5xx, 503 `dependency_unavailable`, 409 `idempotency_in_progress`, 429.
- Not retried: other 4xx. They become `failed` and are shown to the admin.

### 6.4 Ordering
Per service, rows run in `id` order with `SELECT ... FOR UPDATE SKIP LOCKED` (MariaDB 10.5 supports this). Suspend always runs before unsuspend.

### 6.5 Idempotency
Key: `wh-{whmcs_service_id}-{action}-{sequence}`. The sequence is the outbox id of the first event for that logical action, so re-enqueueing reuses the key. AutoDS keeps Idempotency-Key responses for 24 h (docs/04 §4).

### 6.6 AutoDS unreachable
- WHMCS keeps working; provisioning events queue.
- `CreateAccount`: see §8 for the decision on whether to return `success` before AutoDS confirms.
- Client Area shows cached values with a stale warning.
- When AutoDS returns, the queue flushes in order.

## 7. Data sent to AutoDS and sources

| Field | WHMCS source (verified column or param) |
|---|---|
| whmcs_service_id | `tblhosting.id` / `serviceid` |
| whmcs_client_id | `tblhosting.userid` / `userid` |
| customer_type | not in WHMCS core. Derived from a custom field (§11); default `unknown` |
| customer_group_id | `tblclients.groupid` → `tblclientgroups.id` (table empty today) |
| package | `tblproducts.name` via `tblhosting.packageid` / `producttype` |
| billing_cycle | `tblhosting.billingcycle` (verified value names, §8.2) |
| registration_date | `tblhosting.regdate` |
| next_due_date | `tblhosting.nextduedate` |
| next_invoice_date | `tblhosting.nextinvoicedate` (kept separate from due date) |
| status | `tblhosting.domainstatus` |
| termination_date | `tblhosting.termination_date` |
| monthly_quota_bytes | `configoptionN` (product setting, GB × 1024³) |
| nfsen_source_id | `configoptionN` (dropdown from AutoDS) |
| interfaces, ip_ranges, server hardware | custom fields (none exist yet, §11) |
| client name, email, phone | `tblclients.firstname`, `lastname`, `email`, `phonenumber` (phone only if the SMS feature is on) |
| company name (legal) | `tblclients.companyname` (core column, verified) |
| tax id (legal) | `tblclients.tax_id` (core column, verified; see §11 for the rule) |

Not sent: payment or card data, passwords, WHMCS API credentials, invoice details, WHMCS admin notes.

## 8. Billing cycle, period source and quota reset

### 8.1 Verified rules (S9, WHMCS 8.13 billing logic)
- A billing cycle is a **calendar period**: a month is not a fixed number of days. WHMCS computes the next due date with the PHP `date` function (adds months, not days).
- `tblhosting.nextduedate` is the date the next payment is due. Paying an invoice does **not** change the renewal date. WHMCS increments `nextduedate` forward from its **previous** value, so a late payment gains no days.
- `tblhosting.nextinvoicedate` is a separate date used to generate the next invoice (Continuous Invoice Generation).
- Billing-cycle names stored in `billingcycle` (verified in S10): `Free Account`, `One Time`, `Monthly`, `Quarterly`, `Semi-Annually`, `Annually`, `Biennially`, `Triennially`.

### 8.2 Decision: period source (closes OPEN-WHMCS-5)
- The quota period is the **service billing period**, not the calendar month.
- Period end = `tblhosting.nextduedate`. Period start = the previous due date, i.e. the date that `nextduedate` had before the last renewal. WHMCS does not store that previous value; AutoDS stores it and advances it at each renewal (`period_start` := old `period_end`).
- Monthly / Quarterly / Semi-Annually / Annually / Biennially / Triennially each advance by the matching number of calendar months. The period is therefore 1, 3, 6, 12, 24 or 36 calendar months, not a fixed number of days.
- `Free Account`, `One Time`: no recurring quota period; treated as a single fixed period.

Rule for the first period: start = `regdate`, end = `nextduedate` (verified fields).

### 8.3 Decision: quota reset scheduler (closes OPEN-WHMCS-4)
- **Decision:** AutoDS Celery Beat runs the reset, not WHMCS and not `DailyCronJob`.
- Reason (verified facts): (1) `DailyCronJob`, `AfterCronJob` and `PreCronJob` take **no parameters** and only signal that WHMCS's cron ran (S8); (2) WHMCS's cron frequency and timing are controlled by the operator and may be skipped or delayed; (3) AutoDS owns the quota data and must reset on its own schedule.
- WHMCS's role: it triggers nothing for the reset. When `nextduedate` changes on renewal, WHMCS enqueues a `renew` event; AutoDS computes the new period from that event. Beat also runs a daily check (`reset_quota_due`) that closes any period whose `period_end` has passed and is still open.
- Idempotency: key `reset-{service}-{period_start}`, enforced by the unique key on `traffic_period_usage (service_id, period_start)` (docs/03).

### 8.4 Decision: renewal path (closes OPEN-WHMCS-2 and OPEN-WHMCS-3)
- `Renew` (the module function, verified S1/S2) is the path WHMCS uses to renew. AutoDS implements it: it advances the period, clears restrictions and returns `success` only after AutoDS commits the new period.
- `InvoicePaid` (verified, S7) is **not** a renewal trigger. It is used only for reporting: when a renewal invoice is paid, WHMCS calls `Renew` through the normal flow; no separate AutoDS call is made by the hook.
- No `AfterModuleRenew` exists (S4). The design does not depend on one.

## 9. Behaviour in each case

| Case | Behaviour |
|---|---|
| **CreateAccount success** | AutoDS returns 201 with `public_id`. Module stores `public_id` and returns `success`. WHMCS moves the service to Active and sends the welcome email (S2). |
| **CreateAccount failure (4xx)** | Return the error text (no secret, no personal data). WHMCS keeps the service Pending and shows the error to staff (S2). Not retried automatically; admin fixes data and reruns. |
| **CreateAccount failure (network / 5xx / timeout)** | Queue the event (§6) with the same idempotency key. Return a clear error to staff. Decision: see §9.1 below. |
| **Suspend** | `POST /suspend`. Success: `success`. Failure: error text; WHMCS does not mark suspended (S2). |
| **Unsuspend** | `POST /unsuspend`. Same pattern. |
| **Terminate** | `POST /terminate`. AutoDS closes the public ID and archives the service; it is not deleted (docs/03). Success: `success`. |
| **ChangePackage** | `PATCH /services/{id}` with new quota and profile. Success: `success`. |
| **Renew** | `POST /renew` (period advance, restrictions cleared). Success: `success` only after AutoDS commits. |
| **AutoDS down** | Non-create actions: queue and return `success`? **No** (see §9.1). Client Area shows cached data with a stale flag. |
| **Same request repeated** | AutoDS returns the stored response with `Idempotent-Replayed: true` (docs/04 §4). The module treats it as success. |
| **Network error / timeout** | Treated as "unknown outcome": the same idempotency key is retried. Never assume the action failed or succeeded without AutoDS's answer. |

### 9.1 Decision: AutoDS unavailable during a lifecycle call
- **Problem:** WHMCS's lifecycle functions must return `success` only when the remote action is done (S2). If AutoDS is down, the module can neither confirm nor deny.
- **Decision:** the module does **not** return `success` while AutoDS is unreachable. It returns a clear error (for example, `AutoDS unavailable; will retry`) and also queues the event in `tblautods_outbox`. WHMCS then shows the error and the admin can retry. The queue retries automatically per §6.3.
- **Reason:** returning `success` while AutoDS is down would tell WHMCS that the service was suspended or created when it was not. That is the exact failure the sample warns about.
- **Trade-off (stated plainly):** during an outage, staff see errors on suspend and create, instead of silent success. This is the safer choice for a system that controls network access.

## 10. Verification status and remaining gaps

| Item | Status | Source / reason |
|---|---|---|
| Function names and signatures | **Verified** | S1 (official sample), S2 |
| Return contract (`success` / error string / array shapes) | **Verified** | S1, S2 |
| Hook names | **Verified** | S4, S5, S6, S7, S8 |
| Hook parameters | **Verified** | S5, S6, S7, S8 |
| Module parameters | **Verified** | S3 |
| `AfterModuleRenew` | **Verified absent** | not in S4 index |
| Billing cycle semantics | **Verified** | S9 |
| `tblhosting` / `tblclients` columns | **Verified on this install** | `information_schema.columns` |
| Full list of `clientsdetails` keys | **Partly verified** | S3 names some keys; the full list is not enumerated. Mapper reads only needed keys. |
| Runtime call of `Renew` on invoice payment | **Not verified in code** | ionCube-encoded core; docs say the function "is called any time a product/service invoice has been paid" (S1 comment). Treated as verified by documentation only. Confirm on a sandbox WHMCS before Phase 2 goes live. |
| `CustomButtonArray` (exact name) | **Not verified** | not an official name; official names are `AdminCustomButtonArray` / `ClientAreaCustomButtonArray` |

No item is closed on guesswork. Where the only evidence is documentation, that is stated above.

## 11. Customer model in WHMCS (individual and legal entity)

### 11.1 What WHMCS stores in core
- `tblclients.firstname`, `lastname`: person name.
- `tblclients.companyname`: company or organisation name (legal entities).
- `tblclients.email`, `phonenumber`, `address1`, `address2`, `city`, `state`, `postcode`, `country`: contact and address.
- `tblclients.tax_id`: a tax identifier (VAT / tax number). This is a core column, so it can be read without a custom field.
- `tblclients.groupid`: client group.

### 11.2 What WHMCS does **not** store in core
- National ID (کد ملی / شناسه ملی), economic code (کد اقتصادی), company registration number (شماره ثبت), legal representative name and mobile, birth date, industry type, website.
- These have no core column. They exist only if the owner creates custom fields (§11.4).

### 11.3 Customer type
- `individual`: a natural person. Detected by `tblclients.companyname` being empty.
- `legal_entity`: a company or organisation. Detected by `companyname` being non-empty.
- `unknown`: not yet classified (for example, a record that has neither a name nor a company). Set until the data is complete.
- Rule: the type is derived in AutoDS from the synced data. The owner may override it in AutoDS with a recorded reason. WHMCS data is never changed.

### 11.4 Field mapping for legal and individual identifiers (WHMCS custom fields)
Recommended, to be created by the owner in WHMCS as admin-only fields (none exist yet):

| AutoDS field | WHMCS source | Where it lives |
|---|---|---|
| organisation_name | `tblclients.companyname` | core column |
| tax_id (VAT / tax) | `tblclients.tax_id` | core column |
| national_id (individual or legal) | custom field "National ID" | `tblcustomfields` + `tblcustomfieldsvalues` (to be created) |
| economic_code | custom field "Economic Code" | custom field (to be created) |
| company_register_no | custom field "Company Register No" | custom field (to be created) |
| representative_name | custom field "Representative Name" | custom field (to be created) |
| representative_mobile | custom field "Representative Mobile" | custom field (to be created) |
| org_phone | `tblclients.phonenumber` (if the client is a company) | core column |
| org_email | `tblclients.email` (if the client is a company) | core column |
| business_type | custom field "Business Type" | custom field (optional) |
| website_domain | custom field "Website" | custom field (optional) |

Rules:
- Custom fields must be created as **admin-only** (`adminonly = 1`) so clients cannot edit identifiers they should not control, unless the owner decides otherwise.
- Custom field values are read with `$params['customfields']['Field Name']` (S3). AutoDS never writes to WHMCS custom fields.
- If the owner does not create the custom fields, those values are not synced (Q-14 default). Individuals and companies still sync with core columns only.
- Nothing has been created in WHMCS. No custom field or column was added.

### 11.5 Individual vs legal entity: fields
Individual: first name, last name, email, mobile, optional landline, country, province, city, address, postal code, optional birth date, optional national ID (only if a custom field exists).
Legal entity: organisation name, legal representative name and mobile, organisation email, organisation phone, country, province, city, address, postal code, optional national ID, economic code, company register number, tax ID (core column), optional business type, optional website.

### 11.6 Privacy and display rules
- Email, mobile, national ID, economic code, tax ID and any financial data are **masked** in logs, API error messages and URLs (for example `ma***@example.test`, `****1234`).
- Sensitive customer data never appears in a Command Template, an SSH log, a URL query string, an error message, or a public API response. The admin API returns masked values by default; full values require the `customers.sensitive.read` permission.
- Search by customer name, email, mobile, company name, public service id, IP range or WHMCS service id is allowed. Search that matches a sensitive field (mobile, national ID, economic code, tax ID) is limited to admins with `customers.sensitive.read` and uses the blind-index hashes in the database (docs/03 §3.2), never a decrypted scan.

### 11.7 Seed data (dev only)
The seed in `database/seed/0001_dev_seed.sql` contains fictional individuals and companies only: two individuals (one complete, one with partial data), two legal entities, one institution-style organisation, and one incomplete `unknown` record. All domains are `example.test`. No mobile number, national ID, economic code or tax ID is seeded.

## 12. Open items (WHMCS)
- Runtime confirmation that WHMCS 8.13.1 calls `Renew` on paid renewal invoices (§10). Test on a sandbox WHMCS before Phase 2 goes live.
- Owner decision on creating the custom fields in §11.4 (Q-14).
- Full `clientsdetails` key list (§10), confirm at Phase 2 from a test module.
