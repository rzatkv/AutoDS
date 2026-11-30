<?php
/**
 * AutoDS Admin Area addon module: configuration, queue viewer, help, about.
 * Uses the standard WHMCS addon-module contract (WHMCS 8.x).
 */

if (!defined("WHMCS")) {
    die("This file cannot be accessed directly");
}

use WHMCS\Database\Capsule;

function autods_addon_config()
{
    return [
        "name" => "AutoDS Traffic Addon",
        "description" => "AutoDS operational panel: queue viewer, help and about",
        "version" => "1.0.0",
        "author" => "Data Pardaz Farhang Ilia",
        "language" => "english",
        "fields" => [
            // Panel base URL for the admin iframe page (action=panel) and the
            // admin SSO redirect. MUST match the panel domain configured in
            // the AutoDS panel itself (Settings → Site, SiteSettings) — the
            // iframe src and SSO links are built from this value, while the
            // password-reset links AutoDS sends are built from the
            // SiteSettings value; if the two differ, SSO/iframe links break.
            // Leave empty to derive it from the first active AutoDS server
            // record (scheme + hostname + port).
            "panel_url" => [
                "FriendlyName" => "Panel URL",
                "Type" => "text",
                "Size" => "60",
                "Default" => "",
                "Description" => "AutoDS panel base URL, e.g. https://panel.example.com — must match Settings → Site in the AutoDS panel. Leave empty to derive it from the AutoDS server record.",
            ],
        ],
    ];
}

function autods_addon_activate()
{
    // NOTE: the import source used "/../servers/..." here, which resolves
    // to modules/addons/servers/ and does not exist — activation would
    // fatal. The server module lives at modules/servers/, i.e. two levels
    // up from modules/addons/autods_addon/.
    require_once __DIR__ . "/../../servers/autods_traffic/lib/Outbox.php";
    AutodsOutbox::ensureTable();
    return ["status" => "success", "description" => "AutoDS addon activated"];
}

function autods_addon_deactivate()
{
    // the outbox table is kept: queued events must survive deactivation
    return ["status" => "success", "description" => "AutoDS addon deactivated; outbox preserved"];
}

function autods_addon_output($vars)
{
    $action = $_GET["action"] ?? "queue";
    echo '<div class="autods-addon">';
    echo "<h2>AutoDS Traffic</h2>";

    if ($action === "panel") {
        include __DIR__ . "/templates/panel.php";
    } elseif ($action === "help") {
        include __DIR__ . "/templates/help.php";
    } elseif ($action === "about") {
        include __DIR__ . "/templates/about.php";
    } else {
        include __DIR__ . "/templates/queue.php";
    }

    echo "</div>";
}
