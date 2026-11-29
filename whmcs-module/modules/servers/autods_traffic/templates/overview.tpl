{*
 * Client Area traffic overview (SmartY template, WHMCS theme-compatible).
 * Customer-visible fields only — bandwidth limits, template names, iLO,
 * device/interface names and command history are never sent to this template.
 *}
<div class="autods-traffic-overview">
    <table class="table table-striped">
        <tr><th>شناسه سرویس</th><td>{$publicId}</td></tr>
        <tr><th>وضعیت</th><td>{$restrictionLabel}</td></tr>
        <tr><th>سهمیه ماهانه (GB)</th><td>{$quotaGb}</td></tr>
        <tr><th>مصرف‌شده (GB)</th><td>{$usedGb}</td></tr>
        <tr><th>باقیمانده (GB)</th><td>{$remainingGb}</td></tr>
        <tr><th>درصد مصرف</th><td>{$usedPercent}%</td></tr>
        <tr><th>شروع دوره</th><td>{$periodStart}</td></tr>
        <tr><th>پایان دوره</th><td>{$periodEnd}</td></tr>
        <tr><th>آخرین به‌روزرسانی</th><td>{$lastUpdated}{if $stale} (might be delayed){/if}</td></tr>
    </table>

    <h4>مصرف روزانه (۳۰ روز)</h4>
    <table class="table table-condensed">
        <thead><tr><th>تاریخ</th><th>مصرف (GB)</th></tr></thead>
        <tbody>
        {foreach from=$daily item=row}
            <tr><td>{$row.date}</td><td>{$row.usedGb}</td></tr>
        {/foreach}
        </tbody>
    </table>

    {if $alerts|@count > 0}
        <div class="alert alert-warning">
            <strong>هشدارها:</strong>
            <ul>
            {foreach from=$alerts item=al}
                <li>{$al.message}</li>
            {/foreach}
            </ul>
        </div>
    {/if}
</div>
