# RELEASE NOTES — AutoDS v1.0.0

تاریخ انتشار: 2026-11-25 (آمادهای استقرار، بدون اعمال)

## خلاصه

نسخه ۱٫۰٫۰ شامل تمام قابلیتهای فازهای ۰ تا ۹ است: بکاند Django/DRF، ماژول WHMCS،
رابط کاربری دوزبانه، پایش مصرف و هشدار، اعلانها، امنیت و بکاپ/بازیابی.

## وضعیت تستها

| بخشی | نتیجه |
|---|---|
| Backend Django | 229 تست،همه موفق |
| Frontend Vitest | 41 تست،همه موفق |
| Schema Diff | 8 تست، موفق |
| OpenAPI | 90 مسیر + 15 مسیر، معتبر |
| `manage.py check` | Exit 0 (2 هشدار مدل پیشین) |
| `makemigrations --check` | No changes detected |
| بکاپ Mock | 12 تست، موفق |

## تغییرات قابل توجه

- Circuit Breaker برای فراخوانی WHMCS.
- محدودساز ۶۰/min بر اساس IP و کاربر با پاسخ 429 و لاگ امن.
- تمام ارسالها (ایمیل/SMS/Telegram/Webhook/NfSen/دستور شبکه) در حالت Mock باقی ماندند.
- بکاپها با AES-256 و SHA-256 هستند؛ اسکریپتهای Production تهیه وفقط از نظر سینتکس بررسی شدند.

## موارد قبل از استقرار (Owner-gated)

- تصمیمات AP-1…AP-7 و سؤالات باز Q-01…Q-13 در `docs/13-open-questions.md`.
- تست الزامی `TASK-RENEW-LIVE` روی WHMCS آزمایشی جداگانه (هرگز روی `crm.mirrorservice.ir`).
- نصب nginx `limit_req`، TLS/HSTS و Cron روی میزبان هدف تنها پس از تأیید صریح.
- تمرین بازیابی و ثبت RTO/RPO توسط مالک پروژه.

## سیستمهای زنده لمسشده

هیچکدام: WHMCS واقعی و دیتابیس آن، روتر/سوئیچ/iLO، NfSen واقعی، DNS، Nginx، SSL و Firewall Production.

## Tag

`v1.0.0` — به دلیل نبود مخزن Git در محل پروژه، Tag بهصورت فایل `
release/RELEASE_TAG` ثبت شد و یک تگ Git ساخته نشد.
