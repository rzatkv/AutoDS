# گزارش Audit فاز ۲ — AutoDS (WHMCS Integration)

تاریخ: ۲۰۲۶-۱۱-۲۳ | اجرا شده روی: autods_dev / autods_test و Docker (هیچ سیستم Production لمس نشد)

## ۱) وضعیت فایل‌ها

| فایل | وضعیت |
|---|---|
| whmcs-module/.../autods_traffic.php | Complete (php -l: بدون خطا) |
| whmcs-module/.../hooks.php | Complete (php -l: بدون خطا — ۸ hook شامل DailyCronJob) |
| whmcs-module/.../lib/AutodsClient.php | Complete (HMAC، curl timeout، Idempotency-Key header) |
| whmcs-module/.../lib/Outbox.php | Complete (tblautods_outbox، backoff نمایی 1..30 min → dead) |
| whmcs-module/.../lib/Mapper.php | Complete (billingCycle/status/customerType/customField/payloadFor) |
| whmcs-module/.../lib/Redact.php | Complete (پاک‌سازی secret/PII از لاگ‌ها) |
| backend/core/services_whmcs.py | Complete (re-export از whmcs-module/api_security) |
| backend/core/whmcs_verify.py | **Complete ولی در مسیر واقعی `whmcs-module/api_security/whmcs_verify.py`** (مسیر backend/core وجود ندارد؛ refs عمدی است) |
| backend/core/urls.py | Complete (فقط health؛ WHMCS در whmcs_urls.py جدا است) |
| backend/core/auth_urls.py | Complete (۱۵ مسیر auth/2FA/admins) |
| backend/core/tests/test_phase2_whmcs.py | Complete (۲۱ تست) |
| docs/openapi-auth.yaml | Complete (validate: OK — 15 paths) |
| docs/DECISIONS.md | Complete (D-51 تا D-68) |
| docs/05-whmcs-integration.md | Complete |

## ۲) Endpoint ها (هر ۱۰ مسیر پیاده و وصل شده‌اند در core.whmcs_urls)
create / suspend / unsuspend / terminate / change-package / renew / sync /
reset-quota / dry-run / services/{id}/usage / services/{id}/usage/daily → ۱۱ مسیر

## ۳) OpenAPI
- docs/openapi.yaml  → ۴۹ مسیر (بعد از اصلاح این session؛ ۴۸ قبلی + dry-run اضافه شد)
- docs/openapi-auth.yaml → ۱۵ مسیر
- openapi-spec-validator: هر دو فایل PASS بدون خطا
- **اصلاح انجام‌شده:** `/whmcs/dry-run` قبلاً در openapi.yaml مستند نبود؛ اضافه شد.
  تعداد نهایی schemas: ۲۶ (openapi.yaml) + ۱۱ (auth) = ۳۷

## ۴) Outbox
- جدول AutoDS-side `outbox_events` → موجود (دستور SELECT COUNT روی information_schema = 1)
- **FK بین outbox_events و nfsen_sources وجود ندارد** — اتصال فقط از طریق
  `aggregate_type`/`aggregate_id` و `payload` JSON است. (همان اصلاحیه D-63 — ادعای قدیمی که FK ادعا می‌کرد غلط است و در DECISIONS.md تصحیح شده)
- Idempotency: روی WHMCS-side با `idempotency_key` UNIQUE + keyFor دترمینیستیک (action+serviceId+payload relevant) → بله، به‌صورت تست‌شده (test_duplicate_idempotency_key_rejected)
- روی AutoDS-side با Idempotency-Key در cache به مدت ۲۴ ساعت (IDEMPOTENCY_TTL=86400) → بله
- قطع AutoDS → رویداد در outbox صف می‌شود ( تست: test_autods_down_enqueues_error_and_outbox)
- Retry/backoff: 1,2,4,8,16,30 دقیقه سپس `dead` (D-67) → پیاده‌سازی شده در flushDue
- Circuit breaker: **کد راه‌انداز circuit breaker واقعی وجود ندارد**؛ فقط curl
  connect-timeout کوتاه + outbox جذب قطعی می‌کند. در DECISIONS.md به‌صورت صریح
  در D-68 ثبت شده (implemented via curl timeout, no code-level breaker yet).
  یعنی ادعای "circuit breaker کامل" **صادق نیست** و باید صداقت داشته باشیم: Partial.

## ۵) تعداد جداول
- DDL مرجع (0001_initial_schema.sql): **۴۶**
- Django Models (core، جداول یکتا): **۴۶**
- autods_dev (بدون django framework): **۴۶**
- autods_dev (با framework): ۵۵ (۹ جدول django)
- تفاوت: هیچ (تفاوت فقط ۹ جدول framework که طبیعی است)

## ۶) نتیجه تست‌ها (اجرای واقعی در این audit)
- python manage.py check → OK
- makemigrations --check → No changes detected
- python manage.py test (core) → **Ran 70 tests, OK, FAILURES: 0**

## ۷) وضعیت فاز ۲
**Complete (با یک مورد صادقانه):**
- همه ۷۰ تست سبز، OpenAPI معتبر، جداول هم‌خوان، Outbox کار می‌کند.
- تنها نکته: Circuit breaker در سطح کد (state-based) وجود ندارد؛ فقط timeout
  کوتاه + outbox. این در D-68 مستند و برای فاز بعد ثبت شده است.

لطفاً برای ورود به فاز ۳ تأیید بدهید. (فاز ۴ و هیچ فاز دیگری شروع نشده.)
