<?php
/**
 * Redact: mask sensitive values for logModuleCall / error messages / UI.
 * Nothing here ever writes raw secrets, API keys, passwords, TOTP codes or
 * customer national IDs to a log.
 */
class Redact
{
    private const PASSWORD_KEYS = [
        "password", "serverpassword", "secret", "api_key", "apikey",
        "totp_code", "code", "token", "recovery_code", "idempotency_key",
    ];

    private const PII_KEYS = [
        "email", "mobile", "phonenumber", "national_id", "economic_code",
        "registration_number", "tax_id", "representative_mobile",
        "representative_name", "ilo_ip", "serverip",
    ];

    public static function text(string $raw): string
    {
        // mask emails and long digit runs
        $masked = preg_replace("/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/u", "[email]", $raw);
        $masked = preg_replace("/\d{7,}/u", "[digits]", (string)$masked);
        return (string)$masked;
    }

    public static function array(array $data, int $depth = 0): array
    {
        $out = [];
        foreach ($data as $key => $value) {
            $k = (string)$key;
            $lower = strtolower($k);
            if (in_array($lower, self::PASSWORD_KEYS, true) && is_string($value) && $value !== "") {
                $out[$k] = "[redacted]";
                continue;
            }
            if (in_array($lower, self::PII_KEYS, true) && is_string($value) && $value !== "") {
                $out[$k] = self::maskKeepDomain($value, $lower);
                continue;
            }
            if (is_array($value)) {
                $out[$k] = self::array($value, $depth + 1);
                continue;
            }
            if (is_string($value)) {
                $out[$k] = self::text($value);
                continue;
            }
            $out[$k] = $value;
        }
        return $out;
    }

    private static function maskKeepDomain(string $value, string $lower): string
    {
        if ($lower === "email") {
            $parts = explode("@", $value, 2);
            if (count($parts) === 2) {
                return substr($parts[0], 0, 2) . "***@" . $parts[1];
            }
        }
        if (str_starts_with($lower, "ilo")) {
            return "[redacted-address]";
        }
        if ($lower === "country_code") {
            return $value;
        }
        // phones, national codes, tax ids: keep last 4
        if (strlen($value) > 4) {
            return "****" . substr($value, -4);
        }
        return "****";
    }
}
