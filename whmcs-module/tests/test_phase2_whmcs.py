"""Phase-2 WHMCS integration tests — thin re-export of the canonical suite.

The canonical suite lives in backend/core/tests/test_phase2_whmcs.py. This
module only re-exports it so the WHMCS module tree can run the same tests
without a second copy drifting (the old copy lacked CircuitBreakerTests and
had already drifted by 9 tests). Do not add tests here; add them to the
canonical backend copy.

Run it with the Django runner, e.g. from the repo root:
    AUTODS_DEBUG=1 AUTODS_SECRET_KEY=test-secret-key-for-lab \\
        AUTODS_RATE_LIMIT_ENABLED=0 AUTODS_DB_PASSWORD=... \\
        python backend/manage.py test whmcs-module/tests/test_phase2_whmcs.py
"""
import os
import sys
from pathlib import Path

_REPO_ROOT = Path(__file__).resolve().parents[2]
_BACKEND = _REPO_ROOT / "backend"
for _path in (str(_BACKEND), str(_REPO_ROOT)):
    if _path not in sys.path:
        sys.path.insert(0, _path)

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "autods_project.settings")

# The canonical module performs the DB/env setup and django.setup() at import.
from core.tests.test_phase2_whmcs import *  # noqa: F401,F403
from core.tests.test_phase2_whmcs import (  # noqa: F401
    AdminAreaWidgetTests,
    AutodsDownOutboxTests,
    BaseAuthTestCase,
    CircuitBreakerTests,
    ClientAreaWidgetTests,
    IdempotencyAndHmacTests,
    IpWhitelistTests,
    OpenApiContractTests,
    WhmcsChangePackageTests,
    WhmcsCreateFailureTests,
    WhmcsCreateSuccessTests,
    WhmcsRenewTests,
    WhmcsSuspendUnsuspendTests,
    WhmcsTerminateTests,
)
