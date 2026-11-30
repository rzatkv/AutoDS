<?php
/**
 * Services page — the SEPARATE service-records table (brief §9.1–9.3, §5).
 *
 * Admin-only page: the Shape value (shaped bandwidth + input|output type)
 * is shown and edited HERE, never in any client-area template.
 *
 * Each row: AutoDS service ID (ADS-SRV-YYYY-NNNNNN) mapped to its WHMCS
 * service + client, package, status, interface, router device, IP range,
 * interface type, Shape. The edit form fills the subsequent fields; saving
 * a Shape value runs the device check and applies the limit when missing
 * (see autods_addon_handle_post()).
 */
use WHMCS\Database\Capsule;

$editId = (int)($_GET["edit"] ?? 0);
$records = AutodsServiceRecords::all();
$editRecord = $editId > 0 ? AutodsServiceRecords::getByWhmcsServiceId($editId) : null;
?>
<div class="autods-services">
    <h3>Service records <small>— separate table <code>mod_autods_service_records</code></small></h3>
    <p class="text-muted">Every bought service gets an AutoDS service ID here, mapped to its WHMCS service and client. Fill in the fields below; saving a Shape value checks the device and applies the limit when it is not configured.</p>

    <form method="post" action="addonmodules.php?module=autods_addon&action=services" class="form-inline" style="margin-bottom: 14px;">
        <input type="hidden" name="autods_create_record" value="1">
        <input type="number" name="whmcs_service_id" class="form-control input-sm" placeholder="WHMCS service ID" required>
        <input type="number" name="whmcs_client_id" class="form-control input-sm" placeholder="WHMCS client ID" required>
        <input type="text" name="package" class="form-control input-sm" placeholder="Package (optional)">
        <button type="submit" class="btn btn-default btn-sm">Create record</button>
    </form>

    <table class="table table-striped">
        <thead><tr>
            <th>AutoDS service ID</th><th>WHMCS service</th><th>Client</th><th>Package</th><th>Status</th>
            <th>Interface</th><th>Router device</th><th>IP range</th><th>Interface type</th><th>Shape (admin only)</th><th></th>
        </tr></thead>
        <tbody>
        <?php foreach ($records as $row): ?>
            <tr>
                <td><code><?= htmlspecialchars($row->autods_service_id) ?></code></td>
                <td><?= (int)$row->whmcs_service_id ?></td>
                <td><?= (int)$row->whmcs_client_id ?></td>
                <td><?= htmlspecialchars($row->package) ?></td>
                <td><span class="label label-<?= ["active" => "success", "activating" => "warning", "limited" => "danger", "not_renewed" => "warning", "inactive" => "default"][$row->status] ?? "default" ?>"><?= htmlspecialchars($row->status) ?></span></td>
                <td><?= htmlspecialchars($row->interface_name ?: "—") ?></td>
                <td><?= htmlspecialchars($row->router_device ?: "—") ?></td>
                <td><?= htmlspecialchars($row->ip_range ?: "—") ?></td>
                <td><?= htmlspecialchars($row->interface_type ?: "—") ?></td>
                <td><?= $row->shaped_bandwidth_mbps !== null ? htmlspecialchars((string)$row->shaped_bandwidth_mbps) . " Mbps (" . htmlspecialchars((string)$row->shape_type) . ")" : "—" ?></td>
                <td><a href="addonmodules.php?module=autods_addon&action=services&edit=<?= (int)$row->whmcs_service_id ?>" class="btn btn-default btn-xs">Edit</a></td>
            </tr>
        <?php endforeach; ?>
        <?php if ($records === []): ?>
            <tr><td colspan="11" class="text-muted">No service records yet — they are created automatically when a customer buys a service.</td></tr>
        <?php endif; ?>
        </tbody>
    </table>

    <?php if ($editRecord): ?>
    <div class="panel panel-default">
        <div class="panel-heading"><strong>Edit service record <?= htmlspecialchars($editRecord->autods_service_id) ?></strong>
            (WHMCS service <?= (int)$editRecord->whmcs_service_id ?>, client <?= (int)$editRecord->whmcs_client_id ?>)</div>
        <div class="panel-body">
            <form method="post" action="addonmodules.php?module=autods_addon&action=services">
                <input type="hidden" name="autods_save_service" value="1">
                <input type="hidden" name="whmcs_service_id" value="<?= (int)$editRecord->whmcs_service_id ?>">
                <input type="hidden" name="whmcs_client_id" value="<?= (int)$editRecord->whmcs_client_id ?>">
                <div class="row">
                    <div class="col-md-4"><label>Interface on device</label>
                        <input type="text" name="interface_name" class="form-control" value="<?= htmlspecialchars($editRecord->interface_name) ?>" placeholder="e.g. GigabitEthernet0/0/1"></div>
                    <div class="col-md-4"><label>Router device</label>
                        <input type="text" name="router_device" class="form-control" value="<?= htmlspecialchars($editRecord->router_device) ?>" placeholder="e.g. Cisco 7606"></div>
                    <div class="col-md-4"><label>IP range</label>
                        <input type="text" name="ip_range" class="form-control" value="<?= htmlspecialchars($editRecord->ip_range) ?>" placeholder="e.g. 192.0.2.0/28"></div>
                </div>
                <div class="row" style="margin-top: 10px;">
                    <div class="col-md-4"><label>Interface type</label>
                        <select name="interface_type" class="form-control">
                            <option value="">—</option>
                            <?php foreach (AutodsServiceRecords::INTERFACE_TYPES as $t): ?>
                            <option value="<?= $t ?>" <?= $editRecord->interface_type === $t ? "selected" : "" ?>><?= $t ?></option>
                            <?php endforeach; ?>
                        </select></div>
                    <div class="col-md-4"><label>Shape — bandwidth (Mbps)</label>
                        <input type="number" step="0.01" min="0" name="shaped_bandwidth_mbps" class="form-control" value="<?= $editRecord->shaped_bandwidth_mbps !== null ? htmlspecialchars((string)$editRecord->shaped_bandwidth_mbps) : "" ?>" placeholder="e.g. 100"></div>
                    <div class="col-md-4"><label>Shape — type (service-policy)</label>
                        <select name="shape_type" class="form-control">
                            <option value="">—</option>
                            <?php foreach (AutodsServiceRecords::SHAPE_TYPES as $t): ?>
                            <option value="<?= $t ?>" <?= $editRecord->shape_type === $t ? "selected" : "" ?>><?= $t ?></option>
                            <?php endforeach; ?>
                        </select></div>
                </div>
                <div class="row" style="margin-top: 10px;">
                    <div class="col-md-4"><label>Status</label>
                        <select name="status" class="form-control">
                            <?php foreach (AutodsServiceRecords::STATUSES as $st): ?>
                            <option value="<?= $st ?>" <?= $editRecord->status === $st ? "selected" : "" ?>><?= $st ?> — <?= AutodsStatusLabels::label($st, "fa") ?> / <?= AutodsStatusLabels::label($st, "en") ?></option>
                            <?php endforeach; ?>
                        </select></div>
                </div>
                <p class="text-muted" style="margin-top: 10px;">Saving a Shape value checks whether the limit is configured on the router/switch and applies it when it is not (logged under category “shape”).</p>
                <button type="submit" class="btn btn-primary">Save service record</button>
                <a href="addonmodules.php?module=autods_addon&action=services" class="btn btn-default">Cancel</a>
            </form>
        </div>
    </div>
    <?php endif; ?>
</div>
