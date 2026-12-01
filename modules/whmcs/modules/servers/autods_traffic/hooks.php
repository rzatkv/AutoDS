<?php
/**
 * AutoDS hooks (verified names and parameters from docs/05 §4).
 * Hooks only REACT: they enqueue outbox events; provisioning work stays in the
 * module functions (docs/05 §4 rule).
 */

if (!defined("WHMCS")) {
    die("This file cannot be accessed directly");
}

require_once __DIR__ . "/lib/Outbox.php";
require_once __DIR__ . "/lib/Mapper.php";
require_once __DIR__ . "/lib/ServiceRecords.php";
require_once __DIR__ . "/lib/ModuleLog.php";
require_once __DIR__ . "/lib/Redact.php";
require_once __DIR__ . "/lib/ModuleSettings.php";
require_once __DIR__ . "/lib/WebhookDeliveries.php";
require_once __DIR__ . "/lib/TrafficRecords.php";
require_once __DIR__ . "/lib/WebhookReceiver.php";
require_once __DIR__ . "/lib/WebhookSender.php";

add_hook("AfterModuleCreate", 1, function (array $params) {
    AutodsOutbox::enqueue("create", (int)$params["serviceid"], AutodsMapper::payloadFor("create", $params));
    // Brief §9.1: the service record (ADS-SRV-YYYY-NNNNNN) is created in
    // the SEPARATE mod_autods_service_records table as soon as the
    // customer buys the service.
    try {
        $record = AutodsServiceRecords::createForService(
            (int)$params["serviceid"],
            (int)($params["userid"] ?? $params["clientsdetails"]["userid"] ?? 0),
            (string)($params["domain"] ?? $params["configoption1"] ?? "")
        );
        AutodsModuleLog::log("actions",
            "Service record created: " . ($record ? $record->autods_service_id : "?"),
            (int)$params["serviceid"]);
        // Brief §9.17b: WHMCS -> AutoDS event push (never breaks creation).
        try {
            AutodsWebhookSender::send("service_purchased", (int)$params["serviceid"],
                (int)($params["userid"] ?? $params["clientsdetails"]["userid"] ?? 0),
                ["package" => (string)($params["domain"] ?? $params["configoption1"] ?? "")]);
        } catch (\Throwable $ignored) {
            // sending is best-effort; the failure is logged by the sender
        }
    } catch (\Throwable $e) {
        AutodsModuleLog::log("errors", "Service record creation failed (hook)",
            (int)$params["serviceid"], null,
            ["error" => Redact::text($e->getMessage())]);
    }
});

add_hook("AfterModuleSuspend", 1, function (array $params) {
    AutodsOutbox::enqueue("suspend", (int)$params["serviceid"], AutodsMapper::payloadFor("suspend", $params));
    AutodsServiceRecords::setStatus((int)$params["serviceid"], "inactive");
    AutodsModuleLog::log("actions", "Service suspended", (int)$params["serviceid"]);
    try {
        AutodsWebhookSender::send("service_suspended", (int)$params["serviceid"],
            (int)($params["userid"] ?? 0));
    } catch (\Throwable $ignored) {
    }
});

add_hook("AfterModuleUnsuspend", 1, function (array $params) {
    AutodsOutbox::enqueue("unsuspend", (int)$params["serviceid"], AutodsMapper::payloadFor("unsuspend", $params));
    AutodsServiceRecords::setStatus((int)$params["serviceid"], "active");
    AutodsModuleLog::log("actions", "Service unsuspended", (int)$params["serviceid"]);
});

add_hook("AfterModuleTerminate", 1, function (array $params) {
    AutodsOutbox::enqueue("terminate", (int)$params["serviceid"], AutodsMapper::payloadFor("terminate", $params));
    AutodsServiceRecords::setStatus((int)$params["serviceid"], "inactive");
    AutodsModuleLog::log("actions", "Service terminated", (int)$params["serviceid"]);
    try {
        AutodsWebhookSender::send("service_cancelled", (int)$params["serviceid"],
            (int)($params["userid"] ?? 0));
    } catch (\Throwable $ignored) {
    }
});

add_hook("AfterModuleChangePackage", 1, function (array $params) {
    AutodsOutbox::enqueue("change_package", (int)$params["serviceid"], AutodsMapper::payloadFor("change_package", $params));
});

// docs/05 §4: there is NO AfterModuleRenew hook in WHMCS; renew notifications are
// handled by InvoicePaid detection which only marks a paid renewal.
// Working agreement rule 5: use localAPI('GetInvoice') — no tblinvoiceitems.
add_hook("InvoicePaid", 1, function (array $vars) {
    $invoiceId = (int)($vars["invoiceid"] ?? 0);
    if ($invoiceId <= 0) {
        return;
    }
    try {
        if (!function_exists("localAPI")) {
            return;
        }
        $result = localAPI("GetInvoice", ["invoiceid" => $invoiceId]);
        if (!is_array($result) || ($result["result"] ?? "") !== "success") {
            logModuleCall("autods_traffic", "InvoicePaid", ["invoiceid" => $invoiceId], "GetInvoice failed: " . Redact::text((string)($result["message"] ?? "unknown error")));
            return;
        }
        $items = $result["items"]["item"] ?? $result["items"] ?? [];
        // GetInvoice may return a single item as an associative array, not a list.
        if (isset($items["relid"])) {
            $items = [$items];
        }
        if (!is_array($items)) {
            return;
        }
        foreach ($items as $item) {
            if (!is_array($item)) {
                continue;
            }
            if (strtolower((string)($item["type"] ?? "")) !== "hosting") {
                continue;
            }
            $sid = (int)($item["relid"] ?? 0);
            if ($sid <= 0) {
                continue;
            }
            AutodsOutbox::enqueue("renew", $sid, [
                "whmcs_service_id" => $sid,
                "paid_invoice_id" => $invoiceId,
            ]);
        }
    } catch (\Throwable $e) {
        logModuleCall("autods_traffic", "InvoicePaid", ["invoiceid" => $invoiceId], Redact::text($e->getMessage()));
    }
});

// Enqueue a sync when service fields change (package, dates, status, custom fields).
// Working agreement rule 5, corrected: the ServiceEdit hook provides only
// userid and serviceid, so the full service data is fetched with the
// documented localAPI('GetClientsProducts'). No tblhosting access.
add_hook("ServiceEdit", 1, function (array $params) {
    $serviceId = (int)($params["serviceid"] ?? 0);
    if ($serviceId <= 0) {
        return;
    }
    try {
        if (!function_exists("localAPI")) {
            logModuleCall("autods_traffic", "ServiceEdit", ["serviceid" => $serviceId], "localAPI not available — change_package not enqueued");
            return;
        }
        $result = localAPI("GetClientsProducts", ["serviceid" => $serviceId]);
        if (!is_array($result) || ($result["result"] ?? "") !== "success") {
            logModuleCall("autods_traffic", "ServiceEdit", ["serviceid" => $serviceId], "GetClientsProducts failed: " . Redact::text((string)($result["message"] ?? "unknown error")));
            return;
        }
        $products = $result["products"]["product"] ?? [];
        // A single result may be returned as one associative array, not a list.
        if (isset($products["id"])) {
            $products = [$products];
        }
        if (!is_array($products) || $products === []) {
            logModuleCall("autods_traffic", "ServiceEdit", ["serviceid" => $serviceId], "GetClientsProducts returned no service — change_package not enqueued");
            return;
        }
        $product = $products[0];
        $quotaGb = null;
        $options = $product["configoptions"]["configoption"] ?? [];
        if (isset($options["option"])) {
            $options = [$options];
        }
        foreach ($options as $opt) {
            if (!is_array($opt)) {
                continue;
            }
            if ((string)($opt["option"] ?? "") === "Monthly Quota (GB)") {
                $quotaGb = (int)($opt["value"] ?? 0);
                break;
            }
        }
        if ($quotaGb === null || $quotaGb <= 0) {
            logModuleCall("autods_traffic", "ServiceEdit", ["serviceid" => $serviceId], "Monthly Quota (GB) config option missing or zero — change_package not enqueued");
            return;
        }
        $payload = [
            "whmcs_service_id" => $serviceId,
            "whmcs_client_id" => (int)($params["userid"] ?? $product["clientid"] ?? 0),
            "package" => $quotaGb,
            "billing_cycle" => AutodsMapper::billingCycle((string)($product["billingcycle"] ?? "")),
            "next_due_date" => (string)($product["nextduedate"] ?? ""),
            "whmcs_status" => AutodsMapper::status((string)($product["status"] ?? "")),
        ];
        AutodsOutbox::enqueue("change_package", $serviceId, $payload);
    } catch (\Throwable $e) {
        logModuleCall("autods_traffic", "ServiceEdit", ["serviceid" => $serviceId], Redact::text($e->getMessage()));
    }
});

// Brief §9.17b: WHMCS -> AutoDS event push when a client is updated.
add_hook("ClientEdit", 1, function (array $params) {
    $userId = (int)($params["userid"] ?? 0);
    if ($userId <= 0) {
        return;
    }
    try {
        AutodsModuleLog::log("actions", "Client updated", null, $userId);
        AutodsWebhookSender::send("client_updated", 0, $userId, [
            "firstname" => (string)($params["firstname"] ?? ""),
            "lastname" => (string)($params["lastname"] ?? ""),
            "email" => (string)($params["email"] ?? ""),
        ]);
    } catch (\Throwable $ignored) {
        // sending is best-effort; the failure is logged by the sender
    }
});

// Daily cron flush of the outbox queue.
// Working agreement rule 5: use module-owned settings from
// mod_autods_settings via AutodsModuleSettings — no tblservers.
// Keys are set by the admin: autods_api_base_url, autods_api_secret,
// autods_api_key_id. If any is missing, log and skip the flush.
add_hook("DailyCronJob", 1, function () {
    try {
        $baseUrl = trim((string)(AutodsModuleSettings::get("autods_api_base_url", "") ?? ""));
        $secret = (string)(AutodsModuleSettings::get("autods_api_secret", "") ?? "");
        $keyId = AutodsModuleSettings::getApiKeyId();
        if ($baseUrl === "" || $secret === "" || $keyId === "") {
            logModuleCall("autods_traffic", "DailyCronJob", [], "AutoDS API base URL, secret or key id (autods_api_key_id) not configured in module settings — outbox flush skipped");
            return;
        }
        $parts = parse_url($baseUrl);
        if (!is_array($parts) || empty($parts["host"])) {
            logModuleCall("autods_traffic", "DailyCronJob", [], "AutoDS API base URL is not a valid URL — outbox flush skipped");
            return;
        }
        $scheme = strtolower((string)($parts["scheme"] ?? "https"));
        if ($scheme !== "http" && $scheme !== "https") {
            $scheme = "https";
        }
        $port = (int)($parts["port"] ?? ($scheme === "https" ? 443 : 80));
        $pathPrefix = trim((string)($parts["path"] ?? ""), "/");
        require_once __DIR__ . "/lib/AutodsClient.php";
        require_once __DIR__ . "/lib/Redact.php";
        $client = new AutodsClient(
            $scheme,
            (string)$parts["host"],
            $port,
            "",
            $secret,
            $pathPrefix,
            $keyId
        );
        AutodsOutbox::flushDue($client);
    } catch (\Throwable $e) {
        logModuleCall("autods_traffic", "DailyCronJob", [], Redact::text($e->getMessage()));
    }
});
