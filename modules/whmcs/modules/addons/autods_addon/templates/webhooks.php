<?php
/**
 * Webhooks settings — BOTH directions (brief §9.17).
 *
 * INCOMING (AutoDS -> WHMCS usage push; the brief calls this direction
 * "outbound" from the AutoDS side — same flow, opposite naming): the
 * receiver URL below is what the admin copies into the AutoDS outbound
 * webhook settings, with the expected event, the signing scheme and the
 * sync interval (default 5 min, 1–60). The receiver itself is
 * modules/addons/autods_addon/webhook.php.
 *
 * OUTGOING (WHMCS -> AutoDS event push; the brief calls this "inbound"
 * from the AutoDS side): service purchased / cancelled / suspended and
 * client updated are POSTed to the AutoDS inbound endpoint
 * (POST /api/v1/webhooks/inbound), HMAC-signed with the shared secret.
 *
 * At the bottom: the DELIVERY LOG for both directions (direction, event,
 * target/source, status, attempts, timestamp). Every delivery is also a
 * categorized log row (category "webhook", see the Logs page).
 */
use WHMCS\Config\Setting;

// Self-healing (1.1.2): create the settings + delivery-log tables on
// first view when activation never created them (the 1.1.1 guard bug).
AutodsModuleSettings::ensureTable();
AutodsWebhookDeliveries::ensureTable();

$systemUrl = "";
try {
    // Documented WHMCS class API for a system setting (replaces the
    // direct tblconfiguration read).
    $value = Setting::getValue("SystemURL");
    $systemUrl = $value !== null ? rtrim((string)$value, "/") : "";
} catch (\Throwable $ignored) {
    // fall through to the host-based fallback
}
if ($systemUrl === "") {
    $scheme = (!empty($_SERVER["HTTPS"]) && $_SERVER["HTTPS"] !== "off") ? "https" : "http";
    $systemUrl = $scheme . "://" . (string)($_SERVER["HTTP_HOST"] ?? "your-whmcs-host");
}
$receiverUrl = $systemUrl . "/modules/addons/autods_addon/webhook.php";
$inboundEnabled = AutodsModuleSettings::isInboundWebhookEnabled();
$syncInterval = AutodsModuleSettings::getSyncIntervalMinutes();
$outboundEnabled = AutodsModuleSettings::isOutboundWebhookEnabled();
$outboundUrl = AutodsModuleSettings::getOutboundUrl();
$outboundUrlConfigured = trim((string)(AutodsModuleSettings::get("webhook_outbound_url", "") ?? "")) !== "";
$secretOverrideSet = AutodsModuleSettings::getOutboundSecretOverride() !== "";
$dirFilter = $_GET["dir"] ?? "";
if (!in_array($dirFilter, ["inbound", "outbound"], true)) {
    $dirFilter = "";
}
$deliveries = AutodsWebhookDeliveries::list($dirFilter === "" ? null : $dirFilter, 50);
?>
<div class="autods-webhooks">
    <div class="autods-logs-header">
        <h3>Webhooks — both directions</h3>
        <p>AutoDS ↔ WHMCS usage pushes and event pushes, HMAC-signed like the existing WHMCS API.</p>
    </div>

    <div class="panel panel-default">
        <div class="panel-heading"><strong>INCOMING — AutoDS → WHMCS (usage push, every <?= (int)$syncInterval ?> min)</strong></div>
        <div class="panel-body">
            <form method="post" action="addonmodules.php?module=autods_addon&action=webhooks">
                <input type="hidden" name="autods_save_webhooks_incoming" value="1">
                <p>Copy this URL into the <strong>AutoDS outbound webhook settings</strong> (target URL):</p>
                <div class="input-group" style="max-width: 720px;">
                    <input type="text" class="form-control" readonly value="<?= htmlspecialchars($receiverUrl) ?>" onclick="this.select();">
                    <span class="input-group-btn"><button type="button" class="btn btn-default" onclick="navigator.clipboard && navigator.clipboard.writeText('<?= htmlspecialchars(addslashes($receiverUrl), ENT_QUOTES) ?>');">Copy</button></span>
                </div>
                <p class="text-muted" style="margin-top: 8px;">
                    Expected event: <code>usage.push</code> (one delivery per service/customer, JSON body with
                    <code>service_public_id</code> / <code>whmcs_service_id</code>, <code>whmcs_client_id</code>,
                    <code>bytes_total</code> for the window, <code>window_start</code>/<code>window_end</code>).<br>
                    Signing: <code>HMAC-SHA256(secret, "POST|&lt;path&gt;|&lt;timestamp&gt;|&lt;nonce&gt;|&lt;sha256(body)&gt;")</code>
                    in headers <code>X-AutoDS-Timestamp</code> / <code>X-AutoDS-Nonce</code> / <code>X-AutoDS-Signature</code>;
                    timestamp ±300 s, nonce replay rejected. The secret is the module API secret from the module settings.
                    Signature failures are rejected (fail closed) and logged under category “webhook”.
                </p>
                <label><input type="checkbox" name="inbound_enabled" value="1" <?= $inboundEnabled ? "checked" : "" ?>> Accept incoming usage pushes</label><br>
                <label style="margin-top: 8px;">Sync interval (minutes, 1–60, default 5)
                    <input type="number" name="sync_interval_minutes" class="form-control input-sm" style="display: inline-block; width: 90px;" min="1" max="60" value="<?= (int)$syncInterval ?>">
                </label>
                <p class="text-muted">The interval is the AutoDS-side dispatch interval — set the same value in the AutoDS settings so both sides agree.</p>
                <button type="submit" class="btn btn-primary btn-sm">Save incoming settings</button>
            </form>
        </div>
    </div>

    <div class="panel panel-default">
        <div class="panel-heading"><strong>OUTGOING — WHMCS → AutoDS (event push to POST /api/v1/webhooks/inbound)</strong></div>
        <div class="panel-body">
            <form method="post" action="addonmodules.php?module=autods_addon&action=webhooks">
                <input type="hidden" name="autods_save_webhooks_outgoing" value="1">
                <label><input type="checkbox" name="outbound_enabled" value="1" <?= $outboundEnabled ? "checked" : "" ?>> Enable outgoing event pushes</label>
                <div style="margin-top: 10px;">
                    <label>AutoDS inbound endpoint URL</label>
                    <input type="url" name="outbound_url" class="form-control" style="max-width: 720px;" placeholder="<?= htmlspecialchars($outboundUrl) ?>" value="<?= $outboundUrlConfigured ? htmlspecialchars($outboundUrl) : "" ?>">
                    <p class="text-muted">Leave empty to derive it from the AutoDS API base URL in module settings (<?= htmlspecialchars($outboundUrl) ?>).</p>
                </div>
                <div>
                    <label>Signing secret (override)</label>
                    <input type="password" name="outbound_secret" class="form-control" style="max-width: 720px;" placeholder="<?= $secretOverrideSet ? "override is set — leave empty to keep it" : "leave empty to use the module API secret" ?>" value="">
                    <p class="text-muted">Empty = keep the current value (<?= $secretOverrideSet ? "an override is set" : "the module API secret from module settings" ?>). Only set an override when AutoDS expects a different webhook secret.</p>
                    <?php if ($secretOverrideSet): ?><label><input type="checkbox" name="clear_secret_override" value="1"> Clear the override (go back to the module API secret)</label><?php endif; ?>
                </div>
                <label>Events to send</label>
                <div>
                    <?php foreach (AutodsModuleSettings::OUTBOUND_EVENTS as $ev): ?>
                    <label style="margin-inline-end: 16px;"><input type="checkbox" name="event_<?= $ev ?>" value="1" <?= AutodsModuleSettings::isOutboundEventEnabled($ev) ? "checked" : "" ?>>
                        <?= htmlspecialchars(AutodsModuleSettings::OUTBOUND_EVENT_LABELS[$ev]["fa"]) ?> / <?= htmlspecialchars(AutodsModuleSettings::OUTBOUND_EVENT_LABELS[$ev]["en"]) ?> (<code><?= $ev ?></code>)</label><br>
                    <?php endforeach; ?>
                </div>
                <p class="text-muted">Signing: same scheme as the WHMCS API (<code>X-AutoDS-Timestamp</code> / <code>X-AutoDS-Nonce</code> / <code>X-AutoDS-Signature</code> over <code>POST|path|timestamp|nonce|sha256(body)</code>), up to 3 attempts with backoff. Every send is logged under category “webhook”.</p>
                <button type="submit" class="btn btn-primary btn-sm">Save outgoing settings</button>
            </form>
            <form method="post" action="addonmodules.php?module=autods_addon&action=webhooks" style="margin-top: 10px;">
                <input type="hidden" name="autods_test_webhook" value="1">
                <button type="submit" class="btn btn-default btn-sm" <?= $outboundEnabled ? "" : "disabled" ?>>Test send (webhook.test)</button>
                <?php if (!$outboundEnabled): ?><span class="text-muted">Enable outgoing pushes first.</span><?php endif; ?>
            </form>
        </div>
    </div>

    <h4>Delivery log — both directions</h4>
    <div class="btn-group" style="margin-bottom: 10px;">
        <a href="addonmodules.php?module=autods_addon&action=webhooks" class="btn btn-sm <?= $dirFilter === "" ? "btn-primary" : "btn-default" ?>">Both</a>
        <a href="addonmodules.php?module=autods_addon&action=webhooks&dir=inbound" class="btn btn-sm <?= $dirFilter === "inbound" ? "btn-primary" : "btn-default" ?>">Incoming (AutoDS → WHMCS)</a>
        <a href="addonmodules.php?module=autods_addon&action=webhooks&dir=outbound" class="btn btn-sm <?= $dirFilter === "outbound" ? "btn-primary" : "btn-default" ?>">Outgoing (WHMCS → AutoDS)</a>
    </div>
    <?php if ($deliveries === []): ?>
        <p class="text-muted">No webhook deliveries yet.</p>
    <?php else: ?>
    <table class="table table-striped">
        <thead><tr><th>Time</th><th>Direction</th><th>Event</th><th>Target / source</th><th>Status</th><th>Attempts</th><th>Detail</th></tr></thead>
        <tbody>
        <?php foreach ($deliveries as $d): ?>
            <tr>
                <td><?= htmlspecialchars($d->created_at) ?></td>
                <td><?= $d->direction === "inbound" ? "Incoming (AutoDS → WHMCS)" : "Outgoing (WHMCS → AutoDS)" ?></td>
                <td><code><?= htmlspecialchars($d->event) ?></code></td>
                <td style="word-break: break-all;"><?= htmlspecialchars($d->target) ?></td>
                <td><span class="label label-<?= $d->status === "success" ? "success" : "danger" ?>"><?= htmlspecialchars($d->status) ?></span></td>
                <td><?= (int)$d->attempts ?></td>
                <td><?= htmlspecialchars($d->detail ?? "") ?></td>
            </tr>
        <?php endforeach; ?>
        </tbody>
    </table>
    <?php endif; ?>
</div>
