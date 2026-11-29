"""Thin Django-side views re-exporting the WHMCS API logic.

The full WHMCS-facing API lives in `/root/autods/whmcs-module/api-security/`.
Django imports it from there via a sys.path addition at app load time; this
module keeps the URL configuration clean and the code open-source-free.
"""
import sys
from pathlib import Path

# /root/autods/whmcs-module inside the container
_WHMCS_DIR = Path("/app/whmcs-module")
if str(_WHMCS_DIR) not in sys.path and _WHMCS_DIR.exists():
    sys.path.insert(0, str(_WHMCS_DIR))
