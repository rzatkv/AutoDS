<?php
/**
 * AutodsWalletPurchase: traffic purchase — wallet ONLY, with explicit
 * customer confirmation (brief §9.7, §9.9).
 *
 * Rules:
 *  - Buying traffic is possible ONLY with the customer's explicit
 *    confirmation AND ONLY via wallet (WHMCS client credit). No other
 *    payment path exists in this flow — no invoice, no gateway.
 *  - purchase() with $confirmed === false returns the order summary and
 *    does NOTHING (status "needs_confirmation"); the client template
 *    shows the summary + a confirm button, and only the second POST
 *    (confirmed=1) charges the wallet.
 *  - If the wallet balance is insufficient, nothing is charged and the
 *    caller gets the EXACT top-up amount so the customer can be told:
 *    «برای خرید این بسته باید X تومان شارژ کنید» — then they come back
 *    and buy (message built by topUpMessage()).
 *  - On success the wallet is debited via the documented localAPI
 *    AddCredit command (negative amount); WHMCS itself updates the
 *    balance and writes the credit audit row, so this file never
 *    touches tblclients / tblcredit directly (working agreement rule 3).
 *    Amounts use the admin-chosen currency and include 10%
 *    VAT when the toggle is on (breakdown shown to the customer).
 */
class AutodsWalletPurchase
{
    /**
     * WHMCS client credit balance, via the documented localAPI
     * (GetClientsDetails returns the balance in client.credit).
     * Fail closed: 0.0 when localAPI is unavailable or the call fails,
     * so a purchase can never proceed on an unknown balance.
     */
    public static function walletBalance(int $whmcsClientId): float
    {
        if (!function_exists("localAPI")) {
            return 0.0;
        }
        try {
            $result = localAPI("GetClientsDetails", ["clientid" => $whmcsClientId, "stats" => true]);
        } catch (\Throwable $ignored) {
            return 0.0;
        }
        if (!is_array($result) || ($result["result"] ?? "") !== "success") {
            return 0.0;
        }
        $credit = $result["client"]["credit"] ?? null;
        return $credit !== null && is_numeric($credit) ? (float)$credit : 0.0;
    }

    /** Exact top-up message for an insufficient wallet (fa + en). */
    public static function topUpMessage(float $shortfall): string
    {
        $amount = AutodsModuleSettings::formatAmount($shortfall);
        return "برای خرید این بسته باید {$amount} شارژ کنید. لطفاً کیف پول خود را شارژ کنید و دوباره برای خرید برگردید."
            . " / To buy this package you need to top up your wallet by {$amount} first, then come back to buy.";
    }

    /**
     * Buy a traffic package with wallet credit.
     *
     * @return array{status:string, message:string, ...}
     *   needs_confirmation | currency_not_set | package_not_found |
     *   package_inactive | insufficient (with "shortfall") |
     *   success (with "charged", "package", "record") | error
     */
    public static function purchase(?AutodsClient $client, int $whmcsServiceId, int $whmcsClientId, int $packageId, bool $confirmed): array
    {
        $currency = AutodsModuleSettings::getCurrency();
        if ($currency === null) {
            return [
                "status" => "currency_not_set",
                "message" => "ارز هنوز توسط ادمین انتخاب نشده است؛ خرید فعلاً ممکن نیست. / The currency has not been chosen by the admin yet, so purchases are unavailable.",
            ];
        }
        $package = AutodsPackages::get($packageId);
        if ($package === null) {
            return ["status" => "package_not_found", "message" => "بسته انتخاب‌شده یافت نشد. / The selected package was not found."];
        }
        if (!(bool)$package->active) {
            return ["status" => "package_inactive", "message" => "این بسته غیرفعال است. / This package is inactive."];
        }

        $breakdown = AutodsPackages::breakdown($package);
        $total = (float)$breakdown["total"];
        $balance = self::walletBalance($whmcsClientId);

        // Step 1 — show the summary, charge NOTHING.
        if (!$confirmed) {
            return [
                "status" => "needs_confirmation",
                "message" => "لطفاً خرید را تأیید کنید. / Please confirm the purchase.",
                "package" => $package,
                "breakdown" => $breakdown,
                "balance" => $balance,
                "currency" => $currency,
            ];
        }

        // Step 2 — confirmed: wallet check first (brief §9.9).
        if ($balance < $total) {
            $shortfall = round($total - $balance, 2);
            AutodsModuleLog::log("wallet",
                "Insufficient wallet for package purchase — customer must top up",
                $whmcsServiceId, $whmcsClientId,
                ["package" => $package->name, "total" => $total, "balance" => $balance, "shortfall" => $shortfall, "currency" => $currency]);
            return [
                "status" => "insufficient",
                "message" => self::topUpMessage($shortfall),
                "package" => $package,
                "breakdown" => $breakdown,
                "balance" => $balance,
                "shortfall" => $shortfall,
                "currency" => $currency,
            ];
        }

        // Debit the wallet via the documented localAPI AddCredit command.
        // A negative amount removes credit; WHMCS itself updates the
        // client balance AND writes the tblcredit audit row, so this file
        // no longer touches either table directly (rule 3). A failed
        // AddCredit charges nothing and records nothing (fail closed).
        try {
            if (!function_exists("localAPI")) {
                throw new \RuntimeException("localAPI not available");
            }
            $debit = localAPI("AddCredit", [
                "clientid" => $whmcsClientId,
                "description" => "AutoDS traffic package: " . $package->name . " (" . $package->traffic_gb . " GB)",
                "amount" => -$total,
            ]);
            if (!is_array($debit) || ($debit["result"] ?? "") !== "success") {
                throw new \RuntimeException("AddCredit failed: " . (string)($debit["message"] ?? "unknown error"));
            }
            $newBalance = round($balance - $total, 2);
        } catch (\Throwable $e) {
            AutodsModuleLog::log("errors", "Wallet debit failed for package purchase",
                $whmcsServiceId, $whmcsClientId,
                ["package" => $package->name, "error" => Redact::text($e->getMessage())]);
            return ["status" => "error", "message" => "کسر مبلغ از کیف پول ناموفق بود. لطفاً بعداً دوباره تلاش کنید. / The wallet debit failed. Please try again later."];
        }

        $record = AutodsTrafficRecords::record(
            $client, $whmcsServiceId, $whmcsClientId,
            "purchase", (float)$package->traffic_gb, (string)$package->name, $total
        );
        AutodsModuleLog::log("purchases",
            "Traffic package purchased via wallet: {$package->name} ({$package->traffic_gb} GB)",
            $whmcsServiceId, $whmcsClientId,
            ["package" => $package->name, "traffic_gb" => (float)$package->traffic_gb, "charged" => $total, "currency" => $currency, "stored" => $record["stored"]]);
        AutodsModuleLog::log("wallet",
            "Wallet debited for package purchase",
            $whmcsServiceId, $whmcsClientId,
            ["package" => $package->name, "charged" => $total, "new_balance" => $newBalance, "currency" => $currency]);

        return [
            "status" => "success",
            "message" => "خرید با موفقیت انجام شد. / The purchase completed successfully.",
            "package" => $package,
            "breakdown" => $breakdown,
            "charged" => $total,
            "new_balance" => $newBalance,
            "record" => $record,
            "currency" => $currency,
        ];
    }
}
