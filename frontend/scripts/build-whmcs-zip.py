#!/usr/bin/env python3
"""Build the WHMCS module ZIP at build time into dist/downloads/.

Zips ~/workspace/autods/modules/whmcs (README, version.json, modules/)
into dist/downloads/autods-whmcs-module-<version>.zip, where <version>
comes from modules/whmcs/version.json. Run as the `postbuild` step so
every demo build ships the current module package; the Downloads page
links to it. Stdlib only — no extra dependency.
Usage: python3 scripts/build-whmcs-zip.py [dist-dir]
"""
import json
import sys
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
FRONTEND = HERE.parent
REPO = FRONTEND.parent
MODULE_DIR = REPO / "modules" / "whmcs"


def main() -> int:
    dist = Path(sys.argv[1]) if len(sys.argv) > 1 else FRONTEND / "dist"
    version = json.loads((MODULE_DIR / "version.json").read_text(encoding="utf-8"))["version"]
    out_dir = dist / "downloads"
    out_dir.mkdir(parents=True, exist_ok=True)
    out = out_dir / f"autods-whmcs-module-{version}.zip"
    # Remove stale versioned zips so the folder holds exactly one package.
    for old in out_dir.glob("autods-whmcs-module-*.zip"):
        if old != out:
            old.unlink()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zf:
        for path in sorted(MODULE_DIR.rglob("*")):
            if path.is_file():
                zf.write(path, path.relative_to(MODULE_DIR))
    print(f"whmcs module zip: {out} ({out.stat().st_size} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
