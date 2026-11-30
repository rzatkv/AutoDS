{*
 * Client Area traffic purchase (Smarty template, WHMCS theme-compatible).
 *
 * Wallet ONLY, with an explicit confirmation step (brief §9.7):
 *   1. the customer picks a package (list below, prices in the
 *      admin-chosen currency, VAT line shown when the 10% toggle is on);
 *   2. the summary is shown with the breakdown + wallet balance and a
 *      "confirm" button — nothing is charged yet;
 *   3. only the confirm POST charges the wallet.
 * If the wallet is short, the message tells the customer the EXACT amount
 * to top up (brief §9.9). No bandwidth-limit value is ever rendered here.
 *}
<div class="autods-purchase">
    <h4>خرید بسته ترافیک — فقط با کیف پول</h4>
    <p>موجودی کیف پول شما: <strong>{$walletBalanceFormatted}</strong></p>
    <p><a href="{$clientAreaUrlBase}" class="btn btn-default btn-sm">بازگشت به نمای کلی</a></p>

    {if $purchaseResult}
        {if $purchaseResult.status == "success"}
            <div class="alert alert-success">{$purchaseResult.message}<br>
            بسته: {$purchaseResult.package->name} ({$purchaseResult.package->traffic_gb} GB)<br>
            مبلغ کسرشده: {$purchaseResult.charged} {$currencyLabel}<br>
            موجودی جدید: {$purchaseResult.new_balance} {$currencyLabel}</div>
        {elseif $purchaseResult.status == "insufficient"}
            <div class="alert alert-warning">{$purchaseResult.message}</div>
        {else}
            <div class="alert alert-danger">{$purchaseResult.message}</div>
        {/if}
    {/if}

    {if $purchaseSummary}
        <div class="autods-confirm-box">
            <h5>تأیید خرید</h5>
            <table class="table table-striped">
                <tr><th>بسته</th><td>{$purchaseSummary.package->name} ({$purchaseSummary.package->traffic_gb} GB)</td></tr>
                <tr><th>مبلغ پایه</th><td>{$purchaseSummary.breakdown.base} {$currencyLabel}</td></tr>
                {if $purchaseSummary.breakdown.vat_rate > 0}
                <tr><th>مالیات بر ارزش افزوده (۱۰٪)</th><td>{$purchaseSummary.breakdown.vat} {$currencyLabel}</td></tr>
                {/if}
                <tr><th>مبلغ نهایی</th><td><strong>{$purchaseSummary.breakdown.total} {$currencyLabel}</strong></td></tr>
                <tr><th>موجودی کیف پول</th><td>{$purchaseSummary.balance} {$currencyLabel}</td></tr>
            </table>
            {if $purchaseSummary.balance < $purchaseSummary.breakdown.total}
                <div class="alert alert-warning">موجودی کیف پول شما کافی نیست. برای خرید این بسته باید {$shortfall} {$currencyLabel} شارژ کنید. لطفاً کیف پول خود را شارژ کنید و دوباره برای خرید برگردید.</div>
            {else}
                <form method="post" action="{$clientAreaUrlBase}autods_view=purchase">
                    <input type="hidden" name="autods_package" value="{$purchaseSummary.package->id}">
                    <input type="hidden" name="autods_confirm" value="1">
                    <button type="submit" class="btn btn-success">تأیید می‌کنم — مبلغ از کیف پول کسر شود</button>
                    <a href="{$clientAreaUrlBase}autods_view=purchase" class="btn btn-default">انصراف</a>
                </form>
            {/if}
        </div>
    {else}
        <h5>بسته‌های ترافیک</h5>
        {if $packages|@count > 0}
        <table class="table table-striped">
            <thead><tr><th>بسته</th><th>ترافیک (GB)</th><th>مبلغ پایه</th>{if $vatEnabled}<th>مالیات (۱۰٪)</th>{/if}<th>مبلغ نهایی</th><th></th></tr></thead>
            <tbody>
            {foreach from=$packages item=pkg}
                <tr>
                    <td>{$pkg->name}</td>
                    <td>{$pkg->traffic_gb}</td>
                    <td>{$pkg->price} {$currencyLabel}</td>
                    {if $vatEnabled}<td>{$pkg->vatAmount} {$currencyLabel}</td>{/if}
                    <td><strong>{$pkg->totalAmount} {$currencyLabel}</strong></td>
                    <td><a href="{$clientAreaUrlBase}autods_view=purchase&package={$pkg->id}" class="btn btn-primary btn-sm">انتخاب</a></td>
                </tr>
            {/foreach}
            </tbody>
        </table>
        {if $vatEnabled}<p class="text-muted">مبالغ بالا شامل ۱۰٪ مالیات بر ارزش افزوده است.</p>{/if}
        {else}
        <p class="text-muted">در حال حاضر بسته‌ای تعریف نشده است. لطفاً بعداً دوباره بررسی کنید.</p>
        {/if}
    {/if}
</div>

{literal}
<style>
.autods-confirm-box { border: 1px solid rgba(139, 92, 246, 0.35); border-radius: 14px; padding: 16px; background: rgba(255,255,255,0.65); box-shadow: 0 8px 32px rgba(139, 92, 246, 0.12); }
</style>
{/literal}
