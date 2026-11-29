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

```bash
cd /root/autods
docker compose build api worker beat
docker compose up -d
docker compose exec api python manage.py check
docker compose exec api python manage.py makemigrations --check
docker compose exec api python manage.py test
cd frontend && npm test && npm run build
```

داشبورد آزمایشگاهی: `http://127.0.0.1:8080` (فقط loopback).

## تستها (آخرین اجرای تأییدشده)

- Backend: **229/229** موفق
- Frontend: **41/41** موفق
- Schema Diff: 8/8 موفق
- OpenAPI: 90 مسیر + 15 مسیر، هر دو معتبر

## ساختار پروژه

```
backend/        Django app (core), settings, migrations, services, tests
database/       DDL, seed و .secrets (محلی، هرگز در ایمج)
frontend/       React/Vite UI دوزبانه RTL/LTR
whmcs-module/   ماژول Provisioning/Addon WHMCS (کپی نشده روی واقعی)
deploy/         Compose، nginx و اسکریپتهای Production (تهیهشده، اجرانشده)
docs/           مشخصات، تصمیمات، امنیت، استقرار، پشتیبانگیری و مستندات کاربر
lab/            کلید Mock و runner تست
```

## مستندات

- مرور نهایی: `docs/20-final-review.md`
- معماری: `docs/02-architecture.md`
- API: `docs/04-api-contract.md`
- امنیت: `docs/08-security-design.md`, `docs/17-security-review.md`
- استقرار: `docs/12-deployment-plan.md`, `docs/18-production-checklist.md`
- پشتیبانگیری: `docs/19-backup-recovery-design.md`
- تصمیمات: `docs/DECISIONS.md`
- کاربر نهایی: `docs/user-guide.fa.md`, `docs/user-guide.en.md`
- ادمین: `docs/admin-guide.fa.md`, `docs/admin-guide.en.md`
- تغییرات: `CHANGELOG.md`, `RELEASE_NOTES.md`

## نکته مهم

اسم دامنه تأییدشده توسط صاحب پروژه `autods.mirrorservice.ir` است. مقدار قدیمی
`mirroservice` در مشخصات اولیه معتبر نیست و در اسناد جدید بهکار نمیرود.

نسخه Release و جزئیات آن در `release/RELEASE_TAG` و `RELEASE_NOTES.md` ثبت شده است.
