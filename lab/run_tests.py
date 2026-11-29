#!/usr/bin/env python3
"""
AutoDS Test Runner for Docker Lab Environment.

Usage (inside the api container):
    python /lab/run_tests.py

This script configures the Django settings for the test environment,
sets up the database connection, and runs the test suite.
"""
import os
import sys

# Add the project to the Python path
sys.path.insert(0, "/app/backend")
sys.path.insert(1, "/app")

# Set the Django settings module
os.environ["DJANGO_SETTINGS_MODULE"] = "autods_project.settings"

import pymysql
pymysql.install_as_MySQLdb()

from django.conf import settings as dj_settings

# Override database settings for test environment
DB = dict(dj_settings.DATABASES["default"])
DB["OPTIONS"] = {"unix_socket": "/var/run/mysqld/mysqld.sock"}
DB["HOST"] = ""
DB["PASSWORD"] = os.environ.get("AUTODS_DB_PASSWORD", "")
DB["TEST"] = {
    "NAME": os.environ.get("AUTODS_TEST_DB_NAME", "autods_test"),
    "CHARSET": "utf8mb4",
    "COLLATION": "utf8mb4_unicode_ci",
}
dj_settings.DATABASES["default"] = DB

# Set encryption key file
os.environ["AUTODS_ENCRYPTION_KEY_FILE"] = "/lab/enc.key"

import django
django.setup()

from django.test.utils import get_runner

TestRunner = get_runner(settings)
runner = TestRunner(verbosity=2, interactive=False, failfast=False)
failures = runner.run_tests(["core"])
print("FAILURES_COUNT:", failures)
sys.exit(1 if failures else 0)
