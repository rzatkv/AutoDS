<?php
/**
 * AutodsWebhookSender: the OUTGOING end — WHMCS -> AutoDS event pushes
 * (brief §9.17b).
 *
 * On these WHMCS events (hooks.php) the module POSTs to the AutoDS
 * inbound endpoint (POST /api/v1/webhooks/inbound — full URL configured
 * in the addon Webhooks settings, default derived from the first active
 * AutoDS server record):
 *   service_purchased — AfterModuleCreate
 *   service_cancelled — AfterModuleTerminate
 *   service_suspended — AfterModuleSuspend
 *   client_updated    — ClientEdit
 *
 * Signing — the SAME scheme as the existing WHMCS API signing
 * (lib/AutodsClient.php / whmcs_verify.py):
 *   Headers:  X-AutoDS-Timestamp, X-AutoDS-Nonce, X-AutoDS-Signature
 *             (+ X-API-Key with the API user when known, and an
 *             Idempotency-Key so a retried delivery is deduplicated)
 *   Signature: HMAC-SHA256(secret, "POST|<path>|<timestamp>|<nonce>|<sha256(body)>")
 *   Secret:    the module API secret from the server record, unless the
 *             admin set an override in the Webhooks settings.
 *
 * Delivery: up to 3 attempts with 1s / 2s backoff (bounded retry). Every
 * send — success or failure, with attempts — is logged under category
 * "webhook" and recorded in the delivery log (direction "outbound").
 * A failed send never breaks the hook that triggered it.
 *
 * Event payload (JSON body):
 *   {
 *     "event": "service_purchased",
 *     "sent_at": "2026-11-30T16:10:00+00:00",
 *     "whmcs_service_id": 123,
 *     "whmcs_client_id": 45,
 *     "service_public_id": "ADS-SRV-2026-000001",
 *     "data": { ...event-specific fields... }
 *   }
 */
class AutodsWebhookSender
{
    public const MAX_ATTEMPTS = 3;
    public const TIMEOUT_SECONDS = 10;

    /** Signing secret: settings override, else the server-record secret. */
    public static function secret(): ?string
    {
        $override = AutodsModuleSettings::getOutboundSecretOverride();
        if ($override !== "") {
            return $override;
        }
        return AutodsWebhookReceiver::secret();
    }

    /** API user for the X-API-Key header (server username, when known). */
    public static function apiUser(): string
    {
        try {
            $server = \WHMCS\Database\Capsule::table("tblservers")
                ->where("type", "autods_traffic")->where("active", 1)->first();
        } catch (\Throwable $ignored) {
            return "";
        }
        return $server ? (string)$server->username : "";
    }

    /**
     * Send one event. Returns ["sent" => bool, "attempts" => int, "error" => string].
     * Never throws; all outcomes are logged under "webhook".
     */
    public static function send(string $event, int $whmcsServiceId, int $whmcsClientId, array $data = []): array
    {
        if (!AutodsModuleSettings::isOutboundWebhookEnabled()) {
            return ["sent" => false, "attempts" => 0, "error" => "outbound webhooks are disabled"];
        }
        if (!AutodsModuleSettings::isOutboundEventEnabled($event)) {
            return ["sent" => false, "attempts" => 0, "error" => "event '{$event}' is disabled"];
        }
        $url = AutodsModuleSettings::getOutboundUrl();
        $secret = self::secret();
        if ($url === "" || $secret === null) {
            AutodsModuleLog::log("webhook", "Outbound webhook NOT sent ({$event}): endpoint URL or secret not configured",
                $whmcsServiceId > 0 ? $whmcsServiceId : null, $whmcsClientId > 0 ? $whmcsClientId : null);
            AutodsWebhookDeliveries::record("outbound", $event, $url, "failed", 0, "endpoint URL or secret not configured");
            return ["sent" => false, "attempts" => 0, "error" => "endpoint URL or secret not configured"];
        }

        $record = $whmcsServiceId > 0 ? AutodsServiceRecords::getByWhmcsServiceId($whmcsServiceId) : null;
        $payload = [
            "event" => $event,
            "sent_at" => date("c"),
            "whmcs_service_id" => $whmcsServiceId,
            "whmcs_client_id" => $whmcsClientId,
            "service_public_id" => $record ? $record->autods_service_id : "",
            "data" => $data,
        ];
        $body = json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        $path = (string)parse_url($url, PHP_URL_PATH);
        if ($path === "") {
            $path = "/";
        }
        $timestamp = (string)time();
        $nonce = bin2hex(random_bytes(16));
        $signature = hash_hmac("sha256",
            implode("|", ["POST", $path, $timestamp, $nonce, hash("sha256", $body)]),
            $secret);
        $idempotencyKey = hash("sha256", $event . "|" . $whmcsServiceId . "|" . $whmcsClientId . "|" . $timestamp . "|" . $nonce);

        $headers = [
            "Content-Type: application/json",
            "Accept: application/json",
            "X-AutoDS-Timestamp: {$timestamp}",
            "X-AutoDS-Nonce: {$nonce}",
            "X-AutoDS-Signature: {$signature}",
            "Idempotency-Key: {$idempotencyKey}",
        ];
        $apiUser = self::apiUser();
        if ($apiUser !== "") {
            $headers[] = "X-API-Key: {$apiUser}";
        }

        $attempts = 0;
        $lastError = "";
        while ($attempts < self::MAX_ATTEMPTS) {
            $attempts++;
            $ch = curl_init($url);
            curl_setopt_array($ch, [
                CURLOPT_CUSTOMREQUEST => "POST",
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_HTTPHEADER => $headers,
                CURLOPT_POSTFIELDS => $body,
                CURLOPT_TIMEOUT => self::TIMEOUT_SECONDS,
                CURLOPT_CONNECTTIMEOUT => 5,
                CURLOPT_SSL_VERIFYPEER => true,
                CURLOPT_SSL_VERIFYHOST => 2,
            ]);
            $responseBody = curl_exec($ch);
            $errno = curl_errno($ch);
            $httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
            curl_close($ch);
            if ($responseBody !== false && $errno === 0 && $httpCode < 400) {
                AutodsModuleLog::log("webhook",
                    "Outbound webhook sent ({$event}) to AutoDS — attempt {$attempts}, HTTP {$httpCode}",
                    $whmcsServiceId > 0 ? $whmcsServiceId : null, $whmcsClientId > 0 ? $whmcsClientId : null,
                    ["url" => $url, "attempts" => $attempts, "http_code" => $httpCode]);
                AutodsWebhookDeliveries::record("outbound", $event, $url, "success", $attempts, "HTTP {$httpCode}");
                return ["sent" => true, "attempts" => $attempts, "error" => ""];
            }
            $lastError = $errno !== 0 ? "curl error {$errno}" : "HTTP {$httpCode}";
            if ($attempts < self::MAX_ATTEMPTS) {
                sleep($attempts); // backoff: 1s, then 2s
            }
        }
        AutodsModuleLog::log("webhook",
            "Outbound webhook FAILED ({$event}) after {$attempts} attempts: {$lastError}",
            $whmcsServiceId > 0 ? $whmcsServiceId : null, $whmcsClientId > 0 ? $whmcsClientId : null,
            ["url" => $url, "attempts" => $attempts, "error" => $lastError]);
        AutodsWebhookDeliveries::record("outbound", $event, $url, "failed", $attempts, $lastError);
        return ["sent" => false, "attempts" => $attempts, "error" => $lastError];
    }

    /** Test send from the addon Webhooks settings page (event "webhook.test"). */
    public static function testSend(): array
    {
        if (!AutodsModuleSettings::isOutboundWebhookEnabled()) {
            return ["sent" => false, "attempts" => 0, "error" => "outbound webhooks are disabled — enable them first"];
        }
        $url = AutodsModuleSettings::getOutboundUrl();
        $secret = self::secret();
        if ($url === "" || $secret === null) {
            return ["sent" => false, "attempts" => 0, "error" => "endpoint URL or secret not configured"];
        }
        // The test bypasses the per-event toggle (there is no "webhook.test"
        // toggle) but still honours the overall switch, URL and secret.
        $body = json_encode([
            "event" => "webhook.test",
            "sent_at" => date("c"),
            "whmcs_service_id" => 0,
            "whmcs_client_id" => 0,
            "service_public_id" => "",
            "data" => ["test" => true],
        ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        $path = (string)parse_url($url, PHP_URL_PATH);
        if ($path === "") {
            $path = "/";
        }
        $timestamp = (string)time();
        $nonce = bin2hex(random_bytes(16));
        $signature = hash_hmac("sha256",
            implode("|", ["POST", $path, $timestamp, $nonce, hash("sha256", $body)]),
            $secret);
        $headers = [
            "Content-Type: application/json",
            "Accept: application/json",
            "X-AutoDS-Timestamp: {$timestamp}",
            "X-AutoDS-Nonce: {$nonce}",
            "X-AutoDS-Signature: {$signature}",
        ];
        $apiUser = self::apiUser();
        if ($apiUser !== "") {
            $headers[] = "X-API-Key: {$apiUser}";
        }
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_CUSTOMREQUEST => "POST",
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_POSTFIELDS => $body,
            CURLOPT_TIMEOUT => self::TIMEOUT_SECONDS,
            CURLOPT_CONNECTTIMEOUT => 5,
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
        ]);
        $responseBody = curl_exec($ch);
        $errno = curl_errno($ch);
        $httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
        $ok = $responseBody !== false && $errno === 0 && $httpCode < 400;
        $detail = $ok ? "HTTP {$httpCode}" : ($errno !== 0 ? "curl error {$errno}" : "HTTP {$httpCode}");
        AutodsModuleLog::log("webhook",
            $ok ? "Outbound webhook test-send succeeded — {$detail}" : "Outbound webhook test-send FAILED — {$detail}",
            null, null, ["url" => $url]);
        AutodsWebhookDeliveries::record("outbound", "webhook.test", $url, $ok ? "success" : "failed", 1, $detail);
        return ["sent" => $ok, "attempts" => 1, "error" => $ok ? "" : $detail];
    }
}
