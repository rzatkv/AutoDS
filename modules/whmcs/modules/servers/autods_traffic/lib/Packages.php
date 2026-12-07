<?php
/**
 * AutodsPackages: traffic packages (brief §9.10–11).
 *
 * Traffic purchases are based on traffic packages. The admin defines them
 * on the addon Packages page: name, traffic amount (GB), price (in the
 * admin-chosen currency — see AutodsModuleSettings), active flag. Only
 * active packages are offered to customers.
 *
 * Prices are stored as the BASE price; when the 10% VAT toggle is on,
 * AutodsModuleSettings::priceBreakdown() adds VAT at display/charge time
 * and the breakdown shows the VAT line.
 */
class AutodsPackages
{
    public const TABLE = "mod_autods_packages";

    public static function ensureTable(): void
    {
        if (!class_exists(\WHMCS\Database\Capsule::class)) {
            return;
        }
        if (\WHMCS\Database\Capsule::schema()->hasTable(self::TABLE)) {
            return;
        }
        \WHMCS\Database\Capsule::schema()->create(self::TABLE, function ($table) {
            $table->increments("id");
            $table->string("name", 120);
            $table->decimal("traffic_gb", 12, 2);
            $table->decimal("price", 14, 2); // base price, admin-chosen currency
            $table->boolean("active")->default(true);
            $table->timestamps();
        });
    }

    public static function all(bool $activeOnly = false): array
    {
        try {
            $query = \WHMCS\Database\Capsule::table(self::TABLE)->orderBy("id");
            if ($activeOnly) {
                $query->where("active", 1);
            }
            return $query->get()->all();
        } catch (\Throwable $ignored) {
            return [];
        }
    }

    public static function get(int $packageId): ?object
    {
        try {
            $row = \WHMCS\Database\Capsule::table(self::TABLE)
                ->where("id", $packageId)->first();
        } catch (\Throwable $ignored) {
            return null;
        }
        return $row ?: null;
    }

    /** Create a package. Returns the new id, or 0 on validation failure. */
    public static function create(string $name, float $trafficGb, float $price, bool $active = true): int
    {
        if (trim($name) === "" || $trafficGb <= 0 || $price < 0) {
            return 0;
        }
        self::ensureTable();
        $now = date("Y-m-d H:i:s");
        return (int)\WHMCS\Database\Capsule::table(self::TABLE)->insertGetId([
            "name" => substr(trim($name), 0, 120),
            "traffic_gb" => $trafficGb,
            "price" => $price,
            "active" => $active ? 1 : 0,
            "created_at" => $now,
            "updated_at" => $now,
        ]);
    }

    /** Update a package. Returns false on validation failure / missing row. */
    public static function update(int $packageId, string $name, float $trafficGb, float $price, bool $active): bool
    {
        if (trim($name) === "" || $trafficGb <= 0 || $price < 0) {
            return false;
        }
        self::ensureTable();
        $affected = \WHMCS\Database\Capsule::table(self::TABLE)
            ->where("id", $packageId)
            ->update([
                "name" => substr(trim($name), 0, 120),
                "traffic_gb" => $trafficGb,
                "price" => $price,
                "active" => $active ? 1 : 0,
                "updated_at" => date("Y-m-d H:i:s"),
            ]);
        return $affected > 0;
    }

    public static function delete(int $packageId): bool
    {
        self::ensureTable();
        return \WHMCS\Database\Capsule::table(self::TABLE)
            ->where("id", $packageId)->delete() > 0;
    }

    /** Price breakdown for a package (base + VAT line + total). */
    public static function breakdown(object $package): array
    {
        return AutodsModuleSettings::priceBreakdown((float)$package->price);
    }
}
