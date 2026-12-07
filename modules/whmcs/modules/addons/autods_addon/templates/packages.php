<?php
/**
 * Packages page — traffic packages + VAT + currency (brief §9.10–13).
 *
 * The admin defines packages (name, traffic amount, price, active). The
 * 10% VAT toggle and the currency (تومان | ریال) live here too. Currency
 * has NO hardcoded default: until the admin chooses, the page forces the
 * choice (banner below) and packages cannot be saved; every amount in
 * the module is then displayed in the chosen currency consistently.
 */
// Self-healing (1.1.2): create the settings + packages tables on first
// view when activation never created them (the 1.1.1 guard bug).
AutodsModuleSettings::ensureTable();
AutodsPackages::ensureTable();

$currency = AutodsModuleSettings::getCurrency();
$vatEnabled = AutodsModuleSettings::isVatEnabled();
$editId = (int)($_GET["edit"] ?? 0);
$editPackage = $editId > 0 ? AutodsPackages::get($editId) : null;
$packages = AutodsPackages::all();
?>
<div class="autods-packages">
    <h3>Traffic packages, VAT &amp; currency</h3>

    <?php if ($currency === null): ?>
    <div class="alert alert-warning"><strong>Currency not chosen yet.</strong>
        Please choose the currency below (تومان or ریال) — packages cannot be saved and traffic purchases stay blocked until you do. There is no default currency.</div>
    <?php endif; ?>

    <div class="panel panel-default">
        <div class="panel-heading"><strong>Currency &amp; VAT</strong></div>
        <div class="panel-body">
            <form method="post" action="addonmodules.php?module=autods_addon&action=packages" class="form-inline">
                <input type="hidden" name="autods_save_settings" value="1">
                <label>Currency
                    <select name="currency" class="form-control" required>
                        <option value="">— choose —</option>
                        <?php foreach (AutodsModuleSettings::CURRENCIES as $code => $label): ?>
                        <option value="<?= $code ?>" <?= $currency === $code ? "selected" : "" ?>><?= $label ?> (<?= $code ?>)</option>
                        <?php endforeach; ?>
                    </select>
                </label>
                <label style="margin-inline-start: 16px;">
                    <input type="checkbox" name="vat_enabled" value="1" <?= $vatEnabled ? "checked" : "" ?>>
                    Add 10% VAT (مالیات بر ارزش افزوده) to package amounts
                </label>
                <button type="submit" class="btn btn-primary btn-sm">Save settings</button>
            </form>
            <p class="text-muted">When VAT is on, displayed and charged amounts include 10% VAT and the breakdown shows the VAT line. Current currency: <strong><?= $currency !== null ? htmlspecialchars(AutodsModuleSettings::CURRENCIES[$currency]) : "— not chosen —" ?></strong></p>
        </div>
    </div>

    <div class="panel panel-default">
        <div class="panel-heading"><strong>Customer visibility — what customers can see</strong></div>
        <div class="panel-body">
            <p class="text-muted">Three separate switches (defaults ON). When a switch is OFF, that item is not rendered for the customer at all — no section, no empty shell — and its data is not sent to the client area. The flags are also published by the backend (<code>GET /whmcs/module/settings</code>: <code>show_usage_graph</code> / <code>show_usage_log</code> / <code>show_purchase_log</code>); the backend value wins when reachable, these local values are the fallback.</p>
            <form method="post" action="addonmodules.php?module=autods_addon&action=packages">
                <input type="hidden" name="autods_save_visibility" value="1">
                <label style="display: block;"><input type="checkbox" name="show_usage_graph" value="1" <?= AutodsModuleSettings::isShowUsageGraph() ? "checked" : "" ?>> Show usage graph to customers (نمودار مصرف)</label>
                <label style="display: block;"><input type="checkbox" name="show_usage_log" value="1" <?= AutodsModuleSettings::isShowUsageLog() ? "checked" : "" ?>> Show usage log to customers (لاگ مصرف)</label>
                <label style="display: block;"><input type="checkbox" name="show_purchase_log" value="1" <?= AutodsModuleSettings::isShowPurchaseLog() ? "checked" : "" ?>> Show purchase log to customers (لاگ خریدها)</label>
                <button type="submit" class="btn btn-primary btn-sm" style="margin-top: 8px;">Save visibility</button>
            </form>
        </div>
    </div>

    <div class="panel panel-default">
        <div class="panel-heading"><strong><?= $editPackage ? "Edit package" : "Add package" ?></strong></div>
        <div class="panel-body">
            <form method="post" action="addonmodules.php?module=autods_addon&action=packages" class="form-inline">
                <input type="hidden" name="autods_save_package" value="1">
                <input type="hidden" name="package_id" value="<?= $editPackage ? (int)$editPackage->id : 0 ?>">
                <input type="text" name="name" class="form-control input-sm" placeholder="Package name" value="<?= $editPackage ? htmlspecialchars($editPackage->name) : "" ?>" required <?= $currency === null ? "disabled" : "" ?>>
                <input type="number" step="0.01" min="0.01" name="traffic_gb" class="form-control input-sm" placeholder="Traffic (GB)" value="<?= $editPackage ? htmlspecialchars((string)$editPackage->traffic_gb) : "" ?>" required <?= $currency === null ? "disabled" : "" ?>>
                <input type="number" step="0.01" min="0" name="price" class="form-control input-sm" placeholder="Price (base)" value="<?= $editPackage ? htmlspecialchars((string)$editPackage->price) : "" ?>" required <?= $currency === null ? "disabled" : "" ?>>
                <label><input type="checkbox" name="active" value="1" <?= !$editPackage || $editPackage->active ? "checked" : "" ?> <?= $currency === null ? "disabled" : "" ?>> Active</label>
                <button type="submit" class="btn btn-primary btn-sm" <?= $currency === null ? "disabled" : "" ?>><?= $editPackage ? "Save changes" : "Add package" ?></button>
                <?php if ($editPackage): ?><a href="addonmodules.php?module=autods_addon&action=packages" class="btn btn-default btn-sm">Cancel</a><?php endif; ?>
            </form>
        </div>
    </div>

    <table class="table table-striped">
        <thead><tr><th>ID</th><th>Name</th><th>Traffic (GB)</th><th>Base price</th><th>VAT (10%)</th><th>Total</th><th>Status</th><th></th></tr></thead>
        <tbody>
        <?php foreach ($packages as $pkg): ?>
            <?php $bd = AutodsPackages::breakdown($pkg); ?>
            <tr>
                <td><?= (int)$pkg->id ?></td>
                <td><?= htmlspecialchars($pkg->name) ?></td>
                <td><?= htmlspecialchars((string)$pkg->traffic_gb) ?></td>
                <td><?= htmlspecialchars((string)$bd["base"]) ?> <?= htmlspecialchars(AutodsModuleSettings::currencyLabel()) ?></td>
                <td><?= $bd["vat_rate"] > 0 ? htmlspecialchars((string)$bd["vat"]) . " " . htmlspecialchars(AutodsModuleSettings::currencyLabel()) : "—" ?></td>
                <td><strong><?= htmlspecialchars((string)$bd["total"]) ?> <?= htmlspecialchars(AutodsModuleSettings::currencyLabel()) ?></strong></td>
                <td><span class="label label-<?= $pkg->active ? "success" : "default" ?>"><?= $pkg->active ? "active" : "inactive" ?></span></td>
                <td>
                    <a href="addonmodules.php?module=autods_addon&action=packages&edit=<?= (int)$pkg->id ?>" class="btn btn-default btn-xs">Edit</a>
                    <form method="post" action="addonmodules.php?module=autods_addon&action=packages" style="display: inline;" onsubmit="return confirm('Delete this package?');">
                        <input type="hidden" name="autods_delete_package" value="1">
                        <input type="hidden" name="package_id" value="<?= (int)$pkg->id ?>">
                        <button type="submit" class="btn btn-danger btn-xs">Delete</button>
                    </form>
                </td>
            </tr>
        <?php endforeach; ?>
        <?php if ($packages === []): ?>
            <tr><td colspan="8" class="text-muted">No packages yet — add the first one above.</td></tr>
        <?php endif; ?>
        </tbody>
    </table>
</div>
