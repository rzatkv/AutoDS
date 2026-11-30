<?php
/**
 * AutodsClient: authenticated HTTPS client for the AutoDS API.
 *
 * Security contract:
 *  - The API secret is NEVER logged, never sent in a URL, and never embedded in a
 *    query string. It is used only as the HMAC-SHA256 key.
 *  - Every request carries:
 *      X-AutoDS-Timestamp  seconds since epoch
 *      X-AutoDS-Nonce      32 hex chars, unique per request
 *      X-AutoDS-Signature  HMAC-SHA256(secret, method|path|timestamp|nonce|sha256(body))
 *      Idempotency-Key     uuid v4 derived from action+serviceid (see Outbox)
 *  - Body is always JSON; secrets are never part of the body.
 *  - Any wire/log output goes through Redact::text() first.
 */
class AutodsClient
{
    private string $scheme;
    private string $host;
    private int $port;
    private string $secret;      // server-side only, never logged
    private string $pathPrefix;
    private int $timeoutSeconds;

    public function __construct(
        string $scheme,
        string $host,
        int $port,
        string $apiUser,
        string $apiSecret,
        string $accessHash = "",
        int $timeoutSeconds = 20
    ) {
        $this->scheme = $scheme;
        $this->host = $host;
        $this->port = $port;
        $this->secret = $apiSecret;
        // accessHash may carry an optional base path prefix; keep, sanitized.
        $this->pathPrefix = trim(str_replace("\n", "", $accessHash), "/ \t\r");
        $this->timeoutSeconds = $timeoutSeconds;
    }

    public function call(string $method, string $path, ?array $payload = null, ?string $idempotencyKey = null, ?int $timeoutOverride = null): array
    {
        $method = strtoupper($method);
        $path = "/" . ltrim($this->pathPrefix . "/" . ltrim($path, "/"), "/");
        $body = $payload !== null ? json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) : "";
        $timestamp = (string)time();
        $nonce = bin2hex(random_bytes(16));
        $signature = $this->sign($method, $path, $timestamp, $nonce, $body);

        $url = "{$this->scheme}://{$this->host}:{$this->port}{$path}";
        $headers = [
            "Content-Type: application/json",
            "Accept: application/json",
            "X-AutoDS-Timestamp: {$timestamp}",
            "X-AutoDS-Nonce: {$nonce}",
            "X-AutoDS-Signature: {$signature}",
        ];
        if ($idempotencyKey !== null && $idempotencyKey !== "") {
            $headers[] = "Idempotency-Key: {$idempotencyKey}";
        }

        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_TIMEOUT => $timeoutOverride ?? $this->timeoutSeconds,
            CURLOPT_CONNECTTIMEOUT => min(5, $timeoutOverride ?? $this->timeoutSeconds),
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
        ]);
        if ($body !== "") {
            curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
        }
        $responseBody = curl_exec($ch);
        $errno = curl_errno($ch);
        $httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        if ($responseBody === false || $errno !== 0) {
            // no secret in the error; the message is safe to return to staff
            throw new \RuntimeException("AutoDS connection failed (curl error {$errno})");
        }
        $decoded = json_decode((string)$responseBody, true);
        if (!is_array($decoded)) {
            throw new \RuntimeException("AutoDS returned a non-JSON response (HTTP {$httpCode})");
        }
        if ($httpCode >= 400) {
            $msg = $decoded["detail"] ?? ("HTTP {$httpCode}");
            // masked before surfacing to staff/admin UI
            throw new \RuntimeException("AutoDS error: " . Redact::text((string)$msg));
        }
        return $decoded;
    }

    /**
     * HMAC-SHA256 over: METHOD | path | timestamp | nonce | sha256(body)
     * The secret is used only as the HMAC key: it is never transmitted.
     */
    public function sign(string $method, string $path, string $timestamp, string $nonce, string $body): string
    {
        $bodyHash = hash("sha256", $body);
        $message = implode("|", [$method, $path, $timestamp, $nonce, $bodyHash]);
        return hash_hmac("sha256", $message, $this->secret);
    }

    /**
     * Deterministic idempotency key for an action + service (+ payload hash
     * when the payload matters). Called by autods_traffic.php; the same
     * algorithm lives in AutodsOutbox::keyFor() — keep the two in sync.
     * (The backend import source called this method but never defined it,
     * which would fatal on every module action; defined here so the
     * distributable copy works standalone.)
     */
    public static function idempotencyKey(string $action, int $serviceId, array $payload): string
    {
        // billing-cycle relevant fields participate so a plan change cannot be
        // mistaken for a retry of the original create
        $relevant = array_intersect_key($payload, array_flip([
            "package", "billing_cycle", "next_due_date", "status",
        ]));
        ksort($relevant);
        return hash("sha256", $action . "|" . $serviceId . "|" . json_encode($relevant));
    }
}
