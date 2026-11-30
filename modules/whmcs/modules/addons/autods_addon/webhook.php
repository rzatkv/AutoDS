<?php
/**
 * AutoDS -> WHMCS usage webhook endpoint (brief §9.16a + §9.17a).
 *
 * AutoDS POSTs per-service/per-customer traffic usage here every N
 * minutes (default 5, changeable in Settings) with the same HMAC signing
 * as the existing WHMCS API. This file is the RECEIVING end; all
 * verification and storage lives in lib/WebhookReceiver.php.
 *
 * URL (copy into the AutoDS outbound webhook settings):
 *   {whmcs_url}/modules/addons/autods_addon/webhook.php
 *
 * The file bootstraps WHMCS (init.php, three levels up) so Capsule and
 * decrypt() are available. It emits JSON only, and fails closed: any
 * verification failure returns 4xx and stores nothing.
 */

$init = __DIR__ . "/../../../init.php";
if (!file_exists($init)) {
    http_response_code(500);
    header("Content-Type: application/json");
    echo json_encode(["ok" => false, "error" => "WHMCS init.php not found"]);
    exit;
}
require $init;

$lib = __DIR__ . "/../servers/autods_traffic/lib/";
require_once $lib . "ServiceRecords.php";
require_once $lib . "ModuleLog.php";
require_once $lib . "ModuleSettings.php";
require_once $lib . "TrafficRecords.php";
require_once $lib . "Redact.php";
require_once $lib . "WebhookDeliveries.php";
require_once $lib . "WebhookReceiver.php";

// Lower-cased header map (getallheaders() is Apache-only; $_SERVER works everywhere).
$headers = [];
if (function_exists("getallheaders")) {
    foreach ((array)getallheaders() as $name => $value) {
        $headers[strtolower((string)$name)] = (string)$value;
    }
}
foreach ($_SERVER as $key => $value) {
    if (strpos($key, "HTTP_") === 0) {
        $name = strtolower(str_replace("_", "-", substr($key, 5)));
        if (!isset($headers[$name])) {
            $headers[$name] = (string)$value;
        }
    }
}

$method = (string)($_SERVER["REQUEST_METHOD"] ?? "GET");
$path = (string)parse_url((string)($_SERVER["REQUEST_URI"] ?? ""), PHP_URL_PATH);
$rawBody = (string)file_get_contents("php://input");
$remoteAddr = (string)($_SERVER["REMOTE_ADDR"] ?? "");

try {
    [$status, $response] = AutodsWebhookReceiver::handle($method, $path, $rawBody, $headers, $remoteAddr);
} catch (\Throwable $e) {
    $status = 500;
    $response = ["ok" => false, "error" => "internal error"];
    try {
        AutodsModuleLog::log("webhook", "Inbound webhook failed with an internal error", null, null,
            ["error" => Redact::text($e->getMessage())]);
    } catch (\Throwable $ignored) {
        // logging must never mask the 500
    }
}

http_response_code($status);
header("Content-Type: application/json");
echo json_encode($response, JSON_UNESCAPED_UNICODE);
