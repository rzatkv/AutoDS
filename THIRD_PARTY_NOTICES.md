# THIRD_PARTY_NOTICES - AutoDS

Status: **Partial.** Only dependencies whose version and licence were verified from a primary source are listed as approved.
Anything marked `UNVERIFIED` must NOT be installed until its version and licence are checked from the registry or the repository.
This file is updated before any dependency is added to `requirements.txt`, `package.json` or a Docker image.

Verified on 2026-11-22. Method: licence text fetched from the upstream repository (raw LICENSE file) or the package registry page.

## Backend (Python)

| Name | Version (verified) | Licence (verified) | Source | Use in AutoDS |
|---|---|---|---|---|
| Django | 5.2.19 LTS (support to April 2028) | BSD-3-Clause | https://www.djangoproject.com/download/ ; https://github.com/django/django/blob/main/LICENSE | web framework (LTS chosen for support window) |
| Django REST framework | version to pin in Phase 1 | BSD-3-Clause | https://github.com/encode/django-rest-framework/blob/master/LICENSE.md | REST API |
| Django Channels | 4.3.2 | BSD-3-Clause (LICENSE in repo; text matches BSD-3) | https://pypi.org/project/channels/ ; https://github.com/django/channels/blob/main/LICENSE | WebSocket live updates |
| Celery | 5.7.0 | BSD-3-Clause (LICENSE file verified; docs under CC BY-SA 4.0, not shipped) | https://pypi.org/project/celery/ ; https://github.com/celery/celery/blob/main/LICENSE | jobs, Beat scheduler |
| redis (redis-py) | 8.1.0 | MIT | https://pypi.org/project/redis/ ; https://github.com/redis/redis-py/blob/master/LICENSE | Redis client |
| argon2-cffi | 25.1.0 | MIT (verify in registry metadata before install) | https://pypi.org/project/argon2-cffi/ | Argon2id password hashing |
| paramiko | 5.1.0 (verified 2026-12-01, PyPI `license_expression: LGPL-2.1`) | LGPL-2.1 | https://pypi.org/project/paramiko/ ; https://github.com/paramiko/paramiko/blob/main/LICENSE | SSH client: device connection tests + service provisioning (Shape shell over SSH) |

Removed 2026-11-29: PyOTP was listed for TOTP 2FA but no code imports it —
`core/totp.py` is hand-rolled (hmac/hashlib) — so the dependency was dropped
from `backend/requirements.txt`. Do not re-add it without a code import.
| cryptography | UNVERIFIED | UNVERIFIED | not checked | AES-256-GCM envelope (needed for credential encryption) |
| mysqlclient / PyMySQL | UNVERIFIED | UNVERIFIED | not checked | MariaDB driver; choice pending (see note) |

Not yet chosen (must be selected and verified before use):
- MariaDB driver (`mysqlclient` vs `PyMySQL`): UNVERIFIED.
- Daphne (ASGI server) version and licence: UNVERIFIED.
- Paramiko for router SSH: CHOSEN 2026-12-01 (paramiko 5.1.0, LGPL-2.1, verified above; in `backend/requirements.txt`, imported by `core/services_services.py` and `core/ssh_executor.py`). AsyncSSH remains unchosen.
- nfdump / nfcapd (system package, GPL-2.0 per upstream, NOT a Python dependency): UNVERIFIED licence check required before packaging. Used only as an external tool invoked through a constrained wrapper, not linked.


## Backend additions verified in phase 1 (2026-11-22)
| Name | Version (pinned) | Licence (verified from upstream LICENSE) | Source |
|---|---|---|---|
| Daphne | 4.1.2 | BSD-3-Clause (Django Software Foundation) | https://github.com/django/daphne/blob/main/LICENSE |
| django-celery-beat | 2.8.1 | BSD-3-Clause | https://github.com/celery/django-celery-beat/blob/main/LICENSE |
| PyMySQL | 1.1.1 | MIT | https://github.com/PyMySQL/PyMySQL/blob/main/LICENSE |
| cryptography | 46.0.3 | BSD-3-Clause for the `LICENSE.BSD` file; the project is dual-licensed Apache-2.0 OR BSD-3. Both are permissive; AutoDS uses it under BSD-3. | https://github.com/pyca/cryptography/blob/main/LICENSE.BSD |
| channels-redis | 4.3.0 | BSD-3-Clause (LICENSE file in the sdist, Django Software Foundation) | https://pypi.org/project/channels-redis/ |

The earlier mysqlclient choice is removed: it needs system MySQL headers, and PyMySQL is pure Python.

## Frontend (JavaScript / TypeScript)

| Name | Version (verified) | Licence (verified) | Source | Use in AutoDS |
|---|---|---|---|---|
| React | UNVERIFIED version (registry page not retrieved) | MIT (LICENSE file verified) | https://github.com/facebook/react/blob/main/LICENSE | UI |
| Vite | UNVERIFIED version | MIT (LICENSE file verified) | https://github.com/vitejs/vite/blob/main/LICENSE | build tool |
| ECharts | UNVERIFIED version | Apache-2.0 (LICENSE file verified) | https://github.com/apache/echarts/blob/master/LICENSE | charts |
| TailwindCSS | UNVERIFIED version | UNVERIFIED (LICENSE URL returned no content) | not checked | styling. Do not use until verified |
| TanStack Query | UNVERIFIED | UNVERIFIED | not checked | data fetching. Do not use until verified |
| react-i18next | UNVERIFIED | UNVERIFIED | not checked | FA/EN translation. Do not use until verified |
| TypeScript | UNVERIFIED | UNVERIFIED (LICENSE URL returned no content) | not checked | language. Do not use until verified |
| lucide-react (icons) | UNVERIFIED | UNVERIFIED | not checked | icons. Do not use until verified |

## Fonts and assets

| Name | Version (verified) | Licence (verified) | Source | Use |
|---|---|---|---|---|
| Vazirmatn | UNVERIFIED version | SIL Open Font License 1.1 (OFL.txt verified) | https://github.com/rastikerdar/vazirmatn/blob/master/OFL.txt | Persian UI font (RTL). Redistribution allowed; the font may not be sold alone and the Reserved Font Name must not be used by modified versions |
| Latin UI font | UNVERIFIED | UNVERIFIED | not chosen | English UI font. Must be chosen and its licence verified (OFL or Apache preferred) |

## Code provenance rules
- No code is copied from any other project. Patterns come from official documentation only.
- WHMCS sample code (https://github.com/WHMCS/sample-provisioning-module) is used only as a reference for function names and return values. No file from it is included in AutoDS. Its licence is the WHMCS EULA; reuse of code would require a separate review.
- Any dependency whose licence is not verified is not used (owner rule).

## Open items
- Verify all UNVERIFIED entries before Phase 1 dependency installation.
- Choose the MariaDB driver, the SSH library and the Latin UI font.
- Confirm the Persian font's exact version from the release page before bundling.
