<?php
/**
 * Queue viewer — uses WHMCS admin-friendly markup (no custom CSS, theme already loaded).
 */
use WHMCS\Database\Capsule;

$rows = Capsule::table("tblautods_outbox")
    ->orderByDesc("id")->limit(50)->get();
?>
<a href="addonmodules.php?module=autods_addon&action=panel" class="btn btn-primary btn-sm">Panel</a>
<a href="addonmodules.php?module=autods_addon&action=help" class="btn btn-default btn-sm">Help</a>
<a href="addonmodules.php?module=autods_addon&action=about" class="btn btn-default btn-sm">About</a>
<table class="table table-striped mt-3">
    <thead><tr><th>ID</th><th>Action</th><th>Service</th><th>Status</th><th>Attempts</th><th>Next attempt</th><th>Last error</th></tr></thead>
    <tbody>
    <?php foreach ($rows as $row): ?>
        <tr>
            <td><?= (int)$row->id ?></td>
            <td><?= htmlspecialchars($row->action) ?></td>
            <td><?= (int)$row->serviceid ?></td>
            <td><span class="label label-<?= ['pending' => 'default', 'failed' => 'warning', 'dead' => 'danger', 'done' => 'success'][$row->status] ?? 'default' ?>"><?= htmlspecialchars($row->status) ?></span></td>
            <td><?= (int)$row->attempts ?></td>
            <td><?= htmlspecialchars($row->next_attempt_at ?? '-') ?></td>
            <td><?= htmlspecialchars(substr((string)$row->last_error, 0, 80)) ?></td>
        </tr>
    <?php endforeach; ?>
    </tbody>
</table>
