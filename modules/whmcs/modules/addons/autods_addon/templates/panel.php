<?php
/**
 * Admin Area AutoDS panel (iframe + SSO).
 *
 * Same idea as the client-area panel.tpl, but for staff: the AutoDS panel
 * is embedded in an iframe with a signed admin token (cid = 0 — no client
 * bound), so the admin never logs in separately. The beautiful UI inside
 * the iframe IS the AutoDS glass UI; this page only frames it to match.
 *
 * Panel URL: the addon's "Panel URL" setting wins (it MUST match the panel
 * domain configured in the AutoDS panel itself, Settings → Site — see
 * README.md); otherwise it is derived from the first active AutoDS server
 * record (scheme + hostname + port). The API secret comes from that same
 * server record (decrypted server-side only, never printed).
 *
 * Usage: addonmodules.php?module=autods_addon&action=panel&serviceid=N
 * Without a service id, a small picker form is shown instead.
 */
require_once __DIR__ . "/../../../servers/autods_traffic/lib/SsoToken.php";

use WHMCS\Database\Capsule;

$serviceId = (int)($_GET["serviceid"] ?? 0);
$ssoUrl = null;
$error = null;

if ($serviceId > 0) {
    try {
        $server = Capsule::table("tblservers")->where("type", "autods_traffic")->where("active", 1)->first();
        if (!$server) {
            $error = "No active AutoDS server is configured (Setup → Products/Services → Servers).";
        } else {
            $secret = decrypt($server->password);
            $panelUrl = trim((string)($vars["panel_url"] ?? ""));
            if ($panelUrl === "") {
                $scheme = $server->secure ? "https" : "http";
                $port = (int)($server->port ?: ($scheme === "https" ? 443 : 80));
                $defaultPort = $scheme === "https" ? 443 : 80;
                $panelUrl = $scheme . "://" . $server->hostname . ($port !== $defaultPort ? ":" . $port : "");
            }
            if ($secret === "" || $panelUrl === "") {
                $error = "Panel URL or API secret is missing — check the AutoDS server record and the addon Panel URL setting.";
            } else {
                // Admin SSO: cid = 0 (no client bound).
                $ssoUrl = AutodsSso::panelUrl(rtrim($panelUrl, "/"), AutodsSso::mint(0, $serviceId, $secret));
            }
        }
    } catch (\Throwable $e) {
        $error = "Could not build the panel link. Check the AutoDS server record.";
    }
}
?>
<a href="addonmodules.php?module=autods_addon" class="btn btn-default btn-sm">Queue</a>
<a href="addonmodules.php?module=autods_addon&action=help" class="btn btn-default btn-sm">Help</a>
<a href="addonmodules.php?module=autods_addon&action=about" class="btn btn-default btn-sm">About</a>

<?php if ($serviceId <= 0): ?>
    <form method="get" action="addonmodules.php" class="form-inline mt-3">
        <input type="hidden" name="module" value="autods_addon">
        <input type="hidden" name="action" value="panel">
        <div class="form-group">
            <label for="autods-serviceid">Service ID</label>
            <input type="number" min="1" class="form-control" id="autods-serviceid" name="serviceid" placeholder="e.g. 42" required>
        </div>
        <button type="submit" class="btn btn-primary">Open panel</button>
    </form>
    <p class="text-muted mt-3">Enter a WHMCS service ID to open that service in the AutoDS panel (signed in as admin, no separate login).</p>
<?php elseif ($error !== null): ?>
    <div class="alert alert-danger mt-3"><?= htmlspecialchars($error) ?></div>
<?php else: ?>
    <div class="autods-admin-panel">
        <div class="autods-admin-panel-bar">
            <span class="autods-admin-panel-title">AutoDS &mdash; پنل مدیریت &mdash; سرویس #<?= $serviceId ?></span>
            <a class="btn btn-default btn-sm autods-admin-panel-open" href="<?= htmlspecialchars($ssoUrl) ?>" target="_blank" rel="noopener">باز کردن در تب جدید</a>
        </div>
        <iframe src="<?= htmlspecialchars($ssoUrl) ?>" class="autods-admin-panel-frame" title="AutoDS admin panel" allow="fullscreen"></iframe>
    </div>
    <style>
    .autods-admin-panel {
        margin-top: 15px;
        border-radius: 18px;
        overflow: hidden;
        background: rgba(255, 255, 255, 0.6);
        border: 1px solid rgba(168, 85, 247, 0.25);
        box-shadow: 0 8px 32px rgba(139, 92, 246, 0.15);
    }
    .autods-admin-panel-bar {
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 12px 16px;
        background: linear-gradient(135deg, #d946ef 0%, #8b5cf6 100%);
        color: #fff;
    }
    .autods-admin-panel-title { font-weight: 700; font-size: 15px; }
    .autods-admin-panel-open {
        margin-inline-start: auto;
        background: rgba(255, 255, 255, 0.92);
        border: none;
        color: #7c3aed;
        font-weight: 600;
    }
    .autods-admin-panel-frame {
        display: block;
        width: 100%;
        height: 78vh;
        min-height: 560px;
        border: 0;
        background: #fff;
    }
    </style>
<?php endif; ?>
