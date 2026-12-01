<?php
/**
 * AutodsPanelLists: panel-backed option lists for the WHMCS module's
 * service settings (round 3, 2026-12-01, traffic-basis cascade).
 *
 * The panel is the source of truth wherever a list exists:
 *  - service groups: GET /whmcs/service-groups (HMAC)
 *    -> [{id, name, description, traffic_basis}]
 *  - devices + interfaces: GET /whmcs/devices (HMAC)
 *    -> [{name, mgmt_ip, mgmt_port, interfaces: [{ifname, ifindex}]}]
 *  - remaining traffic per service: GET /whmcs/services/<id>/usage
 *    -> {quotaGb, usedGb, remainingGb, usedPercent, traffic_basis}
 *    (the panel computes it — no local remaining math is ever done
 *    in PHP; the panel is the source of truth).
 *
 * Lists are cached in the module settings KV (ModuleSettings::get/set)
 * for one hour; on API failure the last cached copy is used, and when
 * there is no cached copy the caller falls back to a manual field.
 * No price/VAT/currency code lives here.
 */
class AutodsPanelLists
{
    /** How long a cached list is considered fresh (seconds). */
    public const CACHE_TTL_SECONDS = 3600;

    private const SERVICE_GROUPS_KEY = "autods.panel.service_groups";
    private const DEVICES_KEY = "autods.panel.devices";

    /** Set to true after the first usage fetch fails on a page render:
     * further rows then show "—" instead of each waiting on a dead
     * panel (the addon Services list fetches one usage per row). */
    public static bool $usageUnavailable = false;

    /** Service groups from the panel, or [] when unreachable + uncached. */
    public static function serviceGroups(?AutodsClient $client): array
    {
        return self::fetchList($client, "/whmcs/service-groups", self::SERVICE_GROUPS_KEY, "service_groups");
    }

    /** Devices (+ their interfaces) from the panel, or [] when unreachable + uncached. */
    public static function devices(?AutodsClient $client): array
    {
        return self::fetchList($client, "/whmcs/devices", self::DEVICES_KEY, "devices");
    }

    /**
     * Remaining traffic for one WHMCS service, from the panel usage
     * endpoint. Returns the panel's numbers verbatim (quotaGb, usedGb,
     * remainingGb, usedPercent, traffic_basis) or null when the panel
     * is unreachable / the service is unknown there. Never computes
     * remaining locally.
     */
    public static function usageForService(?AutodsClient $client, int $whmcsServiceId): ?array
    {
        if ($client === null || self::$usageUnavailable || $whmcsServiceId <= 0) {
            return null;
        }
        try {
            $usage = $client->call("GET", "/whmcs/services/{$whmcsServiceId}/usage", null, null, 5);
            if (!isset($usage["publicId"])) {
                return null;
            }
            return $usage;
        } catch (\Throwable $ignored) {
            // One dead panel must not stall every row of the list.
            self::$usageUnavailable = true;
            return null;
        }
    }

    /**
     * Human label for a resolved traffic basis, fa + en, with where it
     * resolved from — the same wording the panel popup shows.
     * e.g. "دانلود + آپلود (Download + upload) — service-group setting".
     */
    public static function basisLabelFaEn(?array $trafficBasis): string
    {
        $basis = is_array($trafficBasis) ? (string)($trafficBasis["basis"] ?? "both") : "both";
        $labels = [
            "download" => "دانلود (Download)",
            "upload" => "آپلود (Upload)",
            "both" => "دانلود + آپلود (Download + upload)",
        ];
        $label = $labels[$basis] ?? $labels["both"];
        $from = is_array($trafficBasis) ? (string)($trafficBasis["resolved_from"] ?? "") : "";
        $fromLabels = [
            "service" => "service setting",
            "customer" => "customer setting",
            "customer_group" => "customer-group setting",
            "service_group" => "service-group setting",
            "system_default" => "system default",
            "default" => "default",
        ];
        if ($from !== "" && isset($fromLabels[$from])) {
            $label .= " — " . $fromLabels[$from];
        }
        return $label;
    }

    /** Short English basis label for the admin list (Download / Upload / Both). */
    public static function basisLabel(?array $trafficBasis): string
    {
        $basis = is_array($trafficBasis) ? (string)($trafficBasis["basis"] ?? "both") : "both";
        return $basis === "download" ? "Download" : ($basis === "upload" ? "Upload" : "Download + upload");
    }

    /**
     * Load a list from the panel (HMAC), cache it, and fall back to the
     * last cached copy when the panel does not answer. The cached copy
     * has no expiry on read — a stale list beats no list — and the live
     * fetch refreshes it whenever the panel answers.
     */
    private static function fetchList(?AutodsClient $client, string $path, string $cacheKey, string $listKey): array
    {
        if ($client !== null) {
            try {
                $data = $client->call("GET", $path, null, null, 10);
                $list = $data[$listKey] ?? null;
                if (is_array($list)) {
                    AutodsModuleSettings::set($cacheKey, json_encode(
                        ["at" => time(), "list" => $list],
                        JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES
                    ));
                    return $list;
                }
            } catch (\Throwable $ignored) {
                // fall through to the cached copy
            }
        }
        $cached = AutodsModuleSettings::get($cacheKey);
        if ($cached !== null && $cached !== "") {
            $decoded = json_decode($cached, true);
            if (is_array($decoded) && is_array($decoded["list"] ?? null)) {
                return $decoded["list"];
            }
        }
        return [];
    }
}
