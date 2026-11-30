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

use WHMCS\Database\Capsule;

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
add_hook("InvoicePaid", 1, function (array $vars) {
    $invoiceId = (int)($vars["invoiceid"] ?? 0);
    if ($invoiceId <= 0) {
        return;
    }
    try {
        $serviceIds = Capsule::table("tblinvoiceitems")
            ->where("invoiceid", $invoiceId)
            ->where("type", "hosting")
            ->pluck("relid");
        foreach ($serviceIds as $sid) {
            AutodsOutbox::enqueue("renew", (int)$sid, [
                "whmcs_service_id" => (int)$sid,
                "paid_invoice_id" => $invoiceId,
            ]);
        }
    } catch (\Throwable $e) {
        logModuleCall("autods_traffic", "InvoicePaid", ["invoiceid" => $invoiceId], Redact::text($e->getMessage()));
    }
});

// Enqueue a sync when service fields change (package, dates, status, custom fields).
add_hook("ServiceEdit", 1, function (array $params) {
    $serviceId = (int)($params["serviceid"] ?? 0);
    if ($serviceId <= 0) {
        return;
    }
    try {
        $service = Capsule::table("tblhosting")->where("id", $serviceId)->first();
        if (!$service) {
            return;
        }
        AutodsOutbox::enqueue("change_package", $serviceId, [
            "whmcs_service_id" => $serviceId,
            "package" => (string)$service->packageid,
            "billing_cycle" => (string)$service->billingcycle,
            "next_due_date" => (string)$service->nextduedate,
            "status" => (string)$service->domainstatus,
        ]);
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
add_hook("DailyCronJob", 1, function () {
    try {
        // Build a client from the first enabled AutoDS server record, if any.
        $server = Capsule::table("tblservers")->where("type", "autods_traffic")->where("active", 1)->first();
        if (!$server) {
            return;
        }
        $params = [
            "serverhostname" => $server->hostname,
            "serverport" => $server->port ?: 443,
            "serverusername" => $server->username,
            "serverpassword" => decrypt($server->password),
            "serveraccesshash" => $server->accesshash,
            "serversecure" => $server->secure ? "on" : "off",
        ];
        require_once __DIR__ . "/lib/AutodsClient.php";
        require_once __DIR__ . "/lib/Redact.php";
        $client = new AutodsClient(
            $params["serversecure"] === "on" ? "https" : "http",
            $params["serverhostname"],
            (int)$params["serverport"],
            $params["serverusername"],
            $params["serverpassword"],
            $params["serveraccesshash"]
        );
        AutodsOutbox::flushDue($client);
    } catch (\Throwable $e) {
        logModuleCall("autods_traffic", "DailyCronJob", [], Redact::text($e->getMessage()));
    }
});
