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
        <li><strong>سوابق سرویس (۱٫۱٫۰):</strong> با خرید هر سرویس یک شناسه ADS-SRV-YYYY-NNNNNN در جدول جداگانه mod_autods_service_records ساخته می‌شود؛ ادمین در صفحه Services اینترفیس، روتر، Shape، بازه IP و نوع اینترفیس را تکمیل می‌کند. مقدار Shape فقط برای ادمین قابل مشاهده است و هرگز به مشتری نشان داده نمی‌شود.</li>
        <li><strong>پکیج‌ها، مالیات و ارز (۱٫۱٫۰):</strong> خرید ترافیک بر اساس پکیج‌هاست (صفحه Packages)؛ امکان افزودن ۱۰٪ مالیات بر ارزش افزوده و انتخاب ارز (تومان / ریال) وجود دارد. خرید فقط با کیف پول و فقط با تأیید صریح مشتری انجام می‌شود؛ در صورت کمبود موجودی، مبلغ دقیق شارژ لازم به مشتری اعلام می‌شود.</li>
        <li><strong>لاگ‌ها (۱٫۱٫۰):</strong> همه لاگ‌های ماژول در صفحه Logs با دسته‌بندی (خریدها، مصرف، Shape، کیف پول، اقدامات، خطاها، وب‌هوک) قابل مشاهده و فیلتر هستند.</li>
        <li><strong>وب‌هوک‌ها (۱٫۱٫۰):</strong> مصرف ترافیک هر ۵ دقیقه از AutoDS به WHMCS ارسال می‌شود (webhook.php، با همان امضای HMAC) و رویدادهای WHMCS (خرید/لغو/تعلیق سرویس، به‌روزرسانی مشتری) به AutoDS ارسال می‌شوند؛ تنظیمات هر دو جهت در صفحه Webhooks است.</li>
        <li><strong>نمایش به مشتری (۱٫۱٫۰):</strong> ادمین در صفحه Packages تعیین می‌کند مشتری نمودار مصرف، لاگ مصرف و لاگ خریدها را ببیند یا نه (پیش‌فرض: نمایش داده می‌شود).</li>
    </ul>
    <a href="addonmodules.php?module=autods_addon&action=about">درباره ما</a>
</div>
