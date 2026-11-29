<?php
/**
 * AutodsOutbox: local durable queue for actions that could not reach AutoDS.
 *
 * Backed by a dedicated table (tblautods_outbox) that this module creates on
 * activation. Every retry sends the same Idempotency-Key so AutoDS can dedupe
 * — a retried action can never execute twice.
 *
 * Flush triggers: DailyCronJob hook (hooks.php) and the admin "Retry queue item"
 * button. Nothing here touches WHMCS core tables.
 */
class AutodsOutbox
{
    public static function tableName(): string
    {
        return "tblautods_outbox";
    }

    public static function ensureTable(): void
    {
        if (!class_exists("Capsule")) {
            return;
        }
        if (\WHMCS\Database\Capsule::schema()->hasTable(self::tableName())) {
            return;
        }
        \WHMCS\Database\Capsule::schema()->create(self::tableName(), function ($table) {
            $table->increments("id");
            $table->string("action", 40);
            $table->unsignedInteger("serviceid");
            $table->string("idempotency_key", 64)->unique();
            $table->text("payload_json");
            $table->string("status", 20)->default("pending"); // pending|running|done|failed|dead
            $table->unsignedInteger("attempts")->default(0);
            $table->dateTime("next_attempt_at")->nullable();
            $table->dateTime("sent_at")->nullable();
            $table->string("last_error", 500)->nullable();
            $table->timestamp("created_at")->useCurrent();
            $table->index(["status", "next_attempt_at"]);
            $table->index("serviceid");
        });
    }

    /**
     * Queue one event; the idempotency key is deterministic on
     * action + serviceid so a repeated enqueue cannot run twice.
     */
    public static function enqueue(string $action, int $serviceId, array $payload): string
    {
        self::ensureTable();
        $key = self::keyFor($action, $serviceId, $payload);
        $existing = \WHMCS\Database\Capsule::table(self::tableName())
            ->where("idempotency_key", $key)->first();
        if ($existing) {
            return $key; // already queued; idempotent
        }
        \WHMCS\Database\Capsule::table(self::tableName())->insert([
            "action" => substr($action, 0, 40),
            "serviceid" => $serviceId,
            "idempotency_key" => $key,
            "payload_json" => json_encode($payload, JSON_UNESCAPED_UNICODE),
            "status" => "pending",
            "attempts" => 0,
            "next_attempt_at" => date("Y-m-d H:i:s"),
            "created_at" => date("Y-m-d H:i:s"),
        ]);
        return $key;
    }

    /** Deterministic idempotency key for an action + service (+ payload hash when the payload matters). */
    public static function keyFor(string $action, int $serviceId, array $payload): string
    {
        // billing-cycle relevant fields participate so a plan change cannot be
        // mistaken for a retry of the original create
        $relevant = array_intersect_key($payload, array_flip([
            "package", "billing_cycle", "next_due_date", "status",
        ]));
        ksort($relevant);
        return hash("sha256", $action . "|" . $serviceId . "|" . json_encode($relevant));
    }

    public static function depth(int $serviceId): int
    {
        return (int)\WHMCS\Database\Capsule::table(self::tableName())
            ->where("serviceid", $serviceId)
            ->whereIn("status", ["pending", "failed"])
            ->count();
    }

    public static function oldestPendingAgeSeconds(int $serviceId): ?int
    {
        $row = \WHMCS\Database\Capsule::table(self::tableName())
            ->where("serviceid", $serviceId)
            ->whereIn("status", ["pending", "failed"])
            ->orderBy("created_at")
            ->first();
        if (!$row) {
            return null;
        }
        return time() - strtotime($row->created_at);
    }

    /** Mark all failed rows as pending and try again now. */
    public static function retry(int $serviceId): void
    {
        \WHMCS\Database\Capsule::table(self::tableName())
            ->where("serviceid", $serviceId)
            ->whereIn("status", ["failed", "dead"])
            ->update(["status" => "pending", "next_attempt_at" => date("Y-m-d H:i:s")]);
    }

    /**
     * Send all due pending rows. Called by the DailyCronJob hook and by the
     * admin Retry button. Exponential backoff: 1, 2, 4, 8, 16, 30 minutes, then
     * the row becomes dead (a manual retry revives it).
     */
    public static function flushDue(?AutodsClient $client = null, int $maxAttempts = 6): int
    {
        if ($client === null) {
            return 0;
        }
        $sent = 0;
        $rows = \WHMCS\Database\Capsule::table(self::tableName())
            ->whereIn("status", ["pending", "failed"])
            ->where("next_attempt_at", "<=", date("Y-m-d H:i:s"))
            ->orderBy("id")
            ->limit(100)
            ->get();
        foreach ($rows as $row) {
            $attempts = $row->attempts + 1;
            try {
                $client->call(
                    "POST",
                    "/whmcs/" . $row->action,
                    json_decode($row->payload_json, true),
                    $row->idempotency_key
                );
                \WHMCS\Database\Capsule::table(self::tableName())
                    ->where("id", $row->id)
                    ->update(["status" => "done", "attempts" => $attempts,
                              "sent_at" => date("Y-m-d H:i:s"), "last_error" => null]);
                $sent++;
            } catch (\Throwable $e) {
                $dead = $attempts >= $maxAttempts;
                $backoffMinutes = min(30, 2 ** max(0, $attempts - 1));
                \WHMCS\Database\Capsule::table(self::tableName())
                    ->where("id", $row->id)
                    ->update([
                        "status" => $dead ? "dead" : "failed",
                        "attempts" => $attempts,
                        "next_attempt_at" => date("Y-m-d H:i:s", time() + $backoffMinutes * 60),
                        "last_error" => substr(Redact::text($e->getMessage()), 0, 500),
                    ]);
            }
        }
        return $sent;
    }
}
