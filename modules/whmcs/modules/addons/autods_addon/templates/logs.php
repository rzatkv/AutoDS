<?php
/**
 * Logs page — ALL module logs, CATEGORIZED (brief §9.15 / rule 15).
 *
 * Categories: purchases, usage, shape, wallet, actions, errors, webhook.
 * Each category is filterable via the chips below (with counts), plus a
 * free-text search. Built in the AutoDS panel's design language: glass
 * cards, magenta -> violet gradient header, status pills. Per-row detail
 * expands inline; timestamps on every row.
 *
 * Variables used here are all defined in this file or in the addon
 * controller (AutodsModuleLog / $action / $autods_notice): the template
 * queries the log class directly, like the queue viewer queries Capsule.
 */
// Self-healing (1.1.2): create the logs table on first view when
// activation never created it (the 1.1.1 guard bug).
AutodsModuleLog::ensureTable();

$activeCategory = $_GET["category"] ?? "";
if (!in_array($activeCategory, AutodsModuleLog::CATEGORIES, true)) {
    $activeCategory = "";
}
$search = trim((string)($_GET["q"] ?? ""));
$page = max(1, (int)($_GET["page"] ?? 1));
$perPage = 50;
$offset = ($page - 1) * $perPage;
$counts = AutodsModuleLog::countsByCategory();
$totalAll = array_sum($counts);
$rows = AutodsModuleLog::list($activeCategory === "" ? null : $activeCategory, $search, $perPage, $offset);
$categoryColors = [
    "purchases" => "#22c55e", "usage" => "#3b82f6", "shape" => "#8b5cf6",
    "wallet" => "#f59e0b", "actions" => "#06b6d4", "errors" => "#ef4444",
    "webhook" => "#d946ef",
];
?>
<div class="autods-logs">
    <div class="autods-logs-header">
        <h3>Module logs</h3>
        <p>Every module event, categorized — filter by category or search the messages.</p>
    </div>

    <form method="get" action="addonmodules.php" class="autods-logs-filter">
        <input type="hidden" name="module" value="autods_addon">
        <input type="hidden" name="action" value="logs">
        <div class="autods-chips">
            <a href="addonmodules.php?module=autods_addon&action=logs" class="autods-chip <?= $activeCategory === "" ? "active" : "" ?>">All <span class="autods-chip-count"><?= (int)$totalAll ?></span></a>
            <?php foreach (AutodsModuleLog::CATEGORIES as $cat): ?>
            <a href="addonmodules.php?module=autods_addon&action=logs&category=<?= $cat ?>" class="autods-chip <?= $activeCategory === $cat ? "active" : "" ?>" style="--chip-color: <?= $categoryColors[$cat] ?>">
                <?= htmlspecialchars(AutodsModuleLog::CATEGORY_LABELS[$cat]["fa"]) ?> / <?= htmlspecialchars(AutodsModuleLog::CATEGORY_LABELS[$cat]["en"]) ?>
                <span class="autods-chip-count"><?= (int)($counts[$cat] ?? 0) ?></span>
            </a>
            <?php endforeach; ?>
        </div>
        <div class="autods-logs-search">
            <input type="text" name="q" class="form-control" placeholder="Search messages, service ID, client ID…" value="<?= htmlspecialchars($search) ?>">
            <button type="submit" class="btn btn-primary">Search</button>
            <?php if ($search !== ""): ?><a href="addonmodules.php?module=autods_addon&action=logs<?= $activeCategory !== "" ? "&category=" . urlencode($activeCategory) : "" ?>" class="btn btn-default">Clear</a><?php endif; ?>
        </div>
    </form>

    <?php if ($rows === []): ?>
        <div class="autods-empty">No log entries<?= $activeCategory !== "" ? " in category “" . htmlspecialchars($activeCategory) . "”" : "" ?><?= $search !== "" ? " matching “" . htmlspecialchars($search) . "”" : "" ?>.</div>
    <?php else: ?>
    <div class="autods-log-list">
        <?php foreach ($rows as $row): ?>
        <div class="autods-log-card">
            <div class="autods-log-top">
                <span class="autods-pill" style="background: <?= $categoryColors[$row->category] ?? "#6b7280" ?>"><?= htmlspecialchars(AutodsModuleLog::CATEGORY_LABELS[$row->category]["fa"] ?? $row->category) ?> / <?= htmlspecialchars(AutodsModuleLog::CATEGORY_LABELS[$row->category]["en"] ?? $row->category) ?></span>
                <span class="autods-log-time"><?= htmlspecialchars($row->created_at) ?></span>
            </div>
            <div class="autods-log-message"><?= htmlspecialchars($row->message) ?></div>
            <div class="autods-log-meta">
                <?php if ($row->whmcs_service_id): ?>Service <code><?= (int)$row->whmcs_service_id ?></code><?php endif; ?>
                <?php if ($row->whmcs_client_id): ?>&middot; Client <code><?= (int)$row->whmcs_client_id ?></code><?php endif; ?>
                <?php if (!empty($row->detail_json)): ?>
                <details class="autods-log-detail">
                    <summary>Detail</summary>
                    <pre><?= htmlspecialchars($row->detail_json) ?></pre>
                </details>
                <?php endif; ?>
            </div>
        </div>
        <?php endforeach; ?>
    </div>
    <div class="autods-pager">
        <?php if ($page > 1): ?><a href="addonmodules.php?module=autods_addon&action=logs&page=<?= $page - 1 ?><?= $activeCategory !== "" ? "&category=" . urlencode($activeCategory) : "" ?><?= $search !== "" ? "&q=" . urlencode($search) : "" ?>" class="btn btn-default btn-sm">← Newer</a><?php endif; ?>
        <?php if (count($rows) === $perPage): ?><a href="addonmodules.php?module=autods_addon&action=logs&page=<?= $page + 1 ?><?= $activeCategory !== "" ? "&category=" . urlencode($activeCategory) : "" ?><?= $search !== "" ? "&q=" . urlencode($search) : "" ?>" class="btn btn-default btn-sm">Older →</a><?php endif; ?>
        <span class="text-muted">Page <?= $page ?></span>
    </div>
    <?php endif; ?>
</div>

<style>
.autods-logs-header { background: linear-gradient(135deg, #d946ef 0%, #8b5cf6 100%); color: #fff; border-radius: 18px; padding: 18px 22px; margin-bottom: 16px; box-shadow: 0 8px 32px rgba(139, 92, 246, 0.25); }
.autods-logs-header h3 { margin: 0 0 4px; color: #fff; font-weight: 700; }
.autods-logs-header p { margin: 0; opacity: 0.9; }
.autods-chips { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
.autods-chip { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 999px; border: 1px solid var(--chip-color, #8b5cf6); color: var(--chip-color, #8b5cf6); background: rgba(255,255,255,0.7); text-decoration: none; font-size: 13px; font-weight: 600; }
.autods-chip:hover { text-decoration: none; }
.autods-chip.active { background: var(--chip-color, #8b5cf6); color: #fff; }
.autods-chip-count { background: rgba(0,0,0,0.12); border-radius: 999px; padding: 0 7px; font-size: 12px; }
.autods-chip.active .autods-chip-count { background: rgba(255,255,255,0.25); }
.autods-logs-search { display: flex; gap: 8px; margin-bottom: 16px; max-width: 560px; }
.autods-log-list { display: flex; flex-direction: column; gap: 10px; }
.autods-log-card { background: rgba(255,255,255,0.65); backdrop-filter: blur(8px); border: 1px solid rgba(139, 92, 246, 0.18); border-radius: 14px; padding: 12px 16px; box-shadow: 0 4px 16px rgba(139, 92, 246, 0.08); }
.autods-log-top { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 6px; }
.autods-pill { color: #fff; border-radius: 999px; padding: 2px 10px; font-size: 12px; font-weight: 700; }
.autods-log-time { color: #6b7280; font-size: 12px; direction: ltr; }
.autods-log-message { font-weight: 600; }
.autods-log-meta { color: #6b7280; font-size: 12px; margin-top: 4px; }
.autods-log-detail { margin-top: 6px; }
.autods-log-detail pre { background: rgba(0,0,0,0.04); border-radius: 8px; padding: 8px; font-size: 11px; max-height: 220px; overflow: auto; direction: ltr; text-align: left; }
.autods-empty { padding: 24px; text-align: center; color: #6b7280; background: rgba(255,255,255,0.6); border-radius: 14px; border: 1px dashed #d1d5db; }
.autods-pager { display: flex; gap: 10px; align-items: center; margin-top: 14px; }
</style>
