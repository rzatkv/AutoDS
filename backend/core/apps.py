from django.apps import AppConfig
from django.core.checks import Warning


def check_autods_tls_settings(app_configs, **kwargs):
    """Warn when the app runs with DEBUG off but the production TLS flags
    are still off (SECURE_SSL_REDIRECT / HSTS). The lab runs over plain HTTP
    on purpose, so this is a Warning, never an error — but a production
    deployment without these flags must not pass unnoticed."""
    from django.conf import settings

    errors = []
    if not settings.DEBUG:
        if not settings.SECURE_SSL_REDIRECT:
            errors.append(
                Warning(
                    "SECURE_SSL_REDIRECT is off while DEBUG is off.",
                    hint="Set AUTODS_SECURE_SSL_REDIRECT=1 in production.",
                    id="core.W001",
                )
            )
        if not settings.SECURE_HSTS_SECONDS:
            errors.append(
                Warning(
                    "SECURE_HSTS_SECONDS is 0 while DEBUG is off.",
                    hint="Set AUTODS_HSTS_SECONDS (e.g. 31536000) in production.",
                    id="core.W002",
                )
            )
    return errors


class CoreConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "core"
    verbose_name = "AutoDS core"

    def ready(self):
        from django.core.checks import register

        register("security")(check_autods_tls_settings)
