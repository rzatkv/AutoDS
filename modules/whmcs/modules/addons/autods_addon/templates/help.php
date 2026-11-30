<div class="autods-help">
    <h3>راهنمای ادمین — AutoDS Traffic</h3>
    <ul>
        <li><strong>CreateAccount — فقط شناسه ساخته می‌شود (ساخت اتوماتیک نیست):</strong> موقع ساخت سرویس فقط شناسه سرویس، شناسه مشتری و نام نمایشی به AutoDS فرستاده می‌شود تا شناسه عمومی اختصاص یابد. سهمیه، اینترفیس، VLAN، بازه IP، منبع NfSen و سخت‌افزار در این مرحله فرستاده نمی‌شوند؛ ادمین بقیه را بعداً در پنل AutoDS وارد می‌کند. گزینه‌های محصول در WHMCS فقط متادیتای محصول‌اند و موقع ساخت اعمال نمی‌شوند.</li>
        <li><strong>پنل داخل WHMCS (iframe + SSO):</strong> صفحه سرویس در ناحیه کاربری و صفحه Panel در این ادان، پنل AutoDS را داخل iframe با یک توکن امضاشده ۵ دقیقه‌ای باز می‌کنند؛ مشتری و ادمین ورود جداگانه ندارند. دکمه‌های «Login to AutoDS» هم به همان آدرس امضاشده هدایت می‌کنند.</li>
        <li><strong>دامنه پنل:</strong> مقدار «Panel URL» در تنظیمات ماژول/ادان باید دقیقاً با دامنه پنل در تنظیمات AutoDS (Settings → Site) یکی باشد؛ در غیر این صورت لینک‌های iframe و SSO خراب می‌شوند.</li>
        <li><strong>Suspend / Unsuspend</strong> وضعیت سرویس را تغییر می‌دهد و Policy مربوطه در AutoDS اجرا می‌شود.</li>
        <li><strong>Terminate</strong> شناسه سرویس را می‌بندد و سرویس را آرشیو می‌کند؛ پاک‌سازی اینترفیس فقط با Command Template تأییدشده انجام می‌شود.</li>
        <li><strong>ChangePackage</strong> سهمیه، Policy و Command Parameters را به‌روزرسانی می‌کند.</li>
        <li><strong>Renew</strong> دوره را جلو می‌برد و محدودیت‌ها را پاک می‌کند.</li>
        <li><strong>صف Outbox</strong> تمام اقداماتی که AutoDS در لحظه در دسترس نبوده را نگه می‌دارد و در Cron روزانه flush می‌کند. هر رویداد یک Idempotency-Key دارد، بنابراین هیچ اقدامی دوبار اجرا نمی‌شود.</li>
        <li><strong>نکته امنیتی:</strong> ارتباط از طریق HTTPS، API Key + HMAC (X-AutoDS-Signature)، IP Whitelist و Rate Limit.</li>
        <li><strong>دسترسی:</strong> هیچ عملیاتی مستقیم روی روتر از WHMCS انجام نمی‌شود؛ همه اقدامات شبکه فقط از طریق AutoDS و با تأیید.</li>
    </ul>
    <a href="addonmodules.php?module=autods_addon&action=about">درباره ما</a>
</div>
