# AutoDS

AutoDS — پلتفرم مدیریت، پایش و محاسبه ترافیک سرورهای اختصاصی با همگامسازی WHMCS.

**وضعیت:** فازهای ۰ تا ۹ تکمیل و تأیید شدند. نسخه Release: `v1.0.0`.

> تمام کارها فقط در محیط محلی و Docker آزمایشگاهی انجام شده است. هیچ تغییری روی
> WHMCS واقعی، تجهیزات شبکه، DNS، Nginx، SSL یا Firewall Production اعمال نشده است.

## استک فنی

| لایه | فناوری |
|---|---|
| Backend | Python 3.12, Django 5.2, DRF, Celery, Channels |
| دیتابیس | MariaDB 10.5.29 (InnoDB, utf8mb4) |
| Cache/Queue | Redis 7 |
| Frontend | React 18, Vite 5, TypeScript, TailwindCSS 3 |
| API Docs | OpenAPI 3 (`docs/openapi.yaml`, `docs/openapi-auth.yaml`) |
| تستها | Django TestCase (229), Vitest (41) |

## شروع سریع (آزمایشگاه Docker)

این Compose فقط برای تست محلی است، نه Production. همه پورتها فقط روی
`127.0.0.1` منتشر میشوند و سرویسها با کاربر غیرروت `autods` اجرا میشوند
(api با Daphne روی `127.0.0.1:8000`، worker/beat با Celery).

```bash
cd autods
# مقادیر واقعی را در محیط ست کنید (یا در فایل محلی .env که git-ignored است)؛
# بدون آنها مقادیر placeholder در docker-compose.yml استفاده میشوند:
export AUTODS_DB_PASSWORD='<db-password>'
export MYSQL_ROOT_PASSWORD='<root-password>'
export AUTODS_SECRET_KEY='<django-secret-key>'
export AUTODS_ENCRYPTION_KEY='<encryption-key>'
docker compose build api worker beat
docker compose up -d
docker compose exec api python manage.py migrate
docker compose exec api python manage.py check
docker compose exec api python manage.py makemigrations --check
docker compose exec api python manage.py test
cd frontend && npm test && npm run build
```

داشبورد آزمایشگاهی: `http://127.0.0.1:8080` (فقط loopback).
سلامت API: `http://127.0.0.1:8080/api/v1/health`.

## تستها (آخرین اجرای تأییدشده)

- Backend: **229/229** موفق
- Frontend: **41/41** موفق
- Schema Diff: 8/8 موفق
- OpenAPI: 95 مسیر + 15 مسیر، هر دو نسخه 1.0.0 و معتبر (با operationId برای همه عملیات)

## ساختار پروژه

```
backend/        Django app (core), settings, migrations, services, tests
database/       DDL, seed و تستهای اسکیما (محلی)
frontend/       React/Vite UI دوزبانه RTL/LTR
whmcs-module/   API سمت WHMCS برای بک‌اند (فقط Python؛ کپی PHP حذف شد)
modules/whmcs/  (حذف شد — ۲۰۲۶-۱۲-۰۷): ماژول Provisioning/Addon WHMCS به مخزن جداگانهٔ https://github.com/rzatkv/AutoDS-WHMCS منتقل شد (v1.1.4)؛ بک‌اند whmcs-module/api_security/ و endpointهای WHMCS در همین مخزن ماندند.
deploy/         Compose، nginx و اسکریپتهای Production (تهیهشده، اجرانشده)
docs/           مشخصات، تصمیمات، امنیت، استقرار، پشتیبانگیری و مستندات کاربر
lab/            runner تست
```

## مستندات

- مرور نهایی: `docs/17-final-review.md`
- معماری: `docs/02-architecture.md`
- API: `docs/04-api-contract.md`
- امنیت: `docs/08-security-design.md`, `docs/14-security-review.md`
- استقرار: `docs/12-deployment-plan.md`, `docs/15-production-checklist.md`
- پشتیبانگیری: `docs/16-backup-recovery-design.md`
- تصمیمات: `docs/DECISIONS.md`
- کاربر نهایی: `docs/user-guide.fa.md`, `docs/user-guide.en.md`
- ادمین: `docs/admin-guide.fa.md`, `docs/admin-guide.en.md`
- تغییرات: `CHANGELOG.md`, `RELEASE_NOTES.md`

## محیط بکاپ (Backup environment)

اسکریپتها در `deploy/backup/` و کرون در `deploy/cron/autods-backup.cron.example`
به این متغیرها نیاز دارند؛ آنها را در فایل root-only
`/etc/autods/backup.env` (mode 0600) بگذارید:

```bash
MYSQL_PWD='<db-password>'            # mysql آن را از محیط میخواند، هرگز در خط فرمان نمیآید
AUTODS_DB_USER='<db-user>'
AUTODS_DB_HOST='127.0.0.1'
AUTODS_DB_PORT='3306'
AUTODS_BACKUP_KEY_FILE='/etc/autods/keys/backup.key'   # فایل کلید root-only
```

لایههای نگهداری (Retention) — هر لایه در دایرکتوری خودش نوشته میشود تا اجرای
روزانه، آرشیو ماهانه را پاک نکند: روزانه DB با ۳۰ روز، هفتگی فایلها با ۹۰ روز،
ماهانه DB با ۳۶۵ روز. کلیدهای خصوصی TLS هرگز بکاپ گرفته نمیشوند.

## اصلاحات ops/docs پس از بازبینی (2026-11-29)

- `docker-compose.yml`: بهجای `sleep infinity` با کاربر روت، سرویسها واقعاً اجرا
  میشوند (api با Daphne، worker/beat با Celery) و بدون override روت؛ مانت خطرناک
  `/var/lib/mysql` و مانتهای فایلهای غایب `lab/enc.key` و `database/.secrets`
  حذف شدند؛ کلید رمزنگاری با متغیر `AUTODS_ENCRYPTION_KEY` داده میشود؛
  هلثچک db/redis/api و `depends_on: service_healthy` اضافه شد.
- اسکریپتهای بکاپ: `backup_files.sh` دیگر کلید خصوصی TLS را بکاپ نمیگیرد،
  شکست tar پنهان نمیشود و پاکسازی Retention دارد؛ `verify_backup.sh` علاوه بر
  checksum، قابلیت رمزگشایی را هم بررسی میکند؛ اسکریپتهای restore بودن
  `MYSQL_PWD` (و خوانا بودن فایل کلید) را با خطای واضح assert میکنند.
- OpenAPI: هر دو فایل نسخه 1.0.0 دارند، همه عملیات `operationId` دارند و ۵ مسیر
  Django که در قرارداد نبود (`/command-templates/create`، `/nfsen-sources/create`،
  `/policies/create`، `/policies/{id}/update`، `/policies/{id}/delete`) اضافه شدند.
- مستندات ۱۴/۱۵/۱۶ گم شده بودند؛ شمارهگذاری تمیز شد: ۱۷→۱۴، ۱۸→۱۵، ۱۹→۱۶، ۲۰→۱۷
  و همه ارجاعها اصلاح شدند. تصمیمات AP-1…AP-7 و `TASK-RENEW-LIVE` همچنان باز
  هستند و در `docs/15-production-checklist.md` §9 بهعنوان «تصمیم لازم از مالک»
  ثبت شدهاند — هیچکدام در این اصلاحیه تصمیمگیری نشده است.

## نکته مهم

اسم دامنه تأییدشده توسط صاحب پروژه `autods.mirrorservice.ir` است. مقدار قدیمی
`mirroservice` در مشخصات اولیه معتبر نیست و در اسناد جدید بهکار نمیرود.

نسخه Release و جزئیات آن در `release/RELEASE_TAG` و `RELEASE_NOTES.md` ثبت شده است.

## نصب Production با Docker (AlmaLinux 9)

نصب یک‌فرمانی AutoDS با Docker Compose روی سرور تمیز و اختصاصی AlmaLinux 9:
MySQL 9 و Redis در کانتینرهای خودشان، بک‌اند Django با Daphne، ورکر/بیت
Celery، فرانت‌اند React و nginx با TLS از Let's Encrypt. راهنمای کامل،
دستور یک‌خطی، پیش‌نیازها، تعمیر/به‌روزرسانی، حذف و عیب‌یابی در
`installation/docker/README.md` است. نصب‌کننده‌ی قدیمی بدون Docker
(`installation/install.sh`، MariaDB روی پورت 3307) دست‌نخورده باقی مانده
و همچنان مسیر جایگزین است.
