<div class="autods-help">
    <h3>راهنمای ادمین — AutoDS Traffic</h3>
    <ul>
        <li><strong>CreateAccount</strong> سرویس را در AutoDS ثبت می‌کند و شناسه عمومی اختصاص می‌دهد.</li>
        <li><strong>Suspend / Unsuspend</strong> وضعیت سرویس را تغییر می‌دهد و Policy مربوطه در AutoDS اجرا می‌شود.</li>
        <li><strong>Terminate</strong> شناسه سرویس را می‌بندد و سرویس را آرشیو می‌کند؛ پاک‌سازی اینترفیس فقط با Command Template تأییدشده انجام می‌شود.</li>
        <li><strong>ChangePackage</strong> سهمیه، Policy و Command Parameters را به‌روزرسانی می‌کند.</li>
        <li><strong>Renew</strong> دوره را جلو می‌برد و محدودیت‌ها را پاک می‌کند.</li>
        <li><strong>صف Outbox</strong> تمام اقداماتی که AutoDS در لحظه در دسترس نبوده را نگه می‌دارد و در Cron روزانه flush می‌کند. هر رویداد یک Idempotency-Key دارد، بنابراین هیچ اقدامی دوبار اجرا نمی‌شود.</li>
        <li><strong> wpływ امنیتی:</strong> ارتباط از طریق HTTPS، API Key + HMAC (X-AutoDS-Signature)، IP Whitelist و Rate Limit.</li>
        <li><strong>دسترسی:</strong> هیچ عملیاتی مستقیم روی روتر از WHMCS انجام نمی‌شود؛ همه اقدامات شبکه فقط از طریق AutoDS و با تأیید.</li>
    </ul>
    <a href="addonmodules.php?module=autods_addon&action=about">درباره ما</a>
</div>
