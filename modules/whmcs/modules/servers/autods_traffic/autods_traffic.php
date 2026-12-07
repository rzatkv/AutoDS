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
 *  - Service records (lib/ServiceRecords.php): every bought service gets an
 *    ADS-SRV-YYYY-NNNNNN id in mod_autods_service_records; the admin fills
 *    interface/router/Shape/IP-range/interface-type there. Shape is checked
 *    on the device and applied when missing (lib/ShapeCheck.php) and is
 *    NEVER shown to clients. Traffic purchases are wallet-only with an
 *    explicit confirmation (lib/WalletPurchase.php); packages, 10% VAT and
 *    the admin-chosen currency live in lib/Packages.php / ModuleSettings.php.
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

require_once __DIR__ . "/lib/AutodsClient.php";
require_once __DIR__ . "/lib/Outbox.php";
require_once __DIR__ . "/lib/Mapper.php";
require_once __DIR__ . "/lib/Redact.php";
require_once __DIR__ . "/lib/ServiceRecords.php";
require_once __DIR__ . "/lib/PanelLists.php";
require_once __DIR__ . "/lib/ModuleLog.php";
require_once __DIR__ . "/lib/ModuleSettings.php";
require_once __DIR__ . "/lib/Packages.php";
require_once __DIR__ . "/lib/TrafficRecords.php";
require_once __DIR__ . "/lib/ShapeCheck.php";
require_once __DIR__ . "/lib/WalletPurchase.php";
require_once __DIR__ . "/lib/StatusLabels.php";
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
 * The API key id (X-API-Key) comes from module settings
 * (autods_api_key_id), not from $params — the server username is not
 * the key id.
 */
function autods_traffic_client(array $params): \AutodsClient
{
    return new AutodsClient(
        isset($params["serversecure"]) && $params["serversecure"] === "on" ? "https" : "http",
        $params["serverhostname"] ?? "",
        (int)($params["serverport"] ?? 443),
        $params["serverusername"] ?? "",
        $params["serverpassword"] ?? "",  // API secret (WHMCS field), never logged
        $params["serveraccesshash"] ?? "",  // optional path prefix
        AutodsModuleSettings::getApiKeyId()  // API key id (ak_…) from module settings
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
        // The idempotency key is computed from the ORIGINAL underscore
        // action name (retry semantics unchanged); only the URL segment
        // is mapped to the backend's hyphenated route.
        $idempotencyKey = AutodsClient::idempotencyKey($action, $serviceId, $payload);
        $client->call("POST", "/whmcs/" . AutodsClient::apiActionPath($action), $payload, $idempotencyKey);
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
    $result = autods_traffic_run_action("create", $params);
    if ($result === "success") {
        // Brief §9.1: the service record (ADS-SRV-YYYY-NNNNNN) is created
        // in the SEPARATE mod_autods_service_records table as soon as the
        // customer buys the service; the admin fills the rest in later.
        try {
            $record = AutodsServiceRecords::createForService(
                (int)($params["serviceid"] ?? 0),
                (int)($params["userid"] ?? 0),
                (string)($params["domain"] ?? $params["configoption1"] ?? "")
            );
            AutodsModuleLog::log("actions",
                "Service record created: " . ($record ? $record->autods_service_id : "?"),
                (int)($params["serviceid"] ?? 0), (int)($params["userid"] ?? 0));
        } catch (\Throwable $e) {
            AutodsModuleLog::log("errors", "Service record creation failed",
                (int)($params["serviceid"] ?? 0), (int)($params["userid"] ?? 0),
                ["error" => Redact::text($e->getMessage())]);
        }
    }
    return $result;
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
        "Check & apply Shape" => "shapeCheckApply",
        "راه اندازی سرویس" => "provisionService",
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
 * Admin button "Check & apply Shape" (brief §9.3): reads the Shape box
 * (shaped bandwidth + type input|output) from the service record, checks
 * whether the limit is configured on the device and applies it when not.
 */
function autods_traffic_shapeCheckApply(array $params): string
{
    $serviceId = (int)($params["serviceid"] ?? 0);
    $record = AutodsServiceRecords::getByWhmcsServiceId($serviceId);
    if (!$record || $record->shaped_bandwidth_mbps === null || (float)$record->shaped_bandwidth_mbps <= 0) {
        return "No Shape limit is set for this service — fill the Shape box (bandwidth + type input|output) on the addon Services page first.";
    }
    try {
        $client = autods_traffic_client($params);
    } catch (\Throwable $e) {
        $client = null;
    }
    $result = AutodsShape::checkAndApply(
        $client, $serviceId, (int)($params["userid"] ?? 0),
        (float)$record->shaped_bandwidth_mbps, (string)($record->shape_type ?? "")
    );
    // "unavailable" (backend HTTP 501 — no real device check) must
    // surface its message like "failed": returning "success" here
    // would tell WHMCS the Shape limit was applied when it was not.
    return $result["status"] === "failed" || $result["status"] === "invalid"
        || $result["status"] === "unavailable"
        ? $result["message"]
        : "success";
}

/**
 * Admin button «راه اندازی سرویس» (core spec, user 2026-12-01):
 * provision the service on its router. The admin fills the service
 * record (IP range, interface, router device, Shape) and saves, then
 * presses this button. The filled-in data is sent to the panel's
 * HMAC provision endpoint (POST /whmcs/services/<id>/provision),
 * which applies it to the panel service record and runs the Shape
 * shell on the router when a Shape is set (no shell when Shape is
 * 0/unset). Returns "success" or the AutoDS error message.
 */
function autods_traffic_provisionService(array $params): string
{
    $serviceId = (int)($params["serviceid"] ?? 0);
    $record = AutodsServiceRecords::getByWhmcsServiceId($serviceId);
    if (!$record) {
        return "No AutoDS service record for this service — save the service record first.";
    }
    try {
        $client = autods_traffic_client($params);
        $result = $client->call(
            "POST",
            "/whmcs/services/{$serviceId}/provision",
            [
                "interface_on_device" => (string)($record->interface_name ?? ""),
                "router_device" => (string)($record->router_device ?? ""),
                "shaped_bandwidth_mbps" => $record->shaped_bandwidth_mbps === null
                    ? null
                    : (float)$record->shaped_bandwidth_mbps,
                "ip_range" => (string)($record->ip_range ?? ""),
                "interface_type" => (string)($record->interface_type ?? ""),
            ],
            "provision-{$serviceId}"
        );
    } catch (\Throwable $e) {
        logModuleCall("autods_traffic", "provisionService", Redact::array($params), Redact::text($e->getMessage()));
        return Redact::text($e->getMessage());
    }
    if (!($result["provisioned"] ?? false)) {
        return "Provisioning failed — AutoDS did not mark the service provisioned.";
    }
    return ($result["shell_executed"] ?? false)
        ? "success"
        : "success (provisioned without running a shell — no Shape limit is set)";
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

    // No SSO/panel URL: the native WHMCS client area (brief §9.4–9.9) —
    // usage graph with 5 ranges, usage + purchase logs, service status,
    // wallet-only traffic purchase with confirmation. The Shape value is
    // NEVER passed to any client template (grep-verified).
    return autods_traffic_native_client_area($params);
}

/**
 * Native client-area view (brief §9.4–9.9). Used as the fallback in this
 * distributable (when no panel URL/SSO is available) and as the primary
 * view in the import-source copy. Customer-visible fields only.
 */
/**
 * Customer-visibility flags (brief §9.18): show_usage_graph,
 * show_usage_log, show_purchase_log (defaults ON). Read from the backend
 * GET /whmcs/module/settings first; when the API is unreachable the
 * locally stored module settings are the fallback.
 */
function autods_traffic_visibility_flags(?AutodsClient $client): array
{
    $flags = [
        "show_usage_graph" => AutodsModuleSettings::isShowUsageGraph(),
        "show_usage_log" => AutodsModuleSettings::isShowUsageLog(),
        "show_purchase_log" => AutodsModuleSettings::isShowPurchaseLog(),
    ];
    if ($client !== null) {
        try {
            $settings = $client->call("GET", "/whmcs/module/settings", null, null, 10);
            $remote = isset($settings["settings"]) && is_array($settings["settings"])
                ? $settings["settings"] : $settings;
            foreach ($flags as $key => $local) {
                if (isset($remote[$key])) {
                    $flags[$key] = autods_traffic_flag_bool($remote[$key], $local);
                }
            }
        } catch (\Throwable $ignored) {
            // API unreachable: the locally stored settings stand.
        }
    }
    return $flags;
}

/** Normalise an API flag value (bool | 0/1 | "true"/"false"/"on"/"off"). */
function autods_traffic_flag_bool($value, bool $default): bool
{
    if (is_bool($value)) {
        return $value;
    }
    if (is_int($value) || is_float($value)) {
        return $value !== 0;
    }
    if (is_string($value)) {
        $v = strtolower(trim($value));
        if (in_array($v, ["1", "true", "on", "yes"], true)) {
            return true;
        }
        if (in_array($v, ["0", "false", "off", "no"], true)) {
            return false;
        }
    }
    return $default;
}

function autods_traffic_native_client_area(array $params): array
{
    $serviceId = (int)($params["serviceid"] ?? 0);
    $userId = (int)($params["userid"] ?? 0);
    try {
        $client = autods_traffic_client($params);
        $range = AutodsStatusLabels::validRange($_GET["range"] ?? null);
        $usage = $client->call("GET", "/whmcs/services/{$serviceId}/usage?range={$range}", null, null, 60);
        if (!isset($usage["publicId"]) || (int)($usage["userId"] ?? -1) !== $userId) {
            throw new \RuntimeException("service not found");
        }
        // Visibility flags (brief §9.18): read once, honoured everywhere
        // below — a hidden section is never rendered AND never fetched.
        $visibility = autods_traffic_visibility_flags($client);

        // Chart points: the ranged usage response ("points") when the
        // backend returns it, else the legacy daily series. Skipped
        // entirely when the usage-graph toggle is OFF.
        $points = [];
        if ($visibility["show_usage_graph"] && isset($usage["points"]) && is_array($usage["points"])) {
            foreach ($usage["points"] as $point) {
                $points[] = [
                    "label" => (string)($point["label"] ?? $point["date"] ?? ""),
                    "usedGb" => (float)($point["usedGb"] ?? 0),
                ];
            }
        } elseif ($visibility["show_usage_graph"]) {
            $daily = $client->call("GET", "/whmcs/services/{$serviceId}/usage/daily", null, null, 60);
            foreach (array_reverse($daily["daily"] ?? []) as $row) {
                $points[] = ["label" => (string)($row["date"] ?? ""), "usedGb" => (float)($row["usedGb"] ?? 0)];
            }
        }
        $chartMax = 0.0;
        foreach ($points as $point) {
            $chartMax = max($chartMax, $point["usedGb"]);
        }
        // Bar heights are computed here (Smarty {math} is not guaranteed
        // in WHMCS themes); the template only renders the numbers.
        foreach ($points as &$point) {
            $point["heightPct"] = $chartMax > 0 ? (int)round($point["usedGb"] / $chartMax * 100) : 0;
        }
        unset($point);

        // Base URL for the range switcher / purchase links: the current
        // client-area URL with any previous range/autods_view/package
        // parameters stripped, so links only ever add one fresh parameter.
        $baseUrl = (string)($_SERVER["REQUEST_URI"] ?? "");
        $baseUrl = (string)preg_replace("/([?&])(range|autods_view|package)=[^&]*/", "$1", $baseUrl);
        $baseUrl = rtrim($baseUrl, "?&");
        $baseUrl .= (strpos($baseUrl, "?") === false ? "?" : "&");

        $record = AutodsServiceRecords::getByWhmcsServiceId($serviceId);
        $status = AutodsServiceRecords::statusFromWhmcs(
            $params["domainstatus"] ?? null,
            isset($usage["usedPercent"]) ? (float)$usage["usedPercent"] : null,
            $params["nextduedate"] ?? null
        );
        if ($record && $record->status !== $status) {
            AutodsServiceRecords::setStatus($serviceId, $status);
        }
        $usageLog = $visibility["show_usage_log"]
            ? AutodsTrafficRecords::forService($client, $serviceId, "usage", 50) : [];
        $purchaseLog = $visibility["show_purchase_log"]
            ? AutodsTrafficRecords::forService($client, $serviceId, "purchase", 50) : [];

        // Traffic purchase flow (wallet only, explicit confirmation).
        $view = $_GET["autods_view"] ?? "overview";
        if ($view === "purchase") {
            return autods_traffic_purchase_view($client, $serviceId, $userId, $usage);
        }

        return [
            "tabOverviewReplacementTemplate" => "templates/overview.tpl",
            "templateVariables" => [
                "publicId" => $usage["publicId"],
                "autodsServiceId" => $record ? $record->autods_service_id : "",
                "status" => $status,
                "statusLabelFa" => AutodsStatusLabels::label($status, "fa"),
                "statusLabelEn" => AutodsStatusLabels::label($status, "en"),
                "periodStart" => $usage["periodStart"] ?? null,
                "periodEnd" => $usage["periodEnd"] ?? null,
                "quotaGb" => $usage["quotaGb"] ?? 0,
                "usedGb" => $usage["usedGb"] ?? 0,
                "remainingGb" => $usage["remainingGb"] ?? 0,
                // Round 3 (2026-12-01): which basis the numbers above
                // were calculated on — the same basis the panel popup
                // shows (resolved cascade).
                "trafficBasisLabel" => AutodsPanelLists::basisLabelFaEn(
                    is_array($usage["traffic_basis"] ?? null) ? $usage["traffic_basis"] : null),
                "usedPercent" => $usage["usedPercent"] ?? 0,
                "lastUpdated" => $usage["lastUpdated"] ?? null,
                "stale" => (bool)($usage["stale"] ?? false),
                "clientAreaUrlBase" => $baseUrl,
                "ranges" => AutodsStatusLabels::RANGES,
                "activeRange" => $range,
                "showUsageGraph" => $visibility["show_usage_graph"],
                "showUsageLog" => $visibility["show_usage_log"],
                "showPurchaseLog" => $visibility["show_purchase_log"],
                "chartPoints" => $points,
                "chartMax" => $chartMax > 0 ? $chartMax : 1,
                "usageLog" => $usageLog,
                "purchaseLog" => $purchaseLog,
                "walletBalance" => AutodsWalletPurchase::walletBalance($userId),
                "walletBalanceFormatted" => AutodsModuleSettings::formatAmount(AutodsWalletPurchase::walletBalance($userId)),
                "currencyLabel" => AutodsModuleSettings::currencyLabel(),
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
 * Traffic-purchase view (brief §9.7–9.12): package list -> summary with
 * VAT breakdown -> explicit confirmation -> wallet-only charge. GET
 * ?autods_view=purchase&package=N shows the summary; the confirm POST
 * (autods_confirm=1) charges the wallet. Insufficient wallet returns the
 * exact top-up amount (brief §9.9).
 */
function autods_traffic_purchase_view(AutodsClient $client, int $serviceId, int $userId, array $usage): array
{
    $packages = AutodsPackages::all(true);
    // VAT line + total per package, computed here (no Smarty arithmetic).
    foreach ($packages as $pkg) {
        $bd = AutodsPackages::breakdown($pkg);
        $pkg->vatAmount = $bd["vat"];
        $pkg->totalAmount = $bd["total"];
    }
    $balance = AutodsWalletPurchase::walletBalance($userId);
    $baseUrl = (string)($_SERVER["REQUEST_URI"] ?? "");
    $baseUrl = (string)preg_replace("/([?&])(range|autods_view|package)=[^&]*/", "$1", $baseUrl);
    $baseUrl = rtrim($baseUrl, "?&");
    $baseUrl .= (strpos($baseUrl, "?") === false ? "?" : "&");
    $vars = [
        "publicId" => $usage["publicId"] ?? "",
        "clientAreaUrlBase" => $baseUrl,
        "packages" => $packages,
        "walletBalance" => $balance,
        "walletBalanceFormatted" => AutodsModuleSettings::formatAmount($balance),
        "currencyLabel" => AutodsModuleSettings::currencyLabel(),
        "vatEnabled" => AutodsModuleSettings::isVatEnabled(),
        "purchaseResult" => null,
        "purchaseSummary" => null,
        "shortfall" => 0,
    ];
    $packageId = (int)($_GET["package"] ?? $_POST["autods_package"] ?? 0);
    if ($packageId > 0) {
        $confirmed = ($_SERVER["REQUEST_METHOD"] ?? "GET") === "POST"
            && isset($_POST["autods_confirm"]) && $_POST["autods_confirm"] === "1";
        $result = AutodsWalletPurchase::purchase($client, $serviceId, $userId, $packageId, $confirmed);
        if ($result["status"] === "needs_confirmation") {
            $vars["purchaseSummary"] = $result;
            $vars["shortfall"] = max(0.0, (float)$result["breakdown"]["total"] - (float)$result["balance"]);
        } else {
            $vars["purchaseResult"] = $result;
        }
    }
    return [
        "tabOverviewReplacementTemplate" => "templates/purchase.tpl",
        "templateVariables" => $vars,
    ];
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
    $record = AutodsServiceRecords::getByWhmcsServiceId($serviceId);
    $fields = [
        "AutoDS service ID" => $record ? $record->autods_service_id : "-",
        "Service interface" => ($record && $record->interface_name !== "") ? $record->interface_name : "-",
        "Router device" => ($record && $record->router_device !== "") ? $record->router_device : "-",
        // Admin-only: the Shape value is shown to staff here, never to clients.
        "Shaped bandwidth (Mbps)" => ($record && $record->shaped_bandwidth_mbps !== null)
            ? ((float)$record->shaped_bandwidth_mbps . " Mbps (" . ($record->shape_type ?? "-") . ")") : "-",
        "IP range" => ($record && $record->ip_range !== "") ? $record->ip_range : "-",
        "Interface type" => ($record && $record->interface_type !== "") ? $record->interface_type : "-",
        "Service status" => $record ? $record->status : "-",
    ];
    try {
        $client = autods_traffic_client($params);
        $u = $client->call("GET", "/whmcs/services/{$serviceId}/usage", null, null, 30);
        $fields += [
            "AutoDS public ID" => $u["publicId"] ?? "-",
            "AutoDS status" => $u["restrictionLabel"] ?? "-",
            "Monthly quota (GB)" => $u["quotaGb"] ?? "-",
            "Used (GB)" => $u["usedGb"] ?? "-",
            "Remaining (GB)" => $u["remainingGb"] ?? "-",
            // Round 3 (2026-12-01): which basis the numbers above were
            // calculated on — the same basis the panel popup shows.
            "Usage basis" => AutodsPanelLists::basisLabelFaEn(
                is_array($u["traffic_basis"] ?? null) ? $u["traffic_basis"] : null),
            "Used percent" => isset($u["usedPercent"]) ? $u["usedPercent"] . "%" : "-",
            "Period" => (($u["periodStart"] ?? "?") . " → " . ($u["periodEnd"] ?? "?")),
            "Last updated" => $u["lastUpdated"] ?? "-",
            "Stale" => !empty($u["stale"]) ? "yes" : "no",
            "Queue depth" => AutodsOutbox::depth($serviceId),
        ];
    } catch (\Throwable $e) {
        logModuleCall("autods_traffic", "AdminServicesTabFields", ["serviceid" => $serviceId], Redact::text($e->getMessage()));
        $fields["AutoDS"] = "unreachable: " . Redact::text($e->getMessage());
    }
    return $fields;
}

/**
 * Admin services tab save (verified contract: void, errors only logged).
 *
 * The service-record fields are edited on the addon Services page, but
 * when the tab posts them (field names below) they are saved here too.
 * When a Shape value + type are saved, the Shape check runs immediately
 * (brief §9.3): check the device, apply the limit when missing.
 */
function autods_traffic_AdminServicesTabFieldsSave(array $params): void
{
    $serviceId = (int)($params["serviceid"] ?? 0);
    if ($serviceId <= 0) {
        return;
    }
    try {
        $input = array_merge($params, $_REQUEST);
        $record = AutodsServiceRecords::getByWhmcsServiceId($serviceId);
        if (!$record) {
            $record = AutodsServiceRecords::createForService($serviceId, (int)($params["userid"] ?? 0));
        }
        $updates = [];
        foreach ([
            "autods_interface_name" => "interface_name",
            "autods_router_device" => "router_device",
            "autods_ip_range" => "ip_range",
            "autods_interface_type" => "interface_type",
            "autods_shaped_bandwidth_mbps" => "shaped_bandwidth_mbps",
            "autods_shape_type" => "shape_type",
            "autods_status" => "status",
            // Admin-only (round 3): the seized reason, persisted when the
            // tab posts it; rendered on the addon Services page only.
            "autods_seized_reason" => "seized_reason",
        ] as $requestKey => $field) {
            if (isset($input[$requestKey]) && $input[$requestKey] !== "") {
                $updates[$field] = $input[$requestKey];
            }
        }
        if ($updates === []) {
            return;
        }
        $shapeChanged = isset($updates["shaped_bandwidth_mbps"]) || isset($updates["shape_type"]);
        $updated = AutodsServiceRecords::updateFields($serviceId, $updates);
        AutodsModuleLog::log("actions", "Service record updated by admin",
            $serviceId, (int)($params["userid"] ?? 0),
            ["fields" => array_keys($updates)]);
        if ($shapeChanged && $updated && $updated->shaped_bandwidth_mbps !== null
            && (float)$updated->shaped_bandwidth_mbps > 0 && !empty($updated->shape_type)) {
            try {
                $client = autods_traffic_client($params);
            } catch (\Throwable $e) {
                $client = null;
            }
            AutodsShape::checkAndApply($client, $serviceId, (int)($params["userid"] ?? 0),
                (float)$updated->shaped_bandwidth_mbps, (string)$updated->shape_type);
        }
    } catch (\Throwable $e) {
        logModuleCall("autods_traffic", "AdminServicesTabFieldsSave", ["serviceid" => $serviceId], Redact::text($e->getMessage()));
    }
}
