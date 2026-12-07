<?php
/**
 * AutodsWebhookDeliveries: the delivery log for webhooks in BOTH
 * directions (brief §9.17) — each delivery: direction, event,
 * target/source, status, attempts, timestamp.
 *
 * Every inbound (AutoDS -> WHMCS) and outbound (WHMCS -> AutoDS) webhook
 * is recorded here AND as a categorized ModuleLog row (category
 * "webhook"), so deliveries are visible both in the Webhooks settings
 * page (this table) and in the categorized admin log viewer.
 */
class AutodsWebhookDeliveries
{
    public const TABLE = "mod_autods_webhook_deliveries";

    public const DIRECTIONS = ["inbound", "outbound"];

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
            $table->string("direction", 10); // inbound|outbound
            $table->string("event", 60);
            $table->string("target", 255)->default(""); // URL (outbound) or source IP (inbound)
            $table->string("status", 20); // success|failed
            $table->unsignedInteger("attempts")->default(1);
            $table->text("detail")->nullable();
            $table->timestamp("created_at")->useCurrent();
            $table->index(["direction", "created_at"]);
            $table->index("event");
        });
    }

    public static function record(string $direction, string $event, string $target, string $status, int $attempts, string $detail = ""): void
    {
        if (!in_array($direction, self::DIRECTIONS, true)) {
            $direction = "inbound";
        }
        if (!in_array($status, ["success", "failed"], true)) {
            $status = "failed";
        }
        try {
            self::ensureTable();
            \WHMCS\Database\Capsule::table(self::TABLE)->insert([
                "direction" => $direction,
                "event" => substr($event, 0, 60),
                "target" => substr($target, 0, 255),
                "status" => $status,
                "attempts" => max(1, $attempts),
                "detail" => substr($detail, 0, 2000),
                "created_at" => date("Y-m-d H:i:s"),
            ]);
        } catch (\Throwable $ignored) {
            // the delivery log must never break the delivery itself
        }
    }

    /** Recent deliveries, newest first; optional direction filter. */
    public static function list(?string $direction = null, int $limit = 100): array
    {
        try {
            $query = \WHMCS\Database\Capsule::table(self::TABLE);
            if ($direction !== null && in_array($direction, self::DIRECTIONS, true)) {
                $query->where("direction", $direction);
            }
            return $query->orderByDesc("id")->limit($limit)->get()->all();
        } catch (\Throwable $ignored) {
            return [];
        }
    }
}
