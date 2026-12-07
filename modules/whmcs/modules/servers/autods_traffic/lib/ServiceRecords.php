<?php
/**
 * AutodsServiceRecords: the SEPARATE service-records table for AutoDS.
 *
 * Rule (brief §9.1 + §5): after a customer buys a service, a service ID is
 * created for them in a table that is SEPARATE from the WHMCS tables
 * (mod_autods_service_records — never tblhosting / tblclients), clearly
 * mapped to the WHMCS service it belongs to (whmcs_service_id) and to the
 * WHMCS client (whmcs_client_id).
 *
 * The AutoDS service ID is auto-generated as ADS-SRV-YYYY-NNNNNN (one
 * sequence per calendar year). The admin then fills in the subsequent
 * fields on the addon "Services" page (or the admin services tab save):
 * interface on device, router device, shaped bandwidth (+ Shape type),
 * IP range, interface type (port-channel | vlan | ethernet).
 *
 * The Shape value lives ONLY here (admin-side). It is NEVER passed to a
 * client-area template — see autods_traffic.php (native client area) and
 * templates/overview.tpl / purchase.tpl.
 *
 * The seized reason (round 3, 2026-12-01) is admin-only data too: the
 * AutoDS panel stores it on the service (mandatory when the panel status
 * becomes 'seized') and returns it only via the admin service serializer.
 * The WHMCS module keeps a local copy in `seized_reason` (max 500 chars,
 * like the panel CharField) and shows it ONLY on the addon admin Services
 * page — never in a client-area template, never in the customer SSO
 * payload (whmcs_service builds its own dict without it).
 */
class AutodsServiceRecords
{
    public const TABLE = "mod_autods_service_records";

    /** Customer-facing service statuses (brief §9.6). */
    public const STATUSES = ["inactive", "activating", "limited", "not_renewed", "active"];

    public const INTERFACE_TYPES = ["port-channel", "vlan", "ethernet"];

    public const SHAPE_TYPES = ["input", "output"];

    /** Max length of the seized reason (matches the panel CharField). */
    public const SEIZED_REASON_MAX = 500;

    public static function ensureTable(): void
    {
        if (!class_exists(\WHMCS\Database\Capsule::class)) {
            return;
        }
        if (\WHMCS\Database\Capsule::schema()->hasTable(self::TABLE)) {
            self::ensureUsageColumns();
            self::ensureSeizedReasonColumn();
            self::ensureServiceGroupColumns();
            return;
        }
        \WHMCS\Database\Capsule::schema()->create(self::TABLE, function ($table) {
            $table->increments("id");
            $table->unsignedInteger("whmcs_service_id")->unique();
            $table->unsignedInteger("whmcs_client_id");
            $table->string("autods_service_id", 32)->unique();
            $table->string("package", 120)->default("");
            $table->string("status", 20)->default("activating");
            $table->string("seized_reason", self::SEIZED_REASON_MAX)->nullable();
            $table->string("interface_name", 120)->default("");
            $table->string("router_device", 120)->default("");
            $table->decimal("shaped_bandwidth_mbps", 12, 2)->nullable();
            $table->string("shape_type", 10)->nullable();
            $table->string("ip_range", 80)->default("");
            $table->string("interface_type", 20)->default("");
            $table->timestamps();
            $table->index("whmcs_client_id");
            $table->index("autods_service_id");
        });
        self::ensureUsageColumns();
        self::ensureSeizedReasonColumn();
        self::ensureServiceGroupColumns();
    }

    /**
     * Service-group columns (round 3, 2026-12-01, traffic-basis
     * cascade): the group the admin picks in the addon Services page
     * (dropdown from the panel). Added to tables created before this
     * round via ALTER, so upgrades keep their data — same pattern as
     * ensureUsageColumns().
     */
    public static function ensureServiceGroupColumns(): void
    {
        if (!class_exists(\WHMCS\Database\Capsule::class)) {
            return;
        }
        try {
            $schema = \WHMCS\Database\Capsule::schema();
            if (!$schema->hasColumn(self::TABLE, "service_group_id")) {
                $schema->table(self::TABLE, function ($table) {
                    $table->unsignedInteger("service_group_id")->nullable();
                });
            }
            if (!$schema->hasColumn(self::TABLE, "service_group_name")) {
                $schema->table(self::TABLE, function ($table) {
                    $table->string("service_group_name", 120)->nullable();
                });
            }
        } catch (\Throwable $ignored) {
            // old WHMCS schema builders without hasColumn: columns stay absent
        }
    }

    /**
     * Last-received-usage columns (webhook pushes, brief §9.16): added to
     * tables created before 1.1.0 via ALTER, so upgrades keep their data.
     */
    public static function ensureUsageColumns(): void
    {
        if (!class_exists(\WHMCS\Database\Capsule::class)) {
            return;
        }
        try {
            $schema = \WHMCS\Database\Capsule::schema();
            if (!$schema->hasColumn(self::TABLE, "last_usage_gb")) {
                $schema->table(self::TABLE, function ($table) {
                    $table->decimal("last_usage_gb", 12, 2)->nullable();
                });
            }
            if (!$schema->hasColumn(self::TABLE, "last_usage_at")) {
                $schema->table(self::TABLE, function ($table) {
                    $table->dateTime("last_usage_at")->nullable();
                });
            }
        } catch (\Throwable $ignored) {
            // old WHMCS schema builders without hasColumn: columns stay absent
        }
    }

    /**
     * Seized-reason column (round 3, 2026-12-01): added to tables created
     * before this round via ALTER, so upgrades keep their data — same
     * pattern as ensureUsageColumns().
     */
    public static function ensureSeizedReasonColumn(): void
    {
        if (!class_exists(\WHMCS\Database\Capsule::class)) {
            return;
        }
        try {
            $schema = \WHMCS\Database\Capsule::schema();
            if (!$schema->hasColumn(self::TABLE, "seized_reason")) {
                $schema->table(self::TABLE, function ($table) {
                    $table->string("seized_reason", self::SEIZED_REASON_MAX)->nullable();
                });
            }
        } catch (\Throwable $ignored) {
            // old WHMCS schema builders without hasColumn: column stays absent
        }
    }

    /** Record the latest usage window received for a service (webhook). */
    public static function updateLastUsage(int $whmcsServiceId, float $usageGb, string $at): void
    {
        self::ensureTable();
        try {
            \WHMCS\Database\Capsule::table(self::TABLE)
                ->where("whmcs_service_id", $whmcsServiceId)
                ->update([
                    "last_usage_gb" => $usageGb,
                    "last_usage_at" => $at,
                    "updated_at" => date("Y-m-d H:i:s"),
                ]);
        } catch (\Throwable $ignored) {
            // usage rows in mod_autods_traffic_records are the source of truth
        }
    }

    /**
     * Next AutoDS service ID for this year: ADS-SRV-YYYY-NNNNNN.
     * Sequence = count of this year's IDs + 1 (zero-padded to 6).
     */
    public static function nextServiceId(?int $year = null): string
    {
        $year = $year ?? (int)date("Y");
        $prefix = "ADS-SRV-{$year}-";
        $count = 0;
        try {
            $count = (int)\WHMCS\Database\Capsule::table(self::TABLE)
                ->where("autods_service_id", "like", $prefix . "%")
                ->count();
        } catch (\Throwable $ignored) {
            // table not created yet (first run): sequence starts at 1
        }
        return $prefix . str_pad((string)($count + 1), 6, "0", STR_PAD_LEFT);
    }

    /**
     * Create the record for a WHMCS service (idempotent: an existing record
     * for the service is returned unchanged). Called from CreateAccount and
     * the AfterModuleCreate hook.
     */
    public static function createForService(int $whmcsServiceId, int $whmcsClientId, string $package = ""): ?object
    {
        if ($whmcsServiceId <= 0) {
            return null;
        }
        self::ensureTable();
        $existing = self::getByWhmcsServiceId($whmcsServiceId);
        if ($existing) {
            return $existing;
        }
        $now = date("Y-m-d H:i:s");
        $autodsId = self::nextServiceId();
        try {
            \WHMCS\Database\Capsule::table(self::TABLE)->insert([
                "whmcs_service_id" => $whmcsServiceId,
                "whmcs_client_id" => $whmcsClientId,
                "autods_service_id" => $autodsId,
                "package" => substr($package, 0, 120),
                "status" => "activating",
                "created_at" => $now,
                "updated_at" => $now,
            ]);
        } catch (\Throwable $e) {
            // race: another request created it first — re-read
            $existing = self::getByWhmcsServiceId($whmcsServiceId);
            if ($existing) {
                return $existing;
            }
            throw $e;
        }
        return self::getByWhmcsServiceId($whmcsServiceId);
    }

    public static function getByWhmcsServiceId(int $whmcsServiceId): ?object
    {
        try {
            $row = \WHMCS\Database\Capsule::table(self::TABLE)
                ->where("whmcs_service_id", $whmcsServiceId)
                ->first();
        } catch (\Throwable $ignored) {
            return null;
        }
        return $row ?: null;
    }

    public static function getByAutodsId(string $autodsServiceId): ?object
    {
        try {
            $row = \WHMCS\Database\Capsule::table(self::TABLE)
                ->where("autods_service_id", $autodsServiceId)
                ->first();
        } catch (\Throwable $ignored) {
            return null;
        }
        return $row ?: null;
    }

    /** All records, newest first (addon Services page). */
    public static function all(int $limit = 200): array
    {
        try {
            return \WHMCS\Database\Capsule::table(self::TABLE)
                ->orderByDesc("id")->limit($limit)->get()->all();
        } catch (\Throwable $ignored) {
            return [];
        }
    }

    /**
     * Admin fills/updates the subsequent fields (brief §9.2). Only the
     * allow-listed keys are written; unknown keys are ignored. Shape
     * values are validated (positive number, type input|output).
     *
     * @return object|null the updated record
     */
    public static function updateFields(int $whmcsServiceId, array $fields): ?object
    {
        self::ensureTable();
        $record = self::getByWhmcsServiceId($whmcsServiceId);
        if (!$record) {
            return null;
        }
        $update = ["updated_at" => date("Y-m-d H:i:s")];
        if (isset($fields["interface_name"])) {
            $update["interface_name"] = substr(trim((string)$fields["interface_name"]), 0, 120);
        }
        if (isset($fields["router_device"])) {
            $update["router_device"] = substr(trim((string)$fields["router_device"]), 0, 120);
        }
        if (isset($fields["ip_range"])) {
            $update["ip_range"] = substr(trim((string)$fields["ip_range"]), 0, 80);
        }
        if (isset($fields["interface_type"])) {
            $type = strtolower(trim((string)$fields["interface_type"]));
            if ($type === "" || in_array($type, self::INTERFACE_TYPES, true)) {
                $update["interface_type"] = $type;
            }
        }
        if (isset($fields["status"])) {
            $status = strtolower(trim((string)$fields["status"]));
            if (in_array($status, self::STATUSES, true)) {
                $update["status"] = $status;
            }
        }
        if (array_key_exists("seized_reason", $fields)) {
            // Admin-only: the reason the panel seized the service (round 3).
            // A blank value clears it — same lifecycle as the panel, where
            // leaving 'seized' clears the reason. Trimmed to the panel's
            // 500-char limit. Never rendered to customers.
            $reason = trim((string)$fields["seized_reason"]);
            $update["seized_reason"] = $reason === ""
                ? null
                : substr($reason, 0, self::SEIZED_REASON_MAX);
        }
        if (isset($fields["package"])) {
            $update["package"] = substr(trim((string)$fields["package"]), 0, 120);
        }
        if (array_key_exists("service_group_id", $fields)) {
            // Round 3: the service group picked in the addon Services
            // page (panel dropdown). A blank/zero value clears the
            // membership — same lifecycle as the panel, where null
            // removes the service from its group.
            $groupId = $fields["service_group_id"];
            $update["service_group_id"] = ($groupId === "" || $groupId === null || (int)$groupId <= 0)
                ? null
                : (int)$groupId;
            if ($update["service_group_id"] === null) {
                $update["service_group_name"] = null;
            }
        }
        if (array_key_exists("service_group_name", $fields)) {
            $name = trim((string)$fields["service_group_name"]);
            $update["service_group_name"] = $name === "" ? null : substr($name, 0, 120);
        }
        if (array_key_exists("shaped_bandwidth_mbps", $fields)) {
            $mbps = $fields["shaped_bandwidth_mbps"];
            if ($mbps === "" || $mbps === null) {
                $update["shaped_bandwidth_mbps"] = null;
                $update["shape_type"] = null;
            } elseif (is_numeric($mbps) && (float)$mbps > 0) {
                $update["shaped_bandwidth_mbps"] = (float)$mbps;
            }
        }
        if (isset($fields["shape_type"])) {
            $shapeType = strtolower(trim((string)$fields["shape_type"]));
            if ($shapeType === "" || in_array($shapeType, self::SHAPE_TYPES, true)) {
                $update["shape_type"] = $shapeType === "" ? null : $shapeType;
            }
        }
        \WHMCS\Database\Capsule::table(self::TABLE)
            ->where("whmcs_service_id", $whmcsServiceId)
            ->update($update);
        return self::getByWhmcsServiceId($whmcsServiceId);
    }

    public static function setStatus(int $whmcsServiceId, string $status): void
    {
        if (!in_array($status, self::STATUSES, true)) {
            return;
        }
        self::ensureTable();
        \WHMCS\Database\Capsule::table(self::TABLE)
            ->where("whmcs_service_id", $whmcsServiceId)
            ->update(["status" => $status, "updated_at" => date("Y-m-d H:i:s")]);
    }

    /**
     * Persist the seized reason pulled from the AutoDS panel (round 3).
     *
     * Landing point for the panel pull: once the panel exposes an
     * HMAC-authenticated admin-only endpoint returning the admin service
     * dict (service_to_dict, which carries seized_reason), the caller
     * persists it here. A null/blank reason clears the stored value.
     * Admin-only data — never pass it to a customer-facing payload.
     */
    public static function setSeizedReason(int $whmcsServiceId, ?string $reason): void
    {
        self::ensureTable();
        $clean = $reason === null ? null : trim($reason);
        \WHMCS\Database\Capsule::table(self::TABLE)
            ->where("whmcs_service_id", $whmcsServiceId)
            ->update([
                "seized_reason" => ($clean === null || $clean === "")
                    ? null
                    : substr($clean, 0, self::SEIZED_REASON_MAX),
                "updated_at" => date("Y-m-d H:i:s"),
            ]);
    }

    /** Map a WHMCS domainstatus to the customer-facing service status. */
    public static function statusFromWhmcs(?string $domainStatus, ?float $usedPercent = null, ?string $nextDueDate = null): string
    {
        $status = strtolower((string)$domainStatus);
        if ($status === "pending") {
            return "activating";
        }
        if (in_array($status, ["suspended", "terminated", "cancelled"], true)) {
            return "inactive";
        }
        if ($status === "active") {
            if ($usedPercent !== null && $usedPercent >= 100) {
                return "limited"; // traffic exhausted
            }
            if ($nextDueDate !== null && $nextDueDate !== "" && strtotime($nextDueDate) < time()) {
                return "not_renewed";
            }
            return "active";
        }
        return "inactive";
    }
}
