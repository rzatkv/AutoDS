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
 *
 * The seized reason (round 3, 2026-12-01) is shown and edited HERE ONLY:
 * it is admin-only data from the AutoDS panel and must NEVER appear in a
 * client-area template (overview.tpl / panel.tpl / purchase.tpl) or in any
 * customer-facing payload.
 */
// Self-healing (1.1.2): create the service-records table on first view
// when activation never created it (the 1.1.1 guard bug).
AutodsServiceRecords::ensureTable();

$editId = (int)($_GET["edit"] ?? 0);
$records = AutodsServiceRecords::all();
$editRecord = $editId > 0 ? AutodsServiceRecords::getByWhmcsServiceId($editId) : null;
// Round 3 (2026-12-01): panel-backed option lists — service groups,
// devices + interfaces — cached for an hour, with a manual-field
// fallback when the panel is unreachable (see AutodsPanelLists).
// The remaining-traffic columns below read the same panel numbers
// the panel popup shows (GET /whmcs/services/<id>/usage); the panel
// is the source of truth — no remaining math is done here.
$panelClient = autods_addon_client();
$panelGroups = AutodsPanelLists::serviceGroups($panelClient);
$panelDevices = AutodsPanelLists::devices($panelClient);
$panelListsNote = $panelClient === null
    ? "Panel not configured — service fields are manual text until a panel server is set up."
    : (($panelGroups === [] && $panelDevices === [])
        ? "Panel unreachable and no cached lists — service fields are manual text; they refresh automatically when the panel answers."
        : "");
?>
<div class="autods-services">
    <h3>Service records <small>— separate table <code>mod_autods_service_records</code></small></h3>
    <p class="text-muted">Every bought service gets an AutoDS service ID here, mapped to its WHMCS service and client. Fill in the fields below; saving a Shape value checks the device and applies the limit when it is not configured.</p>

    <form method="post" action="addonmodules.php?module=autods_addon&action=services" class="form-inline" style="margin-bottom: 14px;">
        <input type="hidden" name="autods_create_record" value="1">
        <input type="number" name="whmcs_service_id" class="form-control input-sm" placeholder="WHMCS service ID" required>
        <input type="number" name="whmcs_client_id" class="form-control input-sm" placeholder="WHMCS client ID" required>
        <input type="text" name="package" class="form-control input-sm" placeholder="Package (optional)">
        <?php if ($panelGroups !== []): ?>
        <select name="service_group_id" class="form-control input-sm" title="Service group (panel)">
            <option value="">Service group (optional)</option>
            <?php foreach ($panelGroups as $group): ?>
            <option value="<?= (int)$group["id"] ?>"><?= htmlspecialchars((string)($group["name"] ?? "")) ?><?= isset($group["traffic_basis"]) ? " — " . htmlspecialchars((string)$group["traffic_basis"]) : "" ?></option>
            <?php endforeach; ?>
        </select>
        <?php endif; ?>
        <button type="submit" class="btn btn-default btn-sm">Create record</button>
    </form>

    <table class="table table-striped">
        <thead><tr>
            <th>AutoDS service ID</th><th>WHMCS service</th><th>Client</th><th>Package</th><th>Status</th>
            <th>Interface</th><th>Router device</th><th>IP range</th><th>Interface type</th><th>Shape (admin only)</th><th>Seized reason (admin only)</th>
            <th>Service group</th><th>Purchased (GB)</th><th>Used (GB)</th><th>Remaining (GB)</th><th>Basis</th><th></th>
        </tr></thead>
        <tbody>
        <?php foreach ($records as $row): ?>
            <?php $usage = AutodsPanelLists::usageForService($panelClient, (int)$row->whmcs_service_id); ?>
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
                <td><?= !empty($row->seized_reason) ? htmlspecialchars((string)$row->seized_reason) : "—" ?></td>
                <td><?= !empty($row->service_group_name) ? htmlspecialchars((string)$row->service_group_name) : "—" ?></td>
                <td><?= $usage !== null ? htmlspecialchars((string)($usage["quotaGb"] ?? "—")) : "—" ?></td>
                <td><?= $usage !== null ? htmlspecialchars((string)($usage["usedGb"] ?? "—")) : "—" ?></td>
                <td><?= $usage !== null ? htmlspecialchars((string)($usage["remainingGb"] ?? "—")) : "—" ?></td>
                <td><?= $usage !== null ? htmlspecialchars(AutodsPanelLists::basisLabel(is_array($usage["traffic_basis"] ?? null) ? $usage["traffic_basis"] : null)) : "—" ?></td>
                <td><a href="addonmodules.php?module=autods_addon&action=services&edit=<?= (int)$row->whmcs_service_id ?>" class="btn btn-default btn-xs">Edit</a></td>
            </tr>
        <?php endforeach; ?>
        <?php if ($records === []): ?>
            <tr><td colspan="17" class="text-muted">No service records yet — they are created automatically when a customer buys a service.</td></tr>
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
                        <?php if ($panelDevices !== []): ?>
                        <select name="interface_name" class="form-control">
                            <option value="">—</option>
                            <?php foreach ($panelDevices as $device): ?>
                            <optgroup label="<?= htmlspecialchars((string)($device["name"] ?? "")) ?>">
                                <?php foreach (($device["interfaces"] ?? []) as $iface): ?>
                                <option value="<?= htmlspecialchars((string)($iface["ifname"] ?? "")) ?>" <?= $editRecord->interface_name === (string)($iface["ifname"] ?? "") ? "selected" : "" ?>><?= htmlspecialchars((string)($iface["ifname"] ?? "")) ?><?= isset($iface["ifindex"]) ? " (ifIndex " . (int)$iface["ifindex"] . ")" : "" ?></option>
                                <?php endforeach; ?>
                            </optgroup>
                            <?php endforeach; ?>
                            <?php if ($editRecord->interface_name !== "" && !in_array($editRecord->interface_name, array_column(array_merge(...array_map(fn($d) => $d["interfaces"] ?? [], $panelDevices)), "ifname"), true)): ?>
                            <option value="<?= htmlspecialchars($editRecord->interface_name) ?>" selected><?= htmlspecialchars($editRecord->interface_name) ?> (stored)</option>
                            <?php endif; ?>
                        </select>
                        <?php else: ?>
                        <input type="text" name="interface_name" class="form-control" value="<?= htmlspecialchars($editRecord->interface_name) ?>" placeholder="e.g. GigabitEthernet0/0/1">
                        <?php endif; ?></div>
                    <div class="col-md-4"><label>Router device</label>
                        <?php if ($panelDevices !== []): ?>
                        <select name="router_device" class="form-control">
                            <option value="">—</option>
                            <?php foreach ($panelDevices as $device): ?>
                            <option value="<?= htmlspecialchars((string)($device["name"] ?? "")) ?>" <?= $editRecord->router_device === (string)($device["name"] ?? "") ? "selected" : "" ?>><?= htmlspecialchars((string)($device["name"] ?? "")) ?> (<?= htmlspecialchars((string)($device["mgmt_ip"] ?? "")) ?>)</option>
                            <?php endforeach; ?>
                            <?php if ($editRecord->router_device !== "" && !in_array($editRecord->router_device, array_column($panelDevices, "name"), true)): ?>
                            <option value="<?= htmlspecialchars($editRecord->router_device) ?>" selected><?= htmlspecialchars($editRecord->router_device) ?> (stored)</option>
                            <?php endif; ?>
                        </select>
                        <?php else: ?>
                        <input type="text" name="router_device" class="form-control" value="<?= htmlspecialchars($editRecord->router_device) ?>" placeholder="e.g. Cisco 7606">
                        <?php endif; ?></div>
                    <div class="col-md-4"><label>IP range</label>
                        <input type="text" name="ip_range" class="form-control" value="<?= htmlspecialchars($editRecord->ip_range) ?>" placeholder="e.g. 192.0.2.0/28"></div>
                </div>
                <div class="row" style="margin-top: 10px;">
                    <div class="col-md-4"><label>Service group (panel)</label>
                        <?php if ($panelGroups !== []): ?>
                        <select name="service_group_id" class="form-control">
                            <option value="">— (no group)</option>
                            <?php foreach ($panelGroups as $group): ?>
                            <option value="<?= (int)$group["id"] ?>" <?= (int)($editRecord->service_group_id ?? 0) === (int)$group["id"] ? "selected" : "" ?>><?= htmlspecialchars((string)($group["name"] ?? "")) ?><?= isset($group["traffic_basis"]) ? " — " . htmlspecialchars((string)$group["traffic_basis"]) : "" ?></option>
                            <?php endforeach; ?>
                        </select>
                        <p class="help-block">Feeds the panel traffic-basis cascade (download / upload / both). The group is pushed to the panel on save.</p>
                        <?php else: ?>
                        <input type="number" min="0" name="service_group_id" class="form-control" value="<?= (int)($editRecord->service_group_id ?? 0) ?: "" ?>" placeholder="Panel group ID">
                        <p class="help-block">Panel unreachable — enter the panel service-group ID manually (<?= htmlspecialchars((string)($editRecord->service_group_name ?? "")) ?: "no group stored" ?>).</p>
                        <?php endif; ?></div>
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
                <div class="row" style="margin-top: 10px;">
                    <div class="col-md-8"><label>Seized reason (admin only)</label>
                        <textarea name="seized_reason" class="form-control" rows="2" maxlength="500" placeholder="e.g. Court order 123 — traffic seized"><?= htmlspecialchars((string)($editRecord->seized_reason ?? "")) ?></textarea>
                        <p class="help-block">Shown on this admin page only — never to the customer. Mirrors the reason set in the AutoDS panel when a service is seized; leave blank to clear it.</p></div>
                </div>
                <p class="text-muted" style="margin-top: 10px;">Saving a Shape value checks whether the limit is configured on the router/switch and applies it when it is not (logged under category “shape”).</p>
                <button type="submit" class="btn btn-primary">Save service record</button>
                <a href="addonmodules.php?module=autods_addon&action=services" class="btn btn-default">Cancel</a>
            </form>
        </div>
    </div>
    <?php endif; ?>
</div>
