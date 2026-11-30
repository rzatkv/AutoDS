<?php
/**
 * AutodsSso: single-sign-on token for embedding the AutoDS panel in an
 * iframe (client area + admin area) and for the native WHMCS SSO buttons.
 *
 * SSO TOKEN CONTRACT (agreed with the AutoDS backend, 2026-11-29):
 *   token = base64url(JSON {cid, sid, exp}) "." lowercase-hex HMAC-SHA256(secret, payload_base64url)
 *     cid : WHMCS client id (0 = admin session, no client bound)
 *     sid : WHMCS service id
 *     exp : unix timestamp, now + 300 seconds (5 minutes)
 *   The secret is the module's API secret from the WHMCS server record
 *   ($params["serverpassword"]) — the SAME secret used for HMAC API auth
 *   in AutodsClient. It is used only as the HMAC key: it is never logged,
 *   never embedded in the page, and never sent except inside the token
 *   signature (the signature is not reversible to the secret).
 *   Iframe URL: {panel_url}/#/services?sso=<token>
 *   The backend verifies the token at POST /api/v1/whmcs/sso and then
 *   opens the panel session for that client/service (admin when cid = 0).
 *
 * The token is minted server-side at page render time, so its 5-minute
 * lifetime only has to cover the redirect/iframe load, not the session.
 */
class AutodsSso
{
    /** Default token lifetime in seconds (5 minutes). */
    public const TOKEN_TTL_SECONDS = 300;

    public static function base64urlEncode(string $data): string
    {
        return rtrim(strtr(base64_encode($data), "+/", "-_"), "=");
    }

    /**
     * Mint an SSO token. $clientId is 0 for admin sessions.
     *
     * @return string token (payload_base64url "." hex HMAC-SHA256)
     */
    public static function mint(int $clientId, int $serviceId, string $secret, int $ttlSeconds = self::TOKEN_TTL_SECONDS): string
    {
        $payload = json_encode(
            ["cid" => $clientId, "sid" => $serviceId, "exp" => time() + $ttlSeconds],
            JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES
        );
        $encoded = self::base64urlEncode((string)$payload);
        $signature = hash_hmac("sha256", $encoded, $secret);
        return $encoded . "." . $signature;
    }

    /** Full iframe/redirect URL for a minted token. */
    public static function panelUrl(string $panelBaseUrl, string $token): string
    {
        return rtrim($panelBaseUrl, "/") . "/#/services?sso=" . urlencode($token);
    }

    /**
     * Resolve the AutoDS panel base URL for a server module $params array.
     * The explicit "Panel URL" product config option wins; otherwise the URL
     * is derived from the API server record (scheme + hostname + non-default
     * port). Returns null when neither yields a host.
     */
    public static function resolvePanelUrl(array $params): ?string
    {
        $configured = trim((string)($params["configoptions"]["Panel URL"] ?? $params["configoption11"] ?? ""));
        if ($configured !== "") {
            return rtrim($configured, "/");
        }
        $host = trim((string)($params["serverhostname"] ?? ""));
        if ($host === "") {
            return null;
        }
        $scheme = (isset($params["serversecure"]) && $params["serversecure"] === "on") ? "https" : "http";
        $port = (int)($params["serverport"] ?? ($scheme === "https" ? 443 : 80));
        $defaultPort = $scheme === "https" ? 443 : 80;
        return $scheme . "://" . $host . ($port !== $defaultPort ? ":" . $port : "");
    }

    /**
     * Build the SSO redirect/iframe URL for a service, or null when it
     * cannot be built (no panel URL or no API secret configured).
     */
    public static function ssoUrlForService(array $params, int $clientId, int $serviceId): ?string
    {
        $panelUrl = self::resolvePanelUrl($params);
        $secret = (string)($params["serverpassword"] ?? "");
        if ($panelUrl === null || $panelUrl === "" || $secret === "") {
            return null;
        }
        return self::panelUrl($panelUrl, self::mint($clientId, $serviceId, $secret));
    }
}
