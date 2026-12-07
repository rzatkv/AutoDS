<?php
/**
 * API connection settings — the three keys the module needs to call the
 * AutoDS API (stored in mod_autods_settings, never in the WHMCS server
 * record — working agreement rules 1–6).
 *
 *   autods_api_base_url — AutoDS API base URL, e.g. https://autods.example.com
 *   autods_api_secret   — shared HMAC secret (NEVER displayed back; the
 *                         password field is always empty on load — leaving
 *                         it empty keeps the stored secret)
 *   autods_api_key_id   — API key id (ak_…) sent as the X-API-Key header;
 *                         the backend looks the HMAC secret up by this id
 *
 * Until all three are set the module cannot call the API at all:
 * provisioning throws a clear missing-key message, the DailyCronJob hook
 * logs-and-skips, and autods_addon_client() returns null (the addon
 * panel SSO is unavailable too). The save is all-or-nothing: on any
 * invalid input nothing is written.
 *
 * Reached from the addon navigation ("Settings") or directly:
 * addonmodules.php?module=autods_addon&action=settings
 */
// Self-healing (1.1.2): create the settings table on first view when
// activation never created it (the 1.1.1 guard bug).
AutodsModuleSettings::ensureTable();

$apiBaseUrl = AutodsModuleSettings::getApiBaseUrl();
$apiSecretSet = AutodsModuleSettings::getApiSecret() !== "";
$apiKeyId = AutodsModuleSettings::getApiKeyId();
$allSet = $apiBaseUrl !== "" && $apiSecretSet && $apiKeyId !== "";
?>
<div class="autods-settings">
    <div class="autods-settings-header">
        <h3>API connection settings</h3>
        <p>The three keys the module uses to call the AutoDS API — set them once here and every part of the module (provisioning, cron, addon panel, webhooks) uses them.</p>
    </div>

    <?php if (!$allSet): ?>
    <div class="alert alert-warning"><strong>API connection not configured yet.</strong>
        Until all three values below are set, the module cannot call the AutoDS API:
        provisioning fails with a clear "missing key" message, the DailyCronJob hook logs-and-skips,
        and the addon client / panel SSO are unavailable. Fill in the three fields and save.</div>
    <?php endif; ?>

    <div class="panel panel-default">
        <div class="panel-heading"><strong>Current status</strong></div>
        <div class="panel-body">
            <table class="table" style="margin-bottom: 0; max-width: 720px;">
                <tbody>
                    <tr>
                        <td style="width: 180px;">API base URL</td>
                        <td><span class="label label-<?= $apiBaseUrl !== "" ? "success" : "default" ?>"><?= $apiBaseUrl !== "" ? "set" : "not set" ?></span></td>
                        <td><?= $apiBaseUrl !== "" ? htmlspecialchars($apiBaseUrl) : "<span class=\"text-muted\">—</span>" ?></td>
                    </tr>
                    <tr>
                        <td>API secret</td>
                        <td><span class="label label-<?= $apiSecretSet ? "success" : "default" ?>"><?= $apiSecretSet ? "set" : "not set" ?></span></td>
                        <td><?= $apiSecretSet ? "<span class=\"text-muted\">•••••••• — value never displayed</span>" : "<span class=\"text-muted\">—</span>" ?></td>
                    </tr>
                    <tr>
                        <td>API key id</td>
                        <td><span class="label label-<?= $apiKeyId !== "" ? "success" : "default" ?>"><?= $apiKeyId !== "" ? "set" : "not set" ?></span></td>
                        <td><?= $apiKeyId !== "" ? htmlspecialchars($apiKeyId) : "<span class=\"text-muted\">—</span>" ?></td>
                    </tr>
                </tbody>
            </table>
        </div>
    </div>

    <div class="panel panel-default">
        <div class="panel-heading"><strong>Connection values</strong></div>
        <div class="panel-body">
            <form method="post" action="addonmodules.php?module=autods_addon&action=settings">
                <input type="hidden" name="autods_save_api_connection" value="1">
                <div style="margin-bottom: 12px;">
                    <label>API base URL</label>
                    <input type="url" name="api_base_url" class="form-control" style="max-width: 720px;" placeholder="https://autods.example.com" value="<?= htmlspecialchars($apiBaseUrl) ?>" required>
                    <p class="text-muted">The AutoDS API base URL (http or https, with a host). The <code>/api/v1</code> prefix is added by the module. The outgoing webhook endpoint is derived from this value when no explicit URL is set on the Webhooks page.</p>
                </div>
                <div style="margin-bottom: 12px;">
                    <label>API secret</label>
                    <input type="password" name="api_secret" class="form-control" style="max-width: 720px;" placeholder="<?= $apiSecretSet ? "secret is set — leave empty to keep it" : "enter the shared HMAC secret" ?>" value="" autocomplete="new-password">
                    <p class="text-muted">The shared HMAC secret for the AutoDS API. It is never displayed back — leave the field empty to keep the stored secret, enter a new value to replace it.<?= $apiSecretSet ? "" : " No secret is stored yet, so this field is required." ?></p>
                </div>
                <div style="margin-bottom: 12px;">
                    <label>API key id</label>
                    <input type="text" name="api_key_id" class="form-control" style="max-width: 720px;" placeholder="ak_…" value="<?= htmlspecialchars($apiKeyId) ?>" required>
                    <p class="text-muted">The API key id issued in the AutoDS panel (starts with <code>ak_</code>). It is sent as the <code>X-API-Key</code> header on every API call; the backend looks the HMAC secret up by this id.</p>
                </div>
                <button type="submit" class="btn btn-primary btn-sm">Save API connection settings</button>
            </form>
        </div>
    </div>

    <p class="text-muted">Where these values are used: the provisioning module (<code>autods_traffic</code>), the DailyCronJob hook (outbox flush), the addon client, the admin panel SSO, and the webhook sender/receiver. They are read from <code>mod_autods_settings</code> only — never from the WHMCS server record.</p>
</div>

<style>
.autods-settings-header { background: linear-gradient(135deg, #d946ef 0%, #8b5cf6 100%); color: #fff; border-radius: 18px; padding: 18px 22px; margin-bottom: 16px; box-shadow: 0 8px 32px rgba(139, 92, 246, 0.25); }
.autods-settings-header h3 { margin: 0 0 4px; color: #fff; font-weight: 700; }
.autods-settings-header p { margin: 0; opacity: 0.9; }
</style>
