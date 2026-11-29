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

### Security
- هدر `X-Forwarded-For` پیشفرض غیرقابلاعتماد شد.
- فیلدهای شبهSecret در Serializerها رد میشوند؛ Secretها در لاگها پوشانده میشوند.
- پرچمهای `SECURE_*`، `CSRF_COOKIE_HTTPONLY` و `AUTH_PASSWORD_VALIDATORS` اضافه شدند.

### Verified
- Backend: 229/229 تست موفق.
- Frontend: 41/41 تست موفق و بیلد Vite موفق.
- Schema Diff: 8/8 موفق؛ OpenAPI 90 + 15 مسیر معتبر.

### Not applied
- هیچ استقرار Production، کپی ماژول WHMCS، تغییر DNS/Nginx/SSL/Firewall یا دستور روی تجهیز شبکه.
