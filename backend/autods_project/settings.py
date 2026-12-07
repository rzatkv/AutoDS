"""AutoDS Django settings.

Environment-specific values and secrets come from environment variables. No secret is
hard-coded. The insecure development key is used only when AUTODS_DEBUG=1.
"""
import os
from pathlib import Path

from django.core.exceptions import ImproperlyConfigured

BASE_DIR = Path(__file__).resolve().parent.parent

# The WHMCS-facing API code lives outside backend/ in whmcs-module/; make it importable.
import sys as _sys
_WHMCS_ROOT = BASE_DIR / "whmcs-module"
if not _WHMCS_ROOT.exists():
    _WHMCS_ROOT = BASE_DIR.parent / "whmcs-module"
_WHMCS_DIR = _WHMCS_ROOT
if _WHMCS_DIR.exists() and str(_WHMCS_DIR) not in _sys.path:
    _sys.path.insert(0, str(_WHMCS_DIR))

DEBUG = os.environ.get("AUTODS_DEBUG", "0") == "1"

# Demo mode: OFF by default in every environment. Only the gh-pages demo
# (and explicit local demo runs) enable it. When OFF, the backend never
# fabricates usage / traffic / notification data for unconfigured
# integrations — endpoints return empty lists or an honest "not
# configured" instead of mock rows. A fresh production install must be
# raw/empty, never demo data.

DEMO_MODE = os.environ.get("AUTODS_DEMO_MODE", "0") == "1"

SECRET_KEY = os.environ.get("AUTODS_SECRET_KEY") or ("insecure-debug-only-key" if DEBUG else "")
if not SECRET_KEY:
    raise ImproperlyConfigured("AUTODS_SECRET_KEY must be set when AUTODS_DEBUG is not 1")

ALLOWED_HOSTS = [h for h in os.environ.get("AUTODS_ALLOWED_HOSTS", "localhost,127.0.0.1").split(",") if h]

INSTALLED_APPS = [
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "rest_framework",
    "channels",
    "django_celery_beat",
    "core",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "autods_project.urls"
ASGI_APPLICATION = "autods_project.asgi.application"
WSGI_APPLICATION = "autods_project.wsgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.mysql",
        "NAME": os.environ.get("AUTODS_DB_NAME", "autods_dev"),
        "USER": os.environ.get("AUTODS_DB_USER", "autods_dev"),
        "PASSWORD": os.environ.get("AUTODS_DB_PASSWORD", ""),
        "HOST": os.environ.get("AUTODS_DB_HOST", "127.0.0.1"),
        "PORT": os.environ.get("AUTODS_DB_PORT", "3306"),
        "OPTIONS": {
            "charset": "utf8mb4",
            "init_command": "SET time_zone='+00:00'",
        },
        "TEST": {
            "NAME": os.environ.get("AUTODS_TEST_DB_NAME", "autods_test"),
            "CHARSET": "utf8mb4",
            "COLLATION": "utf8mb4_unicode_ci",
        },
    }
}

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

AUTH_USER_MODEL = "core.Admin"

LANGUAGE_CODE = "fa"
LANGUAGES = [("fa", "Farsi"), ("en", "English")]
USE_I18N = True
TIME_ZONE = "UTC"
USE_TZ = True

STATIC_URL = "static/"

REDIS_URL = os.environ.get("AUTODS_REDIS_URL", "redis://127.0.0.1:6379/0")

CHANNEL_LAYERS = {
    "default": {
        "BACKEND": "channels_redis.core.RedisChannelLayer",
        "CONFIG": {"hosts": [REDIS_URL]},
    },
}

CELERY_BROKER_URL = REDIS_URL
CELERY_RESULT_BACKEND = None
CELERY_TASK_ACKS_LATE = True
CELERY_TASK_REJECT_ON_WORKER_LOST = True
CELERY_WORKER_PREFETCH_MULTIPLIER = 1
CELERY_TIMEZONE = "UTC"
CELERY_BEAT_SCHEDULER = "django_celery_beat.schedulers:DatabaseScheduler"

REST_FRAMEWORK = {
    # Fail closed: a view that forgets its explicit @authentication_classes
    # still gets SessionAuthentication (Bearer session token) instead of no
    # authentication at all. Public endpoints (login, 2FA login-verify)
    # override this explicitly with @authentication_classes([]).
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "core.auth_permissions.SessionAuthentication",
    ],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_THROTTLE_CLASSES": [
        "core.rate_limit.IpRateThrottle",
        "core.rate_limit.UserRateThrottle",
    ],
    # core.Admin replaces django.contrib.auth; requests without credentials get None.
    "UNAUTHENTICATED_USER": None,
}

SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Strict"
SESSION_COOKIE_SECURE = os.environ.get("AUTODS_SECURE_COOKIES", "1") == "1"
CSRF_COOKIE_SECURE = SESSION_COOKIE_SECURE
CSRF_COOKIE_HTTPONLY = True
SESSION_COOKIE_AGE = 12 * 3600
SESSION_EXPIRE_AT_BROWSER_CLOSE = True

# Hardening per docs/08 §5 and §15. Production-only flags are env-gated so the
# Docker lab keeps working over plain HTTP; the production checklist enables them.
SECURE_CONTENT_TYPE_NOSNIFF = True
X_FRAME_OPTIONS = "DENY"
SECURE_SSL_REDIRECT = os.environ.get("AUTODS_SECURE_SSL_REDIRECT", "0") == "1"
SECURE_HSTS_SECONDS = int(os.environ.get("AUTODS_HSTS_SECONDS", "0"))
SECURE_HSTS_INCLUDE_SUBDOMAINS = SECURE_HSTS_SECONDS > 0
SECURE_HSTS_PRELOAD = False
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")

AUTH_PASSWORD_VALIDATORS = [
    {
        "NAME": "django.contrib.auth.password_validation.MinimumLengthValidator",
        "OPTIONS": {"min_length": 12},
    },
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

AUTODS_API_RATE_LIMIT_PER_MIN = int(os.environ.get("AUTODS_API_RATE_LIMIT_PER_MIN", "60"))
# Authenticated admins poll the API every 30s from every mounted live
# hook (dashboard ~17 hooks, admins page 7) and the user keeps several
# tabs open on phone + desktop, so one account legitimately issues far
# more than 60 requests/minute — the 60/min default was a Phase 6
# proposal (docs/04 D-06), never validated by a load test, and the
# app's own polling exceeds it with two dashboard tabs (2 x 34/min).
# Authenticated requests therefore get a higher limit; the 60/min
# anonymous limit still bounds the unauthenticated surface
# (login/captcha). See core/rate_limit.py.
AUTODS_API_RATE_LIMIT_PER_MIN_AUTH = int(os.environ.get("AUTODS_API_RATE_LIMIT_PER_MIN_AUTH", "300"))
# The lab suite disables the global limiter so cross-test request counts do not
# cause 429s. Dedicated tests enable it with override_settings; production enables it.
AUTODS_RATE_LIMIT_ENABLED = os.environ.get("AUTODS_RATE_LIMIT_ENABLED", "1") == "1"
AUTODS_TRUST_X_FORWARDED_FOR = os.environ.get("AUTODS_TRUST_X_FORWARDED_FOR", "0") == "1"

AUTODS_IDLE_TIMEOUT_SECONDS = 30 * 60
AUTODS_LOGIN_MAX_FAILURES = 5
AUTODS_LOGIN_WINDOW_SECONDS = 15 * 60
AUTODS_LOGIN_LOCK_SECONDS = 15 * 60
AUTODS_REAUTH_WINDOW_SECONDS = 5 * 60
AUTODS_ENCRYPTION_KEY_FILE = os.environ.get("AUTODS_ENCRYPTION_KEY_FILE", "")
# Alternative to the key file: base64 (or hex) encoding of the 32-byte master
# key. Env value wins over the file; at least one must be set wherever the
# crypto helpers run. The lab compose uses this so no enc.key file mount is
# needed. Never commit a real key value.
AUTODS_ENCRYPTION_KEY = os.environ.get("AUTODS_ENCRYPTION_KEY", "")
