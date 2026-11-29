# Use PyMySQL (pure Python, MIT) as the MySQL driver for Django.
import pymysql

pymysql.install_as_MySQLdb()

from .celery import app as celery_app  # noqa: E402

__all__ = ("celery_app",)
