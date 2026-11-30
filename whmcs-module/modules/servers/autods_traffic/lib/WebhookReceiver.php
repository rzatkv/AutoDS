<?php
/**
 * AutodsWebhookReceiver: the INCOMING end of the AutoDS -> WHMCS usage
 * push (brief §9.16a + §9.17a).
 *
 * The AutoDS side POSTs traffic usage for one service/customer every
 * N minutes (default 5, changeable in Settings) to the WHMCS endpoint
 * modules/addons/autods_addon/webhook.php. The push is HMAC-signed
 * EXACTLY like the existing WHMCS API (see whmcs_verify.py and
 * lib/AutodsClient.php):
 *
 *   Headers:  X-AutoDS-Timestamp (seconds since epoch)
 *             X-AutoDS-Nonce (32 hex chars, unique per request)
 *             X-AutoDS-Signature (lowercase hex HMAC-SHA256)
 *   Signature: HMAC-SHA256(secret, "POST|<path>|<timestamp>|<nonce>|<sha256(body)>")
 *             where <path> is the request path, e.g.
 *             /modules/addons/autods_addon/webhook.php (no query string),
 *             and <body> is the raw JSON request body.
 *   Checks:   all three headers present; timestamp within ±300 s;
 *             nonce >= 16 chars and never seen in the last 10 minutes
 *             (replay rejected); signature compared with hash_equals.
 *             The secret is the module API secret from the WHMCS server
 *             record (the same secret AutodsClient signs with).
 *   Optional: Idempotency-Key — a repeated key with the same body returns
 *             the original 200 response without re-applying the usage;
 *             the same key with a different body is a 409.
 *
 * FAIL CLOSED: any verification failure rejects the payload (401/403/
 * 409) and is logged under category "webhook" as an error — nothing is
 * stored. Every received webhook (success AND failure) is logged under
 * category "webhook" and recorded in the delivery log (direction
 * "inbound"). Accepted usage is stored as a usage record
 * (mod_autods_traffic_records, kind "usage") and the service record's
 * last-usage fields are updated.
 *
 * Payload contract (JSON body):
 *   {
 *     "service_public_id": "ADS-SRV-2026-000001",   // or whmcs_service_id
 *     "whmcs_service_id": 123,                       // at least one id required
 *     "whmcs_client_id": 45,
 *     "bytes_total": 123456789,      // REQUIRED, bytes used in this window
 *     "bytes_in": 60000000,          // optional
 *     "bytes_out": 63456789,         // optional
 *     "window_start": "2026-11-30T15:55:00Z",       // this 5-min window
 *     "window_end": "2026-11-30T16:00:00Z",
 *     "period_start": "2026-11-01",  // optional, billing period
 *     "period_end": "2026-12-01"
 *   }
 */
class AutodsWebhookReceiver
{
    public const TIMESTAMP_WINDOW = 300; // ±300 s, same as whmcs_verify.py
    public const NONCE_TTL = 600;        // nonces remembered 10 minutes

    public const NONCE_TABLE = "mod_autods_webhook_nonces";
    public const IDEMPOTENCY_TABLE = "mod_autods_webhook_processed";

    /** Signing secret: the module API secret from the server record. */
    public static function secret(): ?string
    {
        try {
            $server = \WHMCS\Database\Capsule::table("tblservers")
                ->where("type", "autods_traffic")->where("active", 1)->first();
        } catch (\Throwable $ignored) {
            return null;
        }
        if (!$server) {
            return null;
        }
        $secret = (string)decrypt($server->password);
        return $secret !== "" ? $secret : null;
    }

    public static function ensureTables(): void
    {
        if (!class_exists("Capsule")) {
            return;
        }
        $schema = \WHMCS\Database\Capsule::schema();
        if (!$schema->hasTable(self::NONCE_TABLE)) {
            $schema->create(self::NONCE_TABLE, function ($table) {
                $table->string("nonce", 64)->primary();
                $table->timestamp("created_at")->useCurrent();
                $table->index("created_at");
            });
        }
        if (!$schema->hasTable(self::IDEMPOTENCY_TABLE)) {
            $schema->create(self::IDEMPOTENCY_TABLE, function ($table) {
                $table->string("idempotency_key", 128)->primary();
                $table->string("body_hash", 64);
                $table->text("response_json");
                $table->timestamp("created_at")->useCurrent();
            });
        }
        AutodsWebhookDeliveries::ensureTable();
    }

    /** Verify the HMAC signature exactly like whmcs_verify.py. */
    public static function verify(string $method, string $path, string $rawBody, array $headers, string $secret): array
    {
        $timestamp = trim((string)($headers["x-autods-timestamp"] ?? ""));
        $nonce = trim((string)($headers["x-autods-nonce"] ?? ""));
        $signature = trim((string)($headers["x-autods-signature"] ?? ""));
        if ($timestamp === "" || $nonce === "" || $signature === "") {
            return ["ok" => false, "status" => 401, "error" => "missing authentication headers"];
        }
        if (!ctype_digit($timestamp) || abs(time() - (int)$timestamp) > self::TIMESTAMP_WINDOW) {
            return ["ok" => false, "status" => 401, "error" => "timestamp drift"];
        }
        if (strlen($nonce) < 16) {
            return ["ok" => false, "status" => 401, "error" => "invalid nonce"];
        }
        $bodyHash = hash("sha256", $rawBody);
        $message = implode("|", [strtoupper($method), $path, $timestamp, $nonce, $bodyHash]);
        $expected = hash_hmac("sha256", $message, $secret);
        if (!hash_equals($expected, strtolower($signature))) {
            return ["ok" => false, "status" => 401, "error" => "signature mismatch"];
        }
        return ["ok" => true, "status" => 200, "error" => ""];
    }

    /** Remember a nonce; false = replay (already seen within the TTL). */
    public static function rememberNonce(string $nonce): bool
    {
        try {
            self::ensureTables();
            $cutoff = date("Y-m-d H:i:s", time() - self::NONCE_TTL);
            \WHMCS\Database\Capsule::table(self::NONCE_TABLE)
                ->where("created_at", "<", $cutoff)->delete();
            $exists = \WHMCS\Database\Capsule::table(self::NONCE_TABLE)
                ->where("nonce", $nonce)->first();
            if ($exists) {
                return false;
            }
            \WHMCS\Database\Capsule::table(self::NONCE_TABLE)->insert([
                "nonce" => $nonce,
                "created_at" => date("Y-m-d H:i:s"),
            ]);
            return true;
        } catch (\Throwable $ignored) {
            return true; // never fail closed on the replay store itself
        }
    }

    /** Idempotency: stored response for a repeated key+body, or "conflict". */
    public static function idempotentReplay(string $key, string $bodyHash): ?array
    {
        if ($key === "") {
            return null;
        }
        try {
            $row = \WHMCS\Database\Capsule::table(self::IDEMPOTENCY_TABLE)
                ->where("idempotency_key", $key)->first();
            if (!$row) {
                return null;
            }
            if (!hash_equals((string)$row->body_hash, $bodyHash)) {
                return ["conflict" => true];
            }
            return json_decode((string)$row->response_json, true);
        } catch (\Throwable $ignored) {
            return null;
        }
    }

    public static function storeIdempotent(string $key, string $bodyHash, array $response): void
    {
        if ($key === "") {
            return;
        }
        try {
            \WHMCS\Database\Capsule::table(self::IDEMPOTENCY_TABLE)->insert([
                "idempotency_key" => $key,
                "body_hash" => $bodyHash,
                "response_json" => json_encode($response, JSON_UNESCAPED_UNICODE),
                "created_at" => date("Y-m-d H:i:s"),
            ]);
        } catch (\Throwable $ignored) {
            // duplicate key race: the first store wins
        }
    }

    /**
     * Handle one verified webhook call (headers already lower-cased).
     * Returns [httpStatus, responseArray]. Never throws: every failure
     * mode returns a status array and is logged under "webhook".
     */
    public static function handle(string $method, string $path, string $rawBody, array $headers, string $remoteAddr): array
    {
        if (!AutodsModuleSettings::isInboundWebhookEnabled()) {
            AutodsModuleLog::log("webhook", "Inbound webhook rejected: incoming webhooks are disabled in settings", null, null, ["source" => $remoteAddr]);
            AutodsWebhookDeliveries::record("inbound", "usage.push", $remoteAddr, "failed", 1, "incoming webhooks disabled");
            return [503, ["ok" => false, "error" => "incoming webhooks are disabled"]];
        }
        if (strtoupper($method) !== "POST") {
            return [405, ["ok" => false, "error" => "method not allowed"]];
        }
        $secret = self::secret();
        if ($secret === null) {
            AutodsModuleLog::log("webhook", "Inbound webhook rejected: no AutoDS server record / API secret configured", null, null, ["source" => $remoteAddr]);
            AutodsWebhookDeliveries::record("inbound", "usage.push", $remoteAddr, "failed", 1, "no API secret configured");
            return [503, ["ok" => false, "error" => "webhook not configured"]];
        }

        // 1. Verify the signature FIRST — fail closed, nothing stored.
        $check = self::verify($method, $path, $rawBody, $headers, $secret);
        if (!$check["ok"]) {
            AutodsModuleLog::log("webhook", "Inbound webhook REJECTED: " . $check["error"], null, null, ["source" => $remoteAddr]);
            AutodsWebhookDeliveries::record("inbound", "usage.push", $remoteAddr, "failed", 1, $check["error"]);
            return [$check["status"], ["ok" => false, "error" => $check["error"]]];
        }
        $nonce = trim((string)($headers["x-autods-nonce"] ?? ""));
        if (!self::rememberNonce($nonce)) {
            AutodsModuleLog::log("webhook", "Inbound webhook REJECTED: replayed nonce", null, null, ["source" => $remoteAddr]);
            AutodsWebhookDeliveries::record("inbound", "usage.push", $remoteAddr, "failed", 1, "replayed nonce");
            return [401, ["ok" => false, "error" => "replayed nonce"]];
        }

        // 2. Idempotency replay (same key + same body = original response).
        $idempotencyKey = trim((string)($headers["idempotency-key"] ?? ""));
        $bodyHash = hash("sha256", $rawBody);
        $replay = self::idempotentReplay($idempotencyKey, $bodyHash);
        if (is_array($replay) && !empty($replay["conflict"])) {
            AutodsModuleLog::log("webhook", "Inbound webhook REJECTED: Idempotency-Key reused with a different body", null, null, ["source" => $remoteAddr]);
            return [409, ["ok" => false, "error" => "idempotency key reused with different body"]];
        }
        if (is_array($replay)) {
            return [200, $replay];
        }

        // 3. Parse + validate the payload.
        $payload = json_decode($rawBody, true);
        if (!is_array($payload)) {
            AutodsModuleLog::log("webhook", "Inbound webhook REJECTED: invalid JSON body", null, null, ["source" => $remoteAddr]);
            AutodsWebhookDeliveries::record("inbound", "usage.push", $remoteAddr, "failed", 1, "invalid JSON body");
            return [400, ["ok" => false, "error" => "invalid JSON body"]];
        }
        $whmcsServiceId = (int)($payload["whmcs_service_id"] ?? 0);
        $whmcsClientId = (int)($payload["whmcs_client_id"] ?? 0);
        $publicId = trim((string)($payload["service_public_id"] ?? ""));
        $bytesTotal = $payload["bytes_total"] ?? null;
        if (($whmcsServiceId <= 0 && $publicId === "") || $bytesTotal === null || !is_numeric($bytesTotal) || (float)$bytesTotal < 0) {
            AutodsModuleLog::log("webhook", "Inbound webhook REJECTED: payload missing service id or bytes_total", $whmcsServiceId > 0 ? $whmcsServiceId : null, $whmcsClientId > 0 ? $whmcsClientId : null, ["source" => $remoteAddr]);
            AutodsWebhookDeliveries::record("inbound", "usage.push", $remoteAddr, "failed", 1, "invalid payload");
            return [400, ["ok" => false, "error" => "payload must carry a service id (whmcs_service_id or service_public_id) and a non-negative bytes_total"]];
        }

        // 4. Resolve the service record.
        $record = null;
        if ($whmcsServiceId > 0) {
            $record = AutodsServiceRecords::getByWhmcsServiceId($whmcsServiceId);
        }
        if (!$record && $publicId !== "") {
            $record = AutodsServiceRecords::getByAutodsId($publicId);
        }
        if (!$record) {
            AutodsModuleLog::log("webhook", "Inbound webhook REJECTED: unknown service", $whmcsServiceId > 0 ? $whmcsServiceId : null, $whmcsClientId > 0 ? $whmcsClientId : null, ["source" => $remoteAddr, "service_public_id" => $publicId]);
            AutodsWebhookDeliveries::record("inbound", "usage.push", $remoteAddr, "failed", 1, "unknown service");
            return [404, ["ok" => false, "error" => "unknown service"]];
        }
        $whmcsServiceId = (int)$record->whmcs_service_id;
        if ($whmcsClientId <= 0) {
            $whmcsClientId = (int)$record->whmcs_client_id;
        }

        // 5. Store the usage (this window) + update the service record.
        $usageGb = round((float)$bytesTotal / (1024 ** 3), 4);
        $windowEnd = trim((string)($payload["window_end"] ?? ""));
        $at = $windowEnd !== "" && strtotime($windowEnd) !== false
            ? date("Y-m-d H:i:s", strtotime($windowEnd))
            : date("Y-m-d H:i:s");
        AutodsTrafficRecords::storeLocal([
            "whmcs_service_id" => $whmcsServiceId,
            "whmcs_client_id" => $whmcsClientId,
            "kind" => "usage",
            "amount_gb" => $usageGb,
            "package_name" => "",
            "amount_charged" => null,
            "currency" => AutodsModuleSettings::getCurrency(),
        ]);
        AutodsServiceRecords::updateLastUsage($whmcsServiceId, $usageGb, $at);

        $response = [
            "ok" => true,
            "service_public_id" => $record->autods_service_id,
            "whmcs_service_id" => $whmcsServiceId,
            "usage_gb" => $usageGb,
            "window_end" => $at,
        ];
        self::storeIdempotent($idempotencyKey, $bodyHash, $response);
        AutodsModuleLog::log("webhook",
            "Usage webhook received: {$usageGb} GB for {$record->autods_service_id}",
            $whmcsServiceId, $whmcsClientId,
            ["bytes_total" => (float)$bytesTotal, "window_start" => $payload["window_start"] ?? null, "window_end" => $payload["window_end"] ?? null, "source" => $remoteAddr]);
        AutodsWebhookDeliveries::record("inbound", "usage.push", $remoteAddr, "success", 1, "{$usageGb} GB for {$record->autods_service_id}");
        return [200, $response];
    }
}
