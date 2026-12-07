<?php
/**
 * AutodsModuleSettings: module settings kept in a dedicated key/value table
 * (mod_autods_settings) — currency + VAT (brief §9.12–13).
 *
 * Currency (user decision 2026-11-30): ADMIN-SELECTABLE — تومان or ریال.
 * There is NO hardcoded default: getCurrency() returns null until the admin
 * chooses on the addon Packages page, and the admin page forces the choice
 * (packages cannot be saved and purchases are blocked until it is set).
 * Every amount in the module — packages, purchase flows, logs, wallet
 * messages — is displayed in the chosen currency consistently via
 * formatAmount().
 *
 * VAT: a toggle "add 10% VAT to package amounts". When on, displayed and
 * charged amounts include 10% VAT and the breakdown shows the VAT line.
 */
class AutodsModuleSettings
{
    public const TABLE = "mod_autods_settings";

    public const CURRENCIES = ["toman" => "تومان", "rial" => "ریال"];

    public const VAT_RATE = 0.10;

    public static function ensureTable(): void
    {
        if (!class_exists(\WHMCS\Database\Capsule::class)) {
            return;
        }
        if (\WHMCS\Database\Capsule::schema()->hasTable(self::TABLE)) {
            return;
        }
        \WHMCS\Database\Capsule::schema()->create(self::TABLE, function ($table) {
            $table->string("setting_key", 60)->primary();
            $table->text("setting_value")->nullable();
            $table->timestamp("updated_at")->useCurrent();
        });
    }

    public static function get(string $key, ?string $default = null): ?string
    {
        try {
            $row = \WHMCS\Database\Capsule::table(self::TABLE)
                ->where("setting_key", $key)->first();
        } catch (\Throwable $ignored) {
            return $default;
        }
        return $row ? (string)$row->setting_value : $default;
    }

    public static function set(string $key, string $value): void
    {
        self::ensureTable();
        $now = date("Y-m-d H:i:s");
        $exists = \WHMCS\Database\Capsule::table(self::TABLE)
            ->where("setting_key", $key)->first();
        if ($exists) {
            \WHMCS\Database\Capsule::table(self::TABLE)
                ->where("setting_key", $key)
                ->update(["setting_value" => $value, "updated_at" => $now]);
        } else {
            \WHMCS\Database\Capsule::table(self::TABLE)->insert([
                "setting_key" => $key,
                "setting_value" => $value,
                "updated_at" => $now,
            ]);
        }
    }

    /** Chosen currency ("toman"|"rial") or null when the admin has not chosen yet. */
    public static function getCurrency(): ?string
    {
        $currency = self::get("currency");
        return $currency !== null && isset(self::CURRENCIES[$currency]) ? $currency : null;
    }

    public static function setCurrency(string $currency): bool
    {
        if (!isset(self::CURRENCIES[$currency])) {
            return false;
        }
        self::set("currency", $currency);
        return true;
    }

    public static function isVatEnabled(): bool
    {
        return self::get("vat_enabled", "0") === "1";
    }

    public static function setVatEnabled(bool $enabled): void
    {
        self::set("vat_enabled", $enabled ? "1" : "0");
    }

    /** Base price -> VAT amount -> total, in the module's money terms. */
    public static function priceBreakdown(float $basePrice): array
    {
        $vat = self::isVatEnabled() ? round($basePrice * self::VAT_RATE, 2) : 0.0;
        return [
            "base" => $basePrice,
            "vat" => $vat,
            "vat_rate" => self::isVatEnabled() ? 10 : 0,
            "total" => round($basePrice + $vat, 2),
        ];
    }

    /**
     * Format an amount in the chosen currency, e.g. "1٬250٬000 تومان".
     * When no currency is chosen yet, the amount is shown bare with a
     * note so it is never silently displayed in a wrong currency.
     */
    public static function formatAmount(float $amount): string
    {
        $formatted = number_format($amount, 0, ".", "٬");
        $currency = self::getCurrency();
        if ($currency === null) {
            return $formatted . " (ارز انتخاب نشده — ادمین باید ارز را در صفحه پکیج‌ها انتخاب کند)";
        }
        return $formatted . " " . self::CURRENCIES[$currency];
    }

    public static function currencyLabel(?string $currency = null): string
    {
        $currency = $currency ?? self::getCurrency();
        return $currency !== null && isset(self::CURRENCIES[$currency])
            ? self::CURRENCIES[$currency]
            : "—";
    }

    // ---- Webhook sync interval (brief §9.16) ----
    // The AutoDS -> WHMCS usage push runs every N minutes; N is the
    // DEFAULT 5 and changeable in Settings, 1..60. The WHMCS receiver
    // accepts pushes at any interval; this value is what the admin tells
    // the AutoDS sender to use (kept in sync like the Panel URL).
    public const SYNC_INTERVAL_DEFAULT = 5;
    public const SYNC_INTERVAL_MIN = 1;
    public const SYNC_INTERVAL_MAX = 60;

    public static function getSyncIntervalMinutes(): int
    {
        $value = (int)(self::get("sync_interval_minutes", (string)self::SYNC_INTERVAL_DEFAULT) ?? self::SYNC_INTERVAL_DEFAULT);
        if ($value < self::SYNC_INTERVAL_MIN) {
            return self::SYNC_INTERVAL_MIN;
        }
        if ($value > self::SYNC_INTERVAL_MAX) {
            return self::SYNC_INTERVAL_MAX;
        }
        return $value;
    }

    public static function setSyncIntervalMinutes(int $minutes): bool
    {
        if ($minutes < self::SYNC_INTERVAL_MIN || $minutes > self::SYNC_INTERVAL_MAX) {
            return false;
        }
        self::set("sync_interval_minutes", (string)$minutes);
        return true;
    }

    // ---- Webhooks, both directions (brief §9.17) ----
    // Direction names below are from the WHMCS module's point of view:
    // INCOMING = AutoDS -> WHMCS usage push (receiver: webhook.php);
    // OUTGOING = WHMCS -> AutoDS event push (POST /api/v1/webhooks/inbound).
    // (The brief labels the same two directions from the AutoDS side, i.e.
    // swapped; the README documents both namings so nobody misconfigures.)

    /** Incoming usage pushes accepted at all (default on). */
    public static function isInboundWebhookEnabled(): bool
    {
        return self::get("webhook_inbound_enabled", "1") === "1";
    }

    public static function setInboundWebhookEnabled(bool $enabled): void
    {
        self::set("webhook_inbound_enabled", $enabled ? "1" : "0");
    }

    /** Outgoing event pushes enabled at all (default off — opt-in). */
    public static function isOutboundWebhookEnabled(): bool
    {
        return self::get("webhook_outbound_enabled", "0") === "1";
    }

    public static function setOutboundWebhookEnabled(bool $enabled): void
    {
        self::set("webhook_outbound_enabled", $enabled ? "1" : "0");
    }

    /** Outgoing events (brief §9.17b). */
    public const OUTBOUND_EVENTS = [
        "service_purchased",
        "service_cancelled",
        "service_suspended",
        "client_updated",
    ];

    public const OUTBOUND_EVENT_LABELS = [
        "service_purchased" => ["fa" => "خرید سرویس", "en" => "Service purchased"],
        "service_cancelled" => ["fa" => "لغو سرویس", "en" => "Service cancelled"],
        "service_suspended" => ["fa" => "تعلیق سرویس", "en" => "Service suspended"],
        "client_updated" => ["fa" => "به‌روزرسانی مشتری", "en" => "Client updated"],
    ];

    public static function isOutboundEventEnabled(string $event): bool
    {
        if (!in_array($event, self::OUTBOUND_EVENTS, true)) {
            return false;
        }
        // Default: all four events on once the outgoing channel is enabled.
        return self::get("webhook_event_" . $event, "1") === "1";
    }

    public static function setOutboundEventEnabled(string $event, bool $enabled): void
    {
        if (!in_array($event, self::OUTBOUND_EVENTS, true)) {
            return;
        }
        self::set("webhook_event_" . $event, $enabled ? "1" : "0");
    }

    /**
     * Full AutoDS inbound endpoint URL for outgoing pushes
     * (POST /api/v1/webhooks/inbound). Empty = no outbound URL configured.
     * Derived from module-owned settings only — never from tblservers
     * (working agreement rule 6).
     */
    public static function getOutboundUrl(): string
    {
        $url = trim((string)(self::get("webhook_outbound_url", "") ?? ""));
        if ($url !== "") {
            return $url;
        }
        $baseUrl = self::getApiBaseUrl();
        if ($baseUrl === "") {
            return "";
        }
        return rtrim($baseUrl, "/") . "/api/v1/webhooks/inbound";
    }

    public static function setOutboundUrl(string $url): void
    {
        self::set("webhook_outbound_url", trim($url));
    }

    /** AutoDS API base URL, set by the admin in module settings. */
    public static function getApiBaseUrl(): string
    {
        return trim((string)(self::get("autods_api_base_url", "") ?? ""));
    }

    public static function setApiBaseUrl(string $url): void
    {
        self::set("autods_api_base_url", trim($url));
    }

    /** AutoDS API secret (HMAC), set by the admin in module settings. */
    public static function getApiSecret(): string
    {
        return trim((string)(self::get("autods_api_secret", "") ?? ""));
    }

    public static function setApiSecret(string $secret): void
    {
        self::set("autods_api_secret", trim($secret));
    }

    /** AutoDS API key id (ak_…), set by the admin in module settings. */
    public static function getApiKeyId(): string
    {
        return trim((string)(self::get("autods_api_key_id", "") ?? ""));
    }

    public static function setApiKeyId(string $id): void
    {
        self::set("autods_api_key_id", trim($id));
    }

    /**
     * Outgoing signing-secret override. Empty = use `autods_api_secret`
     * from module settings, not the server record.
     */
    public static function getOutboundSecretOverride(): string
    {
        return trim((string)(self::get("webhook_outbound_secret", "") ?? ""));
    }

    public static function setOutboundSecretOverride(string $secret): void
    {
        self::set("webhook_outbound_secret", $secret);
    }

    // ---- Customer-visibility toggles (brief §9.18) ----
    // Three separate on/off switches in the addon settings: the admin
    // approves whether customers can see the usage graph, the usage log
    // and the purchase log. Defaults ON. The client-area builder reads
    // them from GET /whmcs/module/settings first (backend-owned) and
    // falls back to these locally stored values when the API is
    // unreachable; when a toggle is OFF the section is not rendered at
    // all AND its data is not passed to the template.
    public static function isShowUsageGraph(): bool
    {
        return self::get("show_usage_graph", "1") === "1";
    }

    public static function isShowUsageLog(): bool
    {
        return self::get("show_usage_log", "1") === "1";
    }

    public static function isShowPurchaseLog(): bool
    {
        return self::get("show_purchase_log", "1") === "1";
    }

    public static function setVisibility(string $key, bool $enabled): bool
    {
        if (!in_array($key, ["show_usage_graph", "show_usage_log", "show_purchase_log"], true)) {
            return false;
        }
        self::set($key, $enabled ? "1" : "0");
        return true;
    }
}
