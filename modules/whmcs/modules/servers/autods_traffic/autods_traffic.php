<?php
/**
 * AutoDS traffic provisioning module for WHMCS 8.13.1.
 *
 * Function names, signatures and return contracts follow the official WHMCS
 * provisioning module documentation and are verified against the sources listed
 * in vendor/whmcs-reference/SOURCES.md (see docs/05-whmcs-integration.md §3).
 *
 * Rules enforced here:
 *  - "success" is returned only after AutoDS confirms the action.
 *  - On failure an error message string is returned (shown to staff); the
 *    message never contains secrets or customer personal data (lib/Redact.php).
 *  - Every request carries an Idempotency-Key so no action can run twice.
 *  - If AutoDS is unreachable the action fails AND the event is queued in the
 *    local outbox (lib/Outbox.php) for later flush by the daily cron hook.
 *  - CREATE IS IDENTIFIER-ONLY (owner rule, 2026-11-29): CreateAccount sends
 *    only whmcs_service_id, whmcs_client_id and the display name. No quota,
 *    interface, VLAN, IP range, NfSen source or hardware data at create time;
 *    the admin fills those in later in the AutoDS panel (see lib/Mapper.php).
 *  - SSO / IFRAME UI: the client area embeds the AutoDS panel in an iframe
 *    (templates/panel.tpl) with a signed 5-minute token (lib/SsoToken.php);
 *    the native WHMCS SSO buttons redirect to the same signed panel URL.
 */

if (!defined("WHMCS")) {
    die("This file cannot be accessed directly");
}

use WHMCS\Database\Capsule;

require_once __DIR__ . "/lib/AutodsClient.php";
require_once __DIR__ . "/lib/Outbox.php";
require_once __DIR__ . "/lib/Mapper.php";
require_once __DIR__ . "/lib/Redact.php";
require_once __DIR__ . "/lib/SsoToken.php";

/**
 * Module meta data (verified contract, docs/05 §3.1).
 */
function autods_traffic_MetaData()
{
    return [
        "DisplayName" => "AutoDS Traffic",
        "APIVersion" => "1.1",
        "RequiresServer" => true,
        "DefaultNonSSLPort" => 80,
        "DefaultSSLPort" => 443,
        "ServiceSingleSignOnLabel" => "Login to AutoDS",
        "AdminSingleSignOnLabel" => "Login to AutoDS as Admin",
    ];
}

/**
 * Product configuration options (max 24, types supported by WHMCS).
 */
function autods_traffic_ConfigOptions()
{
    return [
        "Monthly Quota (GB)" => [
            "Type" => "text",
            "Size" => "10",
            "Default" => "100",
            "Description" => "Monthly traffic quota in GB",
        ],
        "Physical Interface" => [
            "Type" => "text",
            "Size" => "30",
            "Default" => "",
            "Description" => "Router physical interface, e.g. GigabitEthernet0/0/1",
        ],
        "VLAN ID" => [
            "Type" => "text",
            "Size" => "6",
            "Default" => "",
            "Description" => "Customer VLAN id",
        ],
        "IP Range" => [
            "Type" => "text",
            "Size" => "30",
            "Default" => "",
            "Description" => "Assigned IP range (CIDR)",
        ],
        "NfSen Source" => [
            "Type" => "text",
            "Size" => "30",
            "Default" => "",
            "Description" => "NfSen source name",
        ],
        "Server Model" => [
            "Type" => "text",
            "Size" => "40",
            "Default" => "",
            "Description" => "Physical server model",
        ],
        "CPU Cores" => [
            "Type" => "text",
            "Size" => "6",
            "Default" => "",
            "Description" => "Dedicated CPU cores",
        ],
        "RAM (GB)" => [
            "Type" => "text",
            "Size" => "6",
            "Default" => "",
            "Description" => "Dedicated RAM in GB",
        ],
        "Disk (GB)" => [
            "Type" => "text",
            "Size" => "8",
            "Default" => "",
            "Description" => "Dedicated disk in GB",
        ],
        "iLO IP" => [
            "Type" => "text",
            "Size" => "20",
            "Default" => "",
            "Description" => "iLO address (stored server-side only, never shown to clients)",
        ],
        // Appended last on purpose: the existing options keep their
        // configoptionN positions (Mapper relies on configoption1).
        // Panel URL is the AutoDS frontend base URL used for the iframe +
        // SSO links, e.g. https://panel.example.com (no trailing slash, no
        // #/services part). When empty, the URL is derived from the server
        // record (scheme + hostname + port). The ConfigOptions above
        // (quota/interface/VLAN/...) are product metadata only — they are
        // NOT applied at create time (identifier-only creation rule).
        "Panel URL" => [
            "Type" => "text",
            "Size" => "60",
            "Default" => "",
            "Description" => "AutoDS panel base URL for the client-area iframe and SSO (e.g. https://panel.example.com). Leave empty to derive it from the server hostname.",
        ],
    ];
}

/**
 * Build the AutoDS client from $params (server credentials come from the
 * WHMCS server record; the API secret is stored server-side only).
 */
function autods_traffic_client(array $params): \AutodsClient
{
    return new AutodsClient(
        isset($params["serversecure"]) && $params["serversecure"] === "on" ? "https" : "http",
        $params["serverhostname"] ?? "",
        (int)($params["serverport"] ?? 443),
        $params["serverusername"] ?? "",
        $params["serverpassword"] ?? "",  // API secret (WHMCS field), never logged
        $params["serveraccesshash"] ?? ""  // optional path prefix
    );
}

/**
 * Shared runner: build payload from $params, call AutoDS with an idempotency
 * key derived from the WHMCS action + serviceid + nextduedate, and on failure
 * enqueue the event for the cron flush.
 *
 * @return string "success" or an error message
 */
function autods_traffic_run_action(string $action, array $params): string
{
    $serviceId = (int)($params["serviceid"] ?? 0);
    try {
        $payload = AutodsMapper::payloadFor($action, $params);
        $client = autods_traffic_client($params);
        $idempotencyKey = AutodsClient::idempotencyKey($action, $serviceId, $payload);
        $client->call("POST", "/whmcs/" . $action, $payload, $idempotencyKey);
        return "success";
    } catch (\Throwable $e) {
        // AutoDS unreachable or refused: queue for the cron flush and surface error
        try {
            AutodsOutbox::enqueue($action, $serviceId, AutodsMapper::payloadFor($action, $params));
        } catch (\Throwable $ignored) {
            // even the queue failed; still return the original error
        }
        logModuleCall("autods_traffic", $action, Redact::array($params), Redact::text($e->getMessage()));
        return "AutoDS action failed: " . Redact::text($e->getMessage());
    }
}

/**
 * CreateAccount is IDENTIFIER-ONLY (owner rule, 2026-11-29): only
 * whmcs_service_id, whmcs_client_id and the display name are sent
 * (see AutodsMapper::payloadFor "create"). No quota/interface/VLAN/IP
 * range/NfSen/hardware provisioning happens here — the admin completes
 * the service later in the AutoDS panel.
 */
function autods_traffic_CreateAccount(array $params): string
{
    return autods_traffic_run_action("create", $params);
}

function autods_traffic_SuspendAccount(array $params): string
{
    return autods_traffic_run_action("suspend", $params);
}

function autods_traffic_UnsuspendAccount(array $params): string
{
    return autods_traffic_run_action("unsuspend", $params);
}

function autods_traffic_TerminateAccount(array $params): string
{
    // Terminate closes the public id and archives the service on AutoDS;
    // interface clean-up happens ONLY via an approved Command Template there.
    return autods_traffic_run_action("terminate", $params);
}

function autods_traffic_ChangePackage(array $params): string
{
    return autods_traffic_run_action("change_package", $params);
}

function autods_traffic_Renew(array $params): string
{
    return autods_traffic_run_action("renew", $params);
}

/**
 * Connection test for the WHMCS server page.
 */
function autods_traffic_TestConnection(array $params): array
{
    try {
        $client = autods_traffic_client($params);
        $client->call("GET", "/whmcs/ping");
        return ["success" => true, "error" => ""];
    } catch (\Throwable $e) {
        logModuleCall("autods_traffic", "TestConnection", Redact::array($params), Redact::text($e->getMessage()));
        return ["success" => false, "error" => Redact::text($e->getMessage())];
    }
}

/**
 * Admin custom buttons (verified contract). SyncService / ResetMonthlyQuota are
 * AutoDS-side operations surfaced as buttons; they call AutoDS endpoints that
 * perform the work and return module-contract strings.
 */
function autods_traffic_AdminCustomButtonArray(): array
{
    return [
        "Sync now" => "syncNow",
        "Reset monthly quota" => "resetMonthlyQuota",
        "Dry-run preview" => "dryRunPreview",
        "Retry queue item" => "retryQueue",
    ];
}

function autods_traffic_syncNow(array $params): string
{
    return autods_traffic_run_action("sync", $params);
}

function autods_traffic_resetMonthlyQuota(array $params): string
{
    return autods_traffic_run_action("reset_quota", $params);
}

function autods_traffic_dryRunPreview(array $params): string
{
    // dry run is executed at AutoDS with an approved template version; it only
    // enqueues the request here
    return autods_traffic_run_action("dry_run", $params);
}

function autods_traffic_retryQueue(array $params): string
{
    try {
        AutodsOutbox::retry((int)($params["serviceid"] ?? 0));
        AutodsOutbox::flushDue(autods_traffic_client($params));
        return "success";
    } catch (\Throwable $e) {
        return Redact::text($e->getMessage());
    }
}

/**
 * Client area custom buttons (verified contract). Read-only reassurance actions.
 */
function autods_traffic_ClientAreaCustomButtonArray(): array
{
    return [
        "Refresh usage" => "clientRefreshUsage",
    ];
}

function autods_traffic_clientRefreshUsage(array $params): string
{
    // usage is always read live by the template; nothing to mutate
    return "success";
}

/**
 * Client area overview replacement (verified contract, docs/05 §5.1).
 *
 * PRIMARY view: the AutoDS panel embedded in an iframe (templates/panel.tpl)
 * with a signed SSO token — the client never logs in separately; the
 * beautiful UI inside the iframe IS the AutoDS glass UI. The token is
 * minted server-side at render time (5-minute lifetime covers the load).
 *
 * FALLBACK: when no panel URL can be resolved (or no API secret is set),
 * the legacy native usage table (templates/overview.tpl) is used instead,
 * exactly as before. Customer-visible fields only; no internal identifiers
 * ever reach the template.
 */
function autods_traffic_ClientArea(array $params): array
{
    $serviceId = (int)($params["serviceid"] ?? 0);
    $userId = (int)($params["userid"] ?? 0);

    $ssoUrl = AutodsSso::ssoUrlForService($params, $userId, $serviceId);
    if ($ssoUrl !== null) {
        // Public id for the frame header; failure to read it must not break
        // the iframe — the panel itself is the source of truth.
        $publicId = "";
        try {
            $client = autods_traffic_client($params);
            $usage = $client->call("GET", "/whmcs/services/{$serviceId}/usage", null, null, 10);
            if (isset($usage["publicId"]) && (int)($usage["userId"] ?? -1) === $userId) {
                $publicId = (string)$usage["publicId"];
            }
        } catch (\Throwable $ignored) {
            // iframe still renders; the panel shows live data itself
        }
        return [
            "tabOverviewReplacementTemplate" => "templates/panel.tpl",
            "templateVariables" => [
                "ssoUrl" => $ssoUrl,
                "publicId" => $publicId,
            ],
        ];
    }

    try {
        $client = autods_traffic_client($params);
        $usage = $client->call("GET", "/whmcs/services/{$serviceId}/usage", null, null, 60);
        if (!isset($usage["publicId"]) || (int)($usage["userId"] ?? -1) !== $userId) {
            throw new \RuntimeException("service not found");
        }
        $daily = $client->call("GET", "/whmcs/services/{$serviceId}/usage/daily", null, null, 60);
        return [
            "tabOverviewReplacementTemplate" => "templates/overview.tpl",
            "templateVariables" => [
                "publicId" => $usage["publicId"],
                "periodStart" => $usage["periodStart"] ?? null,
                "periodEnd" => $usage["periodEnd"] ?? null,
                "quotaGb" => $usage["quotaGb"] ?? 0,
                "usedGb" => $usage["usedGb"] ?? 0,
                "remainingGb" => $usage["remainingGb"] ?? 0,
                "usedPercent" => $usage["usedPercent"] ?? 0,
                "restrictionLabel" => $usage["restrictionLabel"] ?? "Normal",
                "lastUpdated" => $usage["lastUpdated"] ?? null,
                "stale" => (bool)($usage["stale"] ?? false),
                "daily" => $daily["daily"] ?? [],
                "alerts" => $daily["alerts"] ?? [],
            ],
        ];
    } catch (\Throwable $e) {
        logModuleCall("autods_traffic", "ClientArea", ["serviceid" => $serviceId], Redact::text($e->getMessage()));
        return [
            "tabOverviewReplacementTemplate" => "error.tpl",
            "templateVariables" => [
                "usefulErrorHelper" => "اطلاعات مصرف فعلاً در دسترس نیست. لطفاً بعداً دوباره تلاش کنید.",
            ],
        ];
    }
}

/**
 * Native WHMCS single sign-on (labels declared in MetaData).
 * Both return ["redirectTo" => $signedPanelUrl] per the WHMCS SSO contract.
 *
 * Client SSO: token bound to the service's client (cid) + service (sid).
 * Admin SSO: token with cid = 0 (no client bound — admin session); the
 * backend treats cid 0 as an admin SSO at POST /api/v1/whmcs/sso.
 *
 * Degradation: when no signed URL can be built (panel URL / secret missing),
 * the client is sent to the panel base URL (plain login page) instead of
 * failing outright, and the reason is logged.
 */
function autods_traffic_ServiceSingleSignOn(array $params): array
{
    $serviceId = (int)($params["serviceid"] ?? 0);
    $userId = (int)($params["userid"] ?? 0);
    $url = AutodsSso::ssoUrlForService($params, $userId, $serviceId);
    if ($url !== null) {
        return ["redirectTo" => $url];
    }
    logModuleCall("autods_traffic", "ServiceSingleSignOn", ["serviceid" => $serviceId], "panel URL or API secret not configured");
    $panelUrl = AutodsSso::resolvePanelUrl($params);
    return ["redirectTo" => $panelUrl ?? "clientarea.php?action=services"];
}

function autods_traffic_AdminSingleSignOn(array $params): array
{
    $serviceId = (int)($params["serviceid"] ?? 0);
    $url = AutodsSso::ssoUrlForService($params, 0, $serviceId);
    if ($url !== null) {
        return ["redirectTo" => $url];
    }
    logModuleCall("autods_traffic", "AdminSingleSignOn", ["serviceid" => $serviceId], "panel URL or API secret not configured");
    $panelUrl = AutodsSso::resolvePanelUrl($params);
    return ["redirectTo" => $panelUrl ?? "clientsservices.php"];
}

/**
 * Admin services tab (read-only rows; verified contract).
 */
function autods_traffic_AdminServicesTabFields(array $params): array
{
    $serviceId = (int)($params["serviceid"] ?? 0);
    try {
        $client = autods_traffic_client($params);
        $u = $client->call("GET", "/whmcs/services/{$serviceId}/usage", null, null, 30);
        return [
            "AutoDS public ID" => $u["publicId"] ?? "-",
            "AutoDS status" => $u["restrictionLabel"] ?? "-",
            "Monthly quota (GB)" => $u["quotaGb"] ?? "-",
            "Used (GB)" => $u["usedGb"] ?? "-",
            "Remaining (GB)" => $u["remainingGb"] ?? "-",
            "Used percent" => isset($u["usedPercent"]) ? $u["usedPercent"] . "%" : "-",
            "Period" => (($u["periodStart"] ?? "?") . " → " . ($u["periodEnd"] ?? "?")),
            "Last updated" => $u["lastUpdated"] ?? "-",
            "Stale" => !empty($u["stale"]) ? "yes" : "no",
            "Queue depth" => AutodsOutbox::depth($serviceId),
        ];
    } catch (\Throwable $e) {
        logModuleCall("autods_traffic", "AdminServicesTabFields", ["serviceid" => $serviceId], Redact::text($e->getMessage()));
        return ["AutoDS" => "unreachable: " . Redact::text($e->getMessage())];
    }
}

/**
 * Admin services tab save (verified contract: void, errors only logged).
 */
function autods_traffic_AdminServicesTabFieldsSave(array $params): void
{
    // no writable fields are exposed on the tab; nothing to save
}
