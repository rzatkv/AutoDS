<?php
/**
 * AutodsStatusLabels: customer-facing service statuses (brief §9.6),
 * fa + en. The status pill in the client area uses these labels; the
 * internal WHMCS domainstatus / AutoDS restriction strings are never
 * shown to the customer raw.
 *
 *   inactive    غیرفعال / Inactive
 *   activating  در حال فعال‌سازی / Activating
 *   limited     اتمام ترافیک (محدود شده) / Traffic exhausted (limited)
 *   not_renewed تمدید نشده / Not renewed
 *   active      فعال / Active
 */
class AutodsStatusLabels
{
    public const LABELS = [
        "inactive" => ["fa" => "غیرفعال", "en" => "Inactive"],
        "activating" => ["fa" => "در حال فعال‌سازی", "en" => "Activating"],
        "limited" => ["fa" => "اتمام ترافیک (محدود شده)", "en" => "Traffic exhausted (limited)"],
        "not_renewed" => ["fa" => "تمدید نشده", "en" => "Not renewed"],
        "active" => ["fa" => "فعال", "en" => "Active"],
    ];

    public static function label(string $status, string $lang = "fa"): string
    {
        $lang = $lang === "en" ? "en" : "fa";
        return self::LABELS[$status][$lang] ?? self::LABELS["inactive"][$lang];
    }

    /** Usage-graph ranges (brief §9.4): 6h, daily, 2d, 1m, 3m. */
    public const RANGES = [
        "6h" => ["fa" => "۶ ساعت", "en" => "6 hours", "api" => "6h"],
        "daily" => ["fa" => "روزانه", "en" => "Daily", "api" => "daily"],
        "2d" => ["fa" => "۲ روز", "en" => "2 days", "api" => "2d"],
        "1m" => ["fa" => "۱ ماه", "en" => "1 month", "api" => "1m"],
        "3m" => ["fa" => "۳ ماه", "en" => "3 months", "api" => "3m"],
    ];

    public static function validRange(?string $range): string
    {
        return $range !== null && isset(self::RANGES[$range]) ? $range : "daily";
    }
}
