<?php
/**
 * AutodsModuleLog: categorized module logs (brief §9.15 / rule 15).
 *
 * ALL module logs are viewable by the admin in the WHMCS addon admin area,
 * CATEGORIZED and each category filterable:
 *   purchases — traffic package purchases
 *   usage     — usage events / usage fetches
 *   shape     — Shape checks and Shape applications on the device
 *   wallet    — wallet charges, deductions, insufficient-funds notices
 *   actions   — provisioning lifecycle actions (create/suspend/renew/...)
 *   errors    — failures (API unreachable, validation, unexpected)
 *   webhook   — AutoDS usage webhooks received (success + signature failures)
 *
 * Backed by a dedicated table (mod_autods_logs) — never the WHMCS core
 * tables. The addon "Logs" page renders these with the AutoDS panel's
 * design language (glass cards, gradient header, status pills).
 */
class AutodsModuleLog
{
    public const TABLE = "mod_autods_logs";

    public const CATEGORIES = ["purchases", "usage", "shape", "wallet", "actions", "errors", "webhook"];

    /** fa+en labels for the log-viewer filter chips. */
    public const CATEGORY_LABELS = [
        "purchases" => ["fa" => "خریدها", "en" => "Purchases"],
        "usage" => ["fa" => "مصرف", "en" => "Usage"],
        "shape" => ["fa" => "Shape", "en" => "Shape"],
        "wallet" => ["fa" => "کیف پول", "en" => "Wallet"],
        "actions" => ["fa" => "اقدامات", "en" => "Actions"],
        "errors" => ["fa" => "خطاها", "en" => "Errors"],
        "webhook" => ["fa" => "وب‌هوک", "en" => "Webhook"],
    ];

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
            $table->string("category", 20);
            $table->unsignedInteger("whmcs_service_id")->nullable();
            $table->unsignedInteger("whmcs_client_id")->nullable();
            $table->string("message", 500);
            $table->text("detail_json")->nullable();
            $table->timestamp("created_at")->useCurrent();
            $table->index("category");
            $table->index("whmcs_service_id");
            $table->index("created_at");
        });
    }

    /**
     * Write one log row. Unknown categories fall back to "actions".
     * $detail is stored as JSON (never secrets — callers must redact first).
     */
    public static function log(string $category, string $message, ?int $whmcsServiceId = null, ?int $whmcsClientId = null, array $detail = []): void
    {
        if (!in_array($category, self::CATEGORIES, true)) {
            $category = "actions";
        }
        try {
            self::ensureTable();
            \WHMCS\Database\Capsule::table(self::TABLE)->insert([
                "category" => $category,
                "whmcs_service_id" => $whmcsServiceId,
                "whmcs_client_id" => $whmcsClientId,
                "message" => substr($message, 0, 500),
                "detail_json" => $detail !== [] ? json_encode($detail, JSON_UNESCAPED_UNICODE) : null,
                "created_at" => date("Y-m-d H:i:s"),
            ]);
        } catch (\Throwable $ignored) {
            // logging must never break the action it describes
        }
    }

    /**
     * Rows for the addon log viewer: optional category filter + free-text
     * search (message / service id / client id), newest first.
     */
    public static function list(?string $category = null, string $search = "", int $limit = 100, int $offset = 0): array
    {
        try {
            $query = \WHMCS\Database\Capsule::table(self::TABLE);
            if ($category !== null && in_array($category, self::CATEGORIES, true)) {
                $query->where("category", $category);
            }
            $search = trim($search);
            if ($search !== "") {
                $query->where(function ($q) use ($search) {
                    $q->where("message", "like", "%" . $search . "%");
                    if (ctype_digit($search)) {
                        $q->orWhere("whmcs_service_id", (int)$search);
                        $q->orWhere("whmcs_client_id", (int)$search);
                    }
                });
            }
            return $query->orderByDesc("id")->limit($limit)->offset($offset)->get()->all();
        } catch (\Throwable $ignored) {
            return [];
        }
    }

    /** Per-category counts for the filter chips. */
    public static function countsByCategory(): array
    {
        $counts = array_fill_keys(self::CATEGORIES, 0);
        try {
            $rows = \WHMCS\Database\Capsule::table(self::TABLE)
                ->selectRaw("category, COUNT(*) as n")
                ->groupBy("category")
                ->get();
            foreach ($rows as $row) {
                if (isset($counts[$row->category])) {
                    $counts[$row->category] = (int)$row->n;
                }
            }
        } catch (\Throwable $ignored) {
            // empty counts on a fresh install
        }
        return $counts;
    }
}
