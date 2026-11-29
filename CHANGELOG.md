# Changelog

تمام تاریخها به زمان UTC است. نسخهها از فازهای تأییدشده پروژه پیروی میکنند.

## [1.0.0] — 2026-11-25

### Added
- فاز ۰: تحلیل WHMCS، معماری، ERD، قرارداد API، طراحی Command Template و RBAC.
- فاز ۱: احراز هویت ادمین، TOTP 2FA، قفل ورود، RBAC، Session و Audit Log.
- فاز ۲: ماژول Provisioning/Addon WHMCS، همگامسازی مشتری/سرویس/پلن و Circuit Breaker.
- فاز ۳: مدیریت NfSen Source، Command Template، Policy، Dry Run، صف دستورات Idempotent و لاگ.
- فاز ۴: جمعآوری Mock مصرف، تجمیع روزانه/هفتگی/ماهانه، هشدارها، داشبورد و گزارش CSV/JSON.
- فاز ۵: رابط React دوزبانه فارسی/انگلیسی با RTL/LTR، Dark/Light و چهار ویجت.
- فاز ۶: کانالهای اعلان Mock، قالبهای fa/en، تنظیمات کاربر، Retry و تاریخچه.
- فاز ۷: بررسی امنیتی، Hardening Django، اصلاح `SESSION_COOKIE_SAMESITE`، محدودساز کلی DRF.
- فاز ۸: استراتژی و اسکریپتهای بکاپ/بازیابی، رمزنگاری AES-256، Checksum و تست بازیابی Docker.
- فاز ۹: مستندسازی نهایی، مرور کلی، بررسی کیفیت و آمادهسازی Release.

### Changed
- اصلاح مسیر `whmcs-module` در تنظیمات Django برای چیدمان کانتینر.
- اعمال محدودساز ۶۰ درخواست/دقیقه بر اساس IP و کاربر در تمام endpointهای DRF.
- محیط آزمایشگاهی محدودساز را پیشفرض خاموش دارد تا تستها تحت تأثیر شمارش متقابل قرار نگیرند.

### Fixed — ops/docs review fixes (2026-11-29, بدون تغییر کد backend/frontend)
- `docker-compose.yml`: سرویسهای lab بهجای `sleep infinity` با کاربر روت، واقعاً اجرا میشوند (Daphne/Celery) و بدون override روت؛ مانت خطرناک `/var/lib/mysql` و مانتهای فایلهای غایب `lab/enc.key` و `database/.secrets` حذف شدند؛ کلید رمزنگاری با متغیر `AUTODS_ENCRYPTION_KEY` داده میشود؛ هلثچک db/redis/api اضافه شد.
- `deploy/backup/backup_files.sh`: دیگر کلید خصوصی TLS را بکاپ نمیگیرد، شکست tar پنهان نمیشود و پاکسازی Retention (پیشفرض ۳۰ روز) دارد؛ `verify_backup.sh` علاوه بر checksum قابلیت رمزگشایی را هم بررسی میکند؛ اسکریپتهای restore بودن `MYSQL_PWD` را assert میکنند؛ لایههای Retention ۳۰/۹۰/۳۶۵ روز در `deploy/cron/autods-backup.cron.example` سیمکشی شدند.
- OpenAPI: هر دو فایل نسخه 1.0.0 دارند، همه عملیات `operationId` دارند و ۵ مسیر Django جاافتاده اضافه شدند (۹۰→۹۵ مسیر در قرارداد اصلی).
- مستندات ۱۴/۱۵/۱۶ گم شده بودند؛ شمارهگذاری تمیز شد (۱۷→۱۴، ۱۸→۱۵، ۱۹→۱۶، ۲۰→۱۷) و همه ارجاعها اصلاح شدند؛ تصمیمات AP-1…AP-7 و `TASK-RENEW-LIVE` در `docs/15-production-checklist.md` §9 بهعنوان تصمیم باز از مالک ثبت شدند.

### Added — popups + beauty round (2026-11-29, frontend only)
- پاپ‌آپ شیشه‌ای متحرک (LMP-style: محو/بزرگ‌شدن، backdrop blur، بستن با × و Esc و کلیک پس‌زمینه) برای جزئیات سرویس (جدول سرویس‌ها، ویجت وضعیت سرویس، تحلیل‌گر)، جزئیات هشدار (ویجت هشدارها، زنگ اعلان، کارت خلاصه هشدارها با لیست همه هشدارها)، جزئیات رکورد (دستگاه‌ها، مدیران، قالب‌ها، سیاست‌ها، اعلان‌ها، audit log، system log)، فرم ایجاد منبع NfSen، نتیجه dry-run قالب و دیالوگ تایید برای غیرفعال‌سازی (منبع/سیاست) و ذخیره تنظیمات.
- زیبایی: ورود پلکانی کارت‌ها، hover lift روی کارت‌های شیشه‌ای، empty stateهای قاب‌دار، دکمه خطر گرادیانی برای تاییدیه‌ها.
- تست‌ها: ۱۷۲→۱۹۴ (۲۲ تست پاپ‌آپ جدید)؛ بررسی headless در 390px و 1280px، فارسی/انگلیسی و تیره/روشن.

### Security
- هدر `X-Forwarded-For` پیشفرض غیرقابلاعتماد شد.
- فیلدهای شبهSecret در Serializerها رد میشوند؛ Secretها در لاگها پوشانده میشوند.
- پرچمهای `SECURE_*`، `CSRF_COOKIE_HTTPONLY` و `AUTH_PASSWORD_VALIDATORS` اضافه شدند.

### Verified
- Backend: 229/229 تست موفق.
- Frontend: 41/41 تست موفق و بیلد Vite موفق.
- Schema Diff: 8/8 موفق؛ OpenAPI 95 + 15 مسیر معتبر (هر دو نسخه 1.0.0).

### Not applied
- هیچ استقرار Production، کپی ماژول WHMCS، تغییر DNS/Nginx/SSL/Firewall یا دستور روی تجهیز شبکه.
