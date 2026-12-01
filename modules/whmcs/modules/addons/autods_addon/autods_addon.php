<?php
/**
 * AutoDS Admin Area addon module: configuration, queue viewer, service
 * records, traffic packages (+ VAT + currency), categorized logs, help,
 * about, and the API connection settings (base URL / secret / key id).
 * Uses the standard WHMCS addon-module contract (WHMCS 8.x).
 *
 * New in 1.1.0 (round: dashboard/widgets/menus/WHMCS, brief §9):
 *  - Services page: the SEPARATE service-records table
 *    (mod_autods_service_records, ADS-SRV-YYYY-NNNNNN) with the admin
 *    fields interface / router device / shaped bandwidth + Shape type
 *    (input|output) / IP range / interface type — saving a Shape value
 *    runs the device check and applies the limit when missing.
 *  - Packages page: admin-defined traffic packages, the 10% VAT toggle,
 *    and the admin-selectable currency (تومان | ریال — no default; the
 *    page forces a choice before packages can be used).
 *  - Logs page: ALL module logs, categorized (purchases, usage, shape,
 *    wallet, actions, errors, webhook), each category filterable, in the
 *    AutoDS panel's design language (glass cards, gradient header, status pills).
 *  - Webhooks page: both directions (brief §9.16–17) — incoming AutoDS ->
 *    WHMCS usage pushes (receiver URL, signing, sync interval) and
 *    outgoing WHMCS -> AutoDS event pushes (endpoint, secret, per-event
 *    toggles, test send), plus the delivery log for both directions.
 *  - Settings page: the API connection settings (base URL, HMAC secret,
 *    API key id) in mod_autods_settings — the module cannot call the
 *    AutoDS API until all three are set here; the secret is never
 *    displayed back (password field, empty keeps the stored value).
 */

if (!defined("WHMCS")) {
    die("This file cannot be accessed directly");
}

function autods_addon_config()
{
    return [
        "name" => "AutoDS Traffic Addon",
        "description" => "AutoDS operational panel: queue viewer, service records, traffic packages, categorized logs, help and about",
        "version" => "1.1.0",
        "author" => "Data Pardaz Farhang Ilia",
        "language" => "english",
        "fields" => [
            // Panel base URL for the admin iframe page (action=panel) and the
            // admin SSO redirect. MUST match the panel domain configured in
            // the AutoDS panel itself (Settings → Site, SiteSettings) — the
            // iframe src and SSO links are built from this value, while the
            // password-reset links AutoDS sends are built from the
            // SiteSettings value; if the two differ, SSO/iframe links break.
            // Leave empty to derive it from the AutoDS API base URL in
            // module settings.
            "panel_url" => [
                "FriendlyName" => "Panel URL",
                "Type" => "text",
                "Size" => "60",
                "Default" => "",
                "Description" => "AutoDS panel base URL, e.g. https://panel.example.com — must match Settings → Site in the AutoDS panel. Leave empty to derive it from the AutoDS API base URL in module settings.",
            ],
        ],
    ];
}

function autods_addon_activate()
{
    // NOTE: the import source used "/../servers/..." here, which resolves
    // to modules/addons/servers/ and does not exist — activation would
    // fatal. The server module lives at modules/servers/, i.e. two levels
    // up from modules/addons/autods_addon/.
    $lib = __DIR__ . "/../../servers/autods_traffic/lib/";
    require_once $lib . "Outbox.php";
    require_once $lib . "ServiceRecords.php";
    require_once $lib . "ModuleLog.php";
    require_once $lib . "ModuleSettings.php";
    require_once $lib . "Packages.php";
    require_once $lib . "TrafficRecords.php";
    require_once $lib . "WebhookDeliveries.php";
    require_once $lib . "WebhookReceiver.php";
    AutodsOutbox::ensureTable();
    AutodsWebhookDeliveries::ensureTable();
    AutodsWebhookReceiver::ensureTables();
    AutodsServiceRecords::ensureTable();
    AutodsModuleLog::ensureTable();
    AutodsModuleSettings::ensureTable();
    AutodsPackages::ensureTable();
    AutodsTrafficRecords::ensureTable();
    return ["status" => "success", "description" => "AutoDS addon activated"];
}

function autods_addon_deactivate()
{
    // the outbox table is kept: queued events must survive deactivation
    return ["status" => "success", "description" => "AutoDS addon deactivated; outbox preserved"];
}

/**
 * Build an API client from module-owned settings (autods_api_base_url /
 * autods_api_secret / autods_api_key_id) — same pattern as the DailyCronJob
 * hook (working agreement rule 5). Returns null when not configured —
 * callers then run in mock/local mode and say so in the log.
 */
function autods_addon_client(): ?AutodsClient
{
    try {
        $baseUrl = trim((string)(AutodsModuleSettings::get("autods_api_base_url", "") ?? ""));
        $secret = (string)(AutodsModuleSettings::get("autods_api_secret", "") ?? "");
        $keyId = AutodsModuleSettings::getApiKeyId();
        if ($baseUrl === "" || $secret === "" || $keyId === "") {
            return null;
        }
        $parts = parse_url($baseUrl);
        if (!is_array($parts) || empty($parts["host"])) {
            return null;
        }
        $scheme = strtolower((string)($parts["scheme"] ?? "https"));
        if ($scheme !== "http" && $scheme !== "https") {
            $scheme = "https";
        }
        $port = (int)($parts["port"] ?? ($scheme === "https" ? 443 : 80));
        $pathPrefix = trim((string)($parts["path"] ?? ""), "/");
        return new AutodsClient(
            $scheme,
            (string)$parts["host"],
            $port,
            "",
            $secret,
            $pathPrefix,
            $keyId
        );
    } catch (\Throwable $ignored) {
        return null;
    }
}

/**
 * Resolve a posted service-group id to its panel name, from the
 * cached/live panel list (round 3, 2026-12-01). The name is never
 * trusted from the posted form. Returns "" when the id is blank or
 * the panel list is unavailable — the panel push below refreshes the
 * stored name from the panel's own answer.
 */
function autods_addon_group_name_for_id(?AutodsClient $client, string $groupId): string
{
    $groupId = trim($groupId);
    if ($groupId === "" || (int)$groupId <= 0) {
        return "";
    }
    foreach (AutodsPanelLists::serviceGroups($client) as $group) {
        if ((int)($group["id"] ?? 0) === (int)$groupId) {
            return (string)($group["name"] ?? "");
        }
    }
    return "";
}

/**
 * Best-effort push of the chosen service group to the panel
 * (POST /whmcs/services/<id>/service-group) so the traffic-basis
 * cascade sees it (round 3, 2026-12-01). The local record always
 * holds the choice; a panel failure only appends a notice — the save
 * itself never fails for it. On success the stored group name is
 * refreshed from the panel's answer. Returns "" on success/skipped,
 * else a short notice suffix (leading space included).
 */
function autods_addon_push_service_group(int $serviceId, string $postedGroupId): string
{
    $postedGroupId = trim($postedGroupId);
    $client = autods_addon_client();
    if ($client === null) {
        return " (Panel not configured — the service group is saved locally only; re-save when the panel is back.)";
    }
    try {
        $response = $client->call("POST", "/whmcs/services/{$serviceId}/service-group",
            ["service_group_id" => $postedGroupId === "" ? null : (int)$postedGroupId], null, 10);
        $name = (string)($response["service_group_name"] ?? "");
        if ($name !== "") {
            AutodsServiceRecords::updateFields($serviceId, ["service_group_name" => $name]);
        }
        return "";
    } catch (\Throwable $e) {
        AutodsModuleLog::log("errors", "Service-group push to the panel failed",
            $serviceId, null, ["error" => Redact::text($e->getMessage())]);
        return " (Panel could not be reached — the service group is saved locally; re-save when the panel is back.)";
    }
}

/** Handle addon POSTs (service save, package CRUD, currency/VAT settings). */
function autods_addon_handle_post(string $action): string
{
    $notice = "";
    try {
        if ($action === "services" && ($_POST["autods_save_service"] ?? "") !== "") {
            $serviceId = (int)($_POST["whmcs_service_id"] ?? 0);
            $clientId = (int)($_POST["whmcs_client_id"] ?? 0);
            if (isset($_POST["autods_create_record"]) && $serviceId > 0) {
                AutodsServiceRecords::createForService($serviceId, $clientId,
                    (string)($_POST["package"] ?? ""));
                $notice = "Service record created.";
                // Round 3: a group chosen at creation is stored + pushed
                // like an edit (the panel cascade needs it from day one).
                if (array_key_exists("service_group_id", $_POST) && (string)$_POST["service_group_id"] !== "") {
                    AutodsServiceRecords::updateFields($serviceId, [
                        "service_group_id" => (string)$_POST["service_group_id"],
                        "service_group_name" => autods_addon_group_name_for_id(
                            autods_addon_client(), (string)$_POST["service_group_id"]),
                    ]);
                    $notice .= autods_addon_push_service_group($serviceId, (string)$_POST["service_group_id"]);
                }
            } elseif ($serviceId > 0) {
                $updated = AutodsServiceRecords::updateFields($serviceId, [
                    "interface_name" => $_POST["interface_name"] ?? "",
                    "router_device" => $_POST["router_device"] ?? "",
                    "ip_range" => $_POST["ip_range"] ?? "",
                    "interface_type" => $_POST["interface_type"] ?? "",
                    "status" => $_POST["status"] ?? "",
                    // Admin-only (round 3): the seized reason, shown on the
                    // addon Services page only, never to the customer.
                    "seized_reason" => $_POST["seized_reason"] ?? "",
                    "shaped_bandwidth_mbps" => $_POST["shaped_bandwidth_mbps"] ?? "",
                    "shape_type" => $_POST["shape_type"] ?? "",
                    // Round 3: the service group (panel dropdown). The
                    // group name is resolved from the panel list at save
                    // (never trusted from the posted form); the panel
                    // push below refreshes it from the panel's answer.
                    "service_group_id" => $_POST["service_group_id"] ?? "",
                    "service_group_name" => autods_addon_group_name_for_id(
                        autods_addon_client(), (string)($_POST["service_group_id"] ?? "")),
                ]);
                AutodsModuleLog::log("actions", "Service record updated by admin",
                    $serviceId, $clientId > 0 ? $clientId : null);
                $notice = "Service record saved.";
                // Service group: feed the panel basis cascade (round 3) —
                // best effort only; a panel failure never fails the save.
                $notice .= autods_addon_push_service_group($serviceId, (string)($_POST["service_group_id"] ?? ""));
                // Shape box filled? Check the device and apply when missing.
                if ($updated && $updated->shaped_bandwidth_mbps !== null
                    && (float)$updated->shaped_bandwidth_mbps > 0 && !empty($updated->shape_type)) {
                    $result = AutodsShape::checkAndApply(
                        autods_addon_client(), $serviceId,
                        $clientId > 0 ? $clientId : null,
                        (float)$updated->shaped_bandwidth_mbps, (string)$updated->shape_type
                    );
                    $notice .= " Shape: " . $result["message"];
                }
            }
        } elseif ($action === "packages") {
            if (isset($_POST["autods_save_settings"])) {
                $currency = (string)($_POST["currency"] ?? "");
                if (!AutodsModuleSettings::setCurrency($currency)) {
                    $notice = "Please choose a currency (تومان or ریال).";
                } else {
                    AutodsModuleSettings::setVatEnabled(isset($_POST["vat_enabled"]));
                    AutodsModuleLog::log("actions",
                        "Currency/VAT settings saved: {$currency}, VAT " . (AutodsModuleSettings::isVatEnabled() ? "on" : "off"));
                    $notice = "Currency and VAT settings saved.";
                }
            } elseif (isset($_POST["autods_save_package"])) {
                if (AutodsModuleSettings::getCurrency() === null) {
                    $notice = "Choose a currency first — packages cannot be saved until the currency is set.";
                } else {
                    $packageId = (int)($_POST["package_id"] ?? 0);
                    $ok = $packageId > 0
                        ? AutodsPackages::update($packageId, (string)$_POST["name"], (float)$_POST["traffic_gb"], (float)$_POST["price"], isset($_POST["active"]))
                        : AutodsPackages::create((string)$_POST["name"], (float)$_POST["traffic_gb"], (float)$_POST["price"], isset($_POST["active"])) > 0;
                    $notice = $ok ? "Package saved." : "Package could not be saved — check the name, traffic amount (> 0) and price (>= 0).";
                    if ($ok) {
                        AutodsModuleLog::log("actions", "Traffic package saved: " . (string)$_POST["name"]);
                    }
                }
            } elseif (isset($_POST["autods_delete_package"])) {
                $deleted = AutodsPackages::delete((int)($_POST["package_id"] ?? 0));
                $notice = $deleted ? "Package deleted." : "Package not found.";
            } elseif (isset($_POST["autods_save_visibility"])) {
                foreach (["show_usage_graph", "show_usage_log", "show_purchase_log"] as $key) {
                    AutodsModuleSettings::setVisibility($key, isset($_POST[$key]));
                }
                AutodsModuleLog::log("actions", "Customer visibility settings saved",
                    null, null, [
                        "show_usage_graph" => AutodsModuleSettings::isShowUsageGraph(),
                        "show_usage_log" => AutodsModuleSettings::isShowUsageLog(),
                        "show_purchase_log" => AutodsModuleSettings::isShowPurchaseLog(),
                    ]);
                $notice = "Customer visibility settings saved.";
            }
        } elseif ($action === "webhooks") {
            if (isset($_POST["autods_save_webhooks_incoming"])) {
                AutodsModuleSettings::setInboundWebhookEnabled(isset($_POST["inbound_enabled"]));
                $interval = (int)($_POST["sync_interval_minutes"] ?? AutodsModuleSettings::SYNC_INTERVAL_DEFAULT);
                if (!AutodsModuleSettings::setSyncIntervalMinutes($interval)) {
                    $notice = "Sync interval must be between 1 and 60 minutes.";
                } else {
                    $notice = "Incoming webhook settings saved.";
                }
                AutodsModuleLog::log("actions", "Incoming webhook settings saved",
                    null, null, ["enabled" => AutodsModuleSettings::isInboundWebhookEnabled(), "interval" => AutodsModuleSettings::getSyncIntervalMinutes()]);
            } elseif (isset($_POST["autods_save_webhooks_outgoing"])) {
                AutodsModuleSettings::setOutboundWebhookEnabled(isset($_POST["outbound_enabled"]));
                AutodsModuleSettings::setOutboundUrl((string)($_POST["outbound_url"] ?? ""));
                if (isset($_POST["clear_secret_override"])) {
                    AutodsModuleSettings::setOutboundSecretOverride("");
                } elseif (trim((string)($_POST["outbound_secret"] ?? "")) !== "") {
                    AutodsModuleSettings::setOutboundSecretOverride((string)$_POST["outbound_secret"]);
                }
                foreach (AutodsModuleSettings::OUTBOUND_EVENTS as $ev) {
                    AutodsModuleSettings::setOutboundEventEnabled($ev, isset($_POST["event_" . $ev]));
                }
                AutodsModuleLog::log("actions", "Outgoing webhook settings saved");
                $notice = "Outgoing webhook settings saved.";
            } elseif (isset($_POST["autods_test_webhook"])) {
                $result = AutodsWebhookSender::testSend();
                $notice = $result["sent"]
                    ? "Test send succeeded."
                    : "Test send failed: " . $result["error"];
            }
        } elseif ($action === "settings") {
            // API connection settings (mod_autods_settings: autods_api_base_url
            // / autods_api_secret / autods_api_key_id). All-or-nothing: on
            // any invalid input nothing is written. The secret field is
            // blank on load by design — empty keeps the stored secret (same
            // pattern as the webhook secret override); a secret is required
            // only when none is stored yet.
            if (isset($_POST["autods_save_api_connection"])) {
                $baseUrl = trim((string)($_POST["api_base_url"] ?? ""));
                $secretPosted = trim((string)($_POST["api_secret"] ?? ""));
                $keyId = trim((string)($_POST["api_key_id"] ?? ""));
                $secretStored = AutodsModuleSettings::getApiSecret() !== "";
                $errors = [];
                if ($baseUrl === "") {
                    $errors[] = "API base URL is required.";
                } else {
                    $parts = parse_url($baseUrl);
                    $scheme = strtolower((string)($parts["scheme"] ?? ""));
                    if (!is_array($parts) || empty($parts["host"])
                        || ($scheme !== "http" && $scheme !== "https")) {
                        $errors[] = "API base URL must be a valid http(s) URL with a host, e.g. https://autods.example.com.";
                    }
                }
                if ($secretPosted === "" && !$secretStored) {
                    $errors[] = "API secret is required — no secret is stored yet.";
                }
                if ($keyId === "") {
                    $errors[] = "API key id is required.";
                } elseif (strpos($keyId, "ak_") !== 0 || strlen($keyId) < 4 || strlen($keyId) > 40) {
                    // The backend issues key ids as "ak_" + 24 hex chars
                    // (services_round3.py); the column holds at most 40.
                    $errors[] = "API key id must start with ak_ (as issued in the AutoDS panel, e.g. ak_…).";
                }
                if ($errors !== []) {
                    $notice = "Error: " . implode(" ", $errors) . " Nothing was saved.";
                } else {
                    AutodsModuleSettings::setApiBaseUrl($baseUrl);
                    if ($secretPosted !== "") {
                        AutodsModuleSettings::setApiSecret($secretPosted);
                    }
                    AutodsModuleSettings::setApiKeyId($keyId);
                    // The secret value is never logged — only whether it changed.
                    AutodsModuleLog::log("actions", "API connection settings saved",
                        null, null, [
                            "api_base_url" => $baseUrl,
                            "api_key_id" => $keyId,
                            "api_secret_changed" => $secretPosted !== "",
                        ]);
                    $notice = "API connection settings saved.";
                }
            }
        }
    } catch (\Throwable $e) {
        $notice = "Error: " . Redact::text($e->getMessage());
        AutodsModuleLog::log("errors", "Addon admin action failed", null, null,
            ["error" => Redact::text($e->getMessage())]);
    }
    return $notice;
}

function autods_addon_output($vars)
{
    $lib = __DIR__ . "/../../servers/autods_traffic/lib/";
    require_once $lib . "Outbox.php";
    require_once $lib . "ServiceRecords.php";
    require_once $lib . "ModuleLog.php";
    require_once $lib . "ModuleSettings.php";
    require_once $lib . "Packages.php";
    require_once $lib . "TrafficRecords.php";
    require_once $lib . "ShapeCheck.php";
    require_once $lib . "StatusLabels.php";
    require_once $lib . "PanelLists.php";
    require_once $lib . "WebhookDeliveries.php";
    require_once $lib . "WebhookReceiver.php";
    require_once $lib . "WebhookSender.php";
    require_once $lib . "Redact.php";
    if (!class_exists("AutodsClient")) {
        require_once $lib . "AutodsClient.php";
    }

    $action = $_GET["action"] ?? "queue";
    $notice = "";
    if (($_SERVER["REQUEST_METHOD"] ?? "GET") === "POST") {
        $notice = autods_addon_handle_post($action);
    }
    // $autods_notice is read by the templates.
    $autods_notice = $notice;

    echo '<div class="autods-addon">';
    echo "<h2>AutoDS Traffic</h2>";
    include __DIR__ . "/templates/nav.php";

    if ($action === "panel") {
        include __DIR__ . "/templates/panel.php";
    } elseif ($action === "services") {
        include __DIR__ . "/templates/services.php";
    } elseif ($action === "packages") {
        include __DIR__ . "/templates/packages.php";
    } elseif ($action === "logs") {
        include __DIR__ . "/templates/logs.php";
    } elseif ($action === "webhooks") {
        include __DIR__ . "/templates/webhooks.php";
    } elseif ($action === "settings") {
        include __DIR__ . "/templates/settings.php";
    } elseif ($action === "help") {
        include __DIR__ . "/templates/help.php";
    } elseif ($action === "about") {
        include __DIR__ . "/templates/about.php";
    } else {
        include __DIR__ . "/templates/queue.php";
    }

    echo "</div>";
}
