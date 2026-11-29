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
        "version" => "1.0",
        "author" => "Data Pardaz Farhang Ilia",
        "language" => "english",
        "fields" => [],
    ];
}

function autods_addon_activate()
{
    require_once __DIR__ . "/../servers/autods_traffic/lib/Outbox.php";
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

    if ($action === "help") {
        include __DIR__ . "/templates/help.php";
    } elseif ($action === "about") {
        include __DIR__ . "/templates/about.php";
    } else {
        include __DIR__ . "/templates/queue.php";
    }

    echo "</div>";
}
