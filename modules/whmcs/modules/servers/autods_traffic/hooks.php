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

use WHMCS\Database\Capsule;

add_hook("AfterModuleCreate", 1, function (array $params) {
    AutodsOutbox::enqueue("create", (int)$params["serviceid"], AutodsMapper::payloadFor("create", $params));
});

add_hook("AfterModuleSuspend", 1, function (array $params) {
    AutodsOutbox::enqueue("suspend", (int)$params["serviceid"], AutodsMapper::payloadFor("suspend", $params));
});

add_hook("AfterModuleUnsuspend", 1, function (array $params) {
    AutodsOutbox::enqueue("unsuspend", (int)$params["serviceid"], AutodsMapper::payloadFor("unsuspend", $params));
});

add_hook("AfterModuleTerminate", 1, function (array $params) {
    AutodsOutbox::enqueue("terminate", (int)$params["serviceid"], AutodsMapper::payloadFor("terminate", $params));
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
