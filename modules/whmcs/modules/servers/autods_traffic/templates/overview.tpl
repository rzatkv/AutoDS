{*
 * Client Area traffic overview (Smarty template, WHMCS theme-compatible).
 *
 * Customer-visible fields only — bandwidth limits, template names, iLO,
 * device/interface names and command history are NEVER sent to this
 * template and NEVER rendered here (brief §9.8).
 *
 * Shows: service status pill (fa+en), usage graph with a 5-range switcher
 * (6h / daily / 2d / 1m / 3m), the usage log and the purchase log, the
 * wallet balance, and a link to the wallet-only traffic purchase flow.
 *}
<div class="autods-traffic-overview">
    <div class="autods-status-row">
        <span class="autods-status-pill autods-status-{$status}">{$statusLabelFa} / {$statusLabelEn}</span>
        <span class="autods-service-id">{$publicId}{if $autodsServiceId} &middot; {$autodsServiceId}{/if}</span>
    </div>

    <table class="table table-striped">
        <tr><th>شناسه سرویس</th><td>{$publicId}</td></tr>
        <tr><th>وضعیت</th><td>{$statusLabelFa} ({$statusLabelEn})</td></tr>
        <tr><th>سهمیه ماهانه (GB)</th><td>{$quotaGb}</td></tr>
        <tr><th>مصرف‌شده (GB)</th><td>{$usedGb}</td></tr>
        <tr><th>باقیمانده (GB)</th><td>{$remainingGb}</td></tr>
        <tr><th>مبنای محاسبه</th><td>{$trafficBasisLabel}</td></tr>
        <tr><th>درصد مصرف</th><td>{$usedPercent}%</td></tr>
        <tr><th>شروع دوره</th><td>{$periodStart}</td></tr>
        <tr><th>پایان دوره</th><td>{$periodEnd}</td></tr>
        <tr><th>آخرین به‌روزرسانی</th><td>{$lastUpdated}{if $stale} (might be delayed){/if}</td></tr>
        <tr><th>موجودی کیف پول</th><td>{$walletBalanceFormatted}</td></tr>
    </table>

    {if $showUsageGraph}
    <h4>نمودار مصرف ترافیک</h4>
    <div class="autods-range-switcher btn-group" role="group">
        {foreach from=$ranges key=rangeKey item=rangeLabel}
            <a href="{$clientAreaUrlBase}range={$rangeKey}" class="btn btn-sm {if $rangeKey == $activeRange}btn-primary{else}btn-default{/if}">{$rangeLabel.fa}</a>
        {/foreach}
    </div>
    <p class="text-muted">بازه فعلی: {$ranges[$activeRange].fa} ({$ranges[$activeRange].en})</p>
    {if $chartPoints|@count > 0}
    <div class="autods-chart">
        {foreach from=$chartPoints item=point}
        <div class="autods-chart-bar" title="{$point.label}: {$point.usedGb} GB">
            <div class="autods-chart-fill" style="height: {$point.heightPct}%"></div>
            <div class="autods-chart-label">{$point.label}</div>
            <div class="autods-chart-value">{$point.usedGb}</div>
        </div>
        {/foreach}
    </div>
    {else}
    <p class="text-muted">داده‌ای برای این بازه ثبت نشده است.</p>
    {/if}
    {/if}

    <h4>خرید ترافیک (فقط با کیف پول)</h4>
    <p>برای خرید بسته ترافیک، پرداخت فقط از کیف پول شما انجام می‌شود و قبل از کسر مبلغ، تأیید شما لازم است.</p>
    <a href="{$clientAreaUrlBase}autods_view=purchase" class="btn btn-success">خرید بسته ترافیک</a>

    {if $showUsageLog}
    <h4>لاگ مصرف</h4>
    {if $usageLog|@count > 0}
    <table class="table table-condensed">
        <thead><tr><th>تاریخ</th><th>مقدار (GB)</th><th>توضیح</th></tr></thead>
        <tbody>
        {foreach from=$usageLog item=row}
            <tr>
                <td>{$row.created_at}</td>
                <td>{$row.amount_gb}</td>
                <td>{$row.package_name|default:'—'}</td>
            </tr>
        {/foreach}
        </tbody>
    </table>
    {else}
    <p class="text-muted">هنوز مصرفی ثبت نشده است.</p>
    {/if}
    {/if}

    {if $showPurchaseLog}
    <h4>لاگ خریدها</h4>
    {if $purchaseLog|@count > 0}
    <table class="table table-condensed">
        <thead><tr><th>تاریخ</th><th>بسته</th><th>مقدار (GB)</th><th>مبلغ</th></tr></thead>
        <tbody>
        {foreach from=$purchaseLog item=row}
            <tr>
                <td>{$row.created_at}</td>
                <td>{$row.package_name|default:'—'}</td>
                <td>{$row.amount_gb}</td>
                <td>{if $row.amount_charged}{$row.amount_charged} {$row.currency|default:$currencyLabel}{else}—{/if}</td>
            </tr>
        {/foreach}
        </tbody>
    </table>
    {else}
    <p class="text-muted">هنوز خریدی ثبت نشده است.</p>
    {/if}
    {/if}
</div>

{literal}
<style>
.autods-status-row { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; }
.autods-status-pill { display: inline-block; padding: 4px 14px; border-radius: 999px; font-weight: 700; font-size: 13px; color: #fff; background: #6b7280; }
.autods-status-active { background: linear-gradient(135deg, #22c55e, #16a34a); }
.autods-status-activating { background: linear-gradient(135deg, #f59e0b, #d97706); }
.autods-status-limited { background: linear-gradient(135deg, #ef4444, #dc2626); }
.autods-status-not_renewed { background: linear-gradient(135deg, #f97316, #ea580c); }
.autods-status-inactive { background: linear-gradient(135deg, #6b7280, #4b5563); }
.autods-service-id { direction: ltr; color: #6b7280; font-size: 13px; }
.autods-range-switcher { margin: 8px 0; display: flex; flex-wrap: wrap; gap: 6px; }
</style>
{/literal}
{* Chart CSS is rendered ONLY when the usage-graph toggle is ON (brief §9.18):
   with the graph off, no graph markup AND no graph CSS reaches the client. *}
{if $showUsageGraph}
{literal}
<style>
.autods-chart { display: flex; align-items: flex-end; gap: 4px; height: 180px; padding: 12px 4px 0; border: 1px solid #e5e7eb; border-radius: 12px; background: rgba(255,255,255,0.6); overflow-x: auto; }
.autods-chart-bar { flex: 1 0 34px; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; height: 100%; min-width: 34px; }
.autods-chart-fill { width: 70%; min-height: 2px; border-radius: 6px 6px 0 0; background: linear-gradient(180deg, #d946ef, #8b5cf6); }
.autods-chart-label { font-size: 10px; color: #6b7280; white-space: nowrap; }
.autods-chart-value { font-size: 10px; color: #374151; }
</style>
{/literal}
{/if}
