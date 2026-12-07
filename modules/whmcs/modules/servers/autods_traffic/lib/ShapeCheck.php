<?php
/**
 * AutodsShape: the Shape box (service-policy) check + apply (brief §9.3).
 *
 * Flow: the admin enters a Shape value (bandwidth, Mbps) in the Shape box
 * and sets its type to input or output. When the service is set up (admin
 * saves the service record / presses "Check & apply Shape"):
 *   1. CHECK whether that limit is configured on the Cisco router/switch —
 *      POST /whmcs/services/<id>/shape-check {bandwidth_mbps, type}
 *      (implemented by the Django backend worker in this round).
 *   2. If it is NOT configured there, APPLY the limit for the service —
 *      POST /whmcs/services/<id>/shape-apply {bandwidth_mbps, type}.
 *   3. Every outcome is logged (category "shape").
 *
 * MOCKABLE DEVICE CHECK: the shape-check endpoint is being implemented in
 * parallel by the backend worker, so in a test environment without the
 * endpoint the API call throws and the flow falls back to
 * mockDeviceCheck() — a CLEARLY-MARKED mock that reports the limit as NOT
 * configured, so the apply path is exercised and logged as mock. A test
 * can inject its own checker via setDeviceCheckCallback() (same shape:
 * fn(int $serviceId, float $mbps, string $type): array{configured:bool}).
 * The mock never touches a real device and its log rows say so.
 *
 * PRODUCTION 501 (backend push #2): when no real device check is
 * configured the backend answers shape-check/shape-apply with HTTP
 * 501 "shape check is not available". That is a deliberate answer,
 * NOT an unreachable endpoint, so it must NEVER fall back to the
 * mock — a mock "applied" would falsely report a limit the device
 * never got. A 501 returns status "unavailable" and nothing is
 * recorded as applied.
 */
class AutodsShape
{
    /** @var callable|null test override: fn(int, float, string): array{configured:bool} */
    private static $deviceCheckCallback = null;

    public static function setDeviceCheckCallback(?callable $callback): void
    {
        self::$deviceCheckCallback = $callback;
    }

    /**
     * MOCK device check — test-environment stand-in ONLY. Reports the
     * limit as not configured so the apply path runs; the real check is
     * POST /whmcs/services/<id>/shape-check on the Django backend.
     */
    public static function mockDeviceCheck(int $whmcsServiceId, float $mbps, string $type): array
    {
        return ["configured" => false, "mock" => true];
    }

    /**
     * Check the limit on the device, apply it when missing.
     *
     * @return array{status:string, configured:bool, applied:bool, mock:bool, message:string}
     *   status: already_configured | applied | applied_mock | invalid | failed | unavailable
     *   ("unavailable": backend answered HTTP 501 — no real device
     *   check is configured; nothing was applied.)
     */
    public static function checkAndApply(?AutodsClient $client, int $whmcsServiceId, ?int $whmcsClientId, float $mbps, string $type): array
    {
        $type = strtolower(trim($type));
        if ($mbps <= 0 || !in_array($type, ["input", "output"], true)) {
            AutodsModuleLog::log("errors",
                "Shape rejected: bandwidth must be > 0 and type must be input|output",
                $whmcsServiceId, $whmcsClientId,
                ["bandwidth_mbps" => $mbps, "type" => $type]);
            return [
                "status" => "invalid", "configured" => false, "applied" => false,
                "mock" => false,
                "message" => "Shape value must be a positive number and type must be input or output.",
            ];
        }

        // 1. CHECK — via the Django API when reachable, else the mockable
        //    device-check function (test env / endpoint not yet deployed).
        $check = null;
        $usedMock = false;
        if (self::$deviceCheckCallback !== null) {
            $check = (array)call_user_func(self::$deviceCheckCallback, $whmcsServiceId, $mbps, $type);
            $usedMock = true;
        } elseif ($client !== null) {
            try {
                $check = $client->call("POST", "/whmcs/services/{$whmcsServiceId}/shape-check", [
                    "bandwidth_mbps" => $mbps,
                    "type" => $type,
                ]);
            } catch (\Throwable $e) {
                if ($e instanceof AutodsApiException && $e->getStatusCode() === 501) {
                    // Production gate (backend push #2): the server
                    // answers 501 "shape check is not available" when
                    // no real device check is configured. That is a
                    // deliberate answer, NOT an unreachable endpoint —
                    // falling back to the mock here would falsely
                    // report the limit as applied. Surface it and
                    // stop: nothing was applied on the device.
                    AutodsModuleLog::log("errors",
                        "Shape check not available on the AutoDS server (HTTP 501) — limit NOT applied",
                        $whmcsServiceId, $whmcsClientId,
                        ["bandwidth_mbps" => $mbps, "type" => $type, "error" => Redact::text($e->getMessage())]);
                    return [
                        "status" => "unavailable", "configured" => false, "applied" => false,
                        "mock" => false,
                        "message" => "Shape check is not available on the AutoDS server: no real device check is configured. The limit was NOT applied on the device.",
                    ];
                }
                AutodsModuleLog::log("errors",
                    "Shape-check endpoint unreachable — mock device check used",
                    $whmcsServiceId, $whmcsClientId,
                    ["error" => Redact::text($e->getMessage())]);
                $check = self::mockDeviceCheck($whmcsServiceId, $mbps, $type);
                $usedMock = true;
            }
        } else {
            $check = self::mockDeviceCheck($whmcsServiceId, $mbps, $type);
            $usedMock = true;
        }

        if (!empty($check["configured"])) {
            AutodsModuleLog::log("shape",
                "Shape already configured on device ({$mbps} Mbps, {$type}) — nothing to apply",
                $whmcsServiceId, $whmcsClientId,
                ["bandwidth_mbps" => $mbps, "type" => $type, "mock" => $usedMock]);
            return [
                "status" => "already_configured", "configured" => true, "applied" => false,
                "mock" => $usedMock,
                "message" => "This Shape limit is already configured on the device.",
            ];
        }

        // 2. APPLY — real endpoint when available; the mock path only
        //    records the intent (no real device is touched by the mock).
        $applied = false;
        if (!$usedMock && $client !== null) {
            try {
                $client->call("POST", "/whmcs/services/{$whmcsServiceId}/shape-apply", [
                    "bandwidth_mbps" => $mbps,
                    "type" => $type,
                ]);
                $applied = true;
            } catch (\Throwable $e) {
                if ($e instanceof AutodsApiException && $e->getStatusCode() === 501) {
                    // Same production gate as the check above: the
                    // server has no real device check, so the limit
                    // was NOT applied — report it, do not record a
                    // fake success.
                    AutodsModuleLog::log("errors",
                        "Shape apply not available on the AutoDS server (HTTP 501) — limit NOT applied",
                        $whmcsServiceId, $whmcsClientId,
                        ["bandwidth_mbps" => $mbps, "type" => $type, "error" => Redact::text($e->getMessage())]);
                    return [
                        "status" => "unavailable", "configured" => false, "applied" => false,
                        "mock" => false,
                        "message" => "Shape check is not available on the AutoDS server: no real device check is configured. The limit was NOT applied on the device.",
                    ];
                }
                AutodsModuleLog::log("errors",
                    "Shape apply failed on the device",
                    $whmcsServiceId, $whmcsClientId,
                    ["bandwidth_mbps" => $mbps, "type" => $type, "error" => Redact::text($e->getMessage())]);
                return [
                    "status" => "failed", "configured" => false, "applied" => false,
                    "mock" => false,
                    "message" => "Applying the Shape limit failed: " . Redact::text($e->getMessage()),
                ];
            }
        }

        if ($usedMock) {
            AutodsModuleLog::log("shape",
                "MOCK: Shape limit would be applied on device ({$mbps} Mbps, {$type}) — shape-check endpoint not reachable, no real device touched",
                $whmcsServiceId, $whmcsClientId,
                ["bandwidth_mbps" => $mbps, "type" => $type, "mock" => true]);
            return [
                "status" => "applied_mock", "configured" => false, "applied" => true,
                "mock" => true,
                "message" => "Shape-check endpoint not reachable in this environment — mock check ran and the apply was recorded as mock (no real device touched).",
            ];
        }

        AutodsModuleLog::log("shape",
            "Shape applied on device ({$mbps} Mbps, {$type})",
            $whmcsServiceId, $whmcsClientId,
            ["bandwidth_mbps" => $mbps, "type" => $type]);
        return [
            "status" => "applied", "configured" => false, "applied" => true,
            "mock" => false,
            "message" => "Shape limit applied on the device.",
        ];
    }
}
