#!/usr/bin/env python3
"""Regenerate backend/core/languages_seed.py from frontend/src/i18n.ts.

The seed is the server-side copy of the frontend's ``strings`` map (fa/en)
used to fill StoredLanguage rows on first read. It must be regenerated
whenever frontend keys are added, removed or reworded — otherwise the
stored fa/en languages go stale and the Settings parity check flags the
missing keys.

Usage (from the repo root):
    python3 backend/scripts/regenerate_languages_seed.py

The script extracts the ``strings`` object literal from i18n.ts, evaluates
it with node (it is pure data — no imports), and rewrites languages_seed.py
with SEED_FA / SEED_EN dicts in file order. Values are emitted with
repr(), which keeps printable Persian letters raw and escapes the
zero-width non-joiner as \\u200c, matching the previous hand format.
"""
import json
import re
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent.parent
I18N = REPO / "frontend" / "src" / "i18n.ts"
SEED = REPO / "backend" / "core" / "languages_seed.py"


def extract_strings_literal(text: str) -> str:
    start = text.index("const strings = {")
    brace = text.index("{", start)
    depth = 0
    for i in range(brace, len(text)):
        if text[i] == "{":
            depth += 1
        elif text[i] == "}":
            depth -= 1
            if depth == 0:
                return text[brace:i + 1]
    raise ValueError("unbalanced braces in i18n.ts strings object")


def main() -> int:
    literal = extract_strings_literal(I18N.read_text(encoding="utf-8"))
    # The literal is a plain JS object ({ key: { fa: '...', en: '...' } }).
    out = subprocess.run(
        ["node", "-e",
         "process.stdout.write(JSON.stringify(eval('(' + process.argv[1] + ')')))",
         literal],
        capture_output=True, text=True, check=True,
    )
    strings = json.loads(out.stdout)
    if not strings:
        raise ValueError("no keys parsed from i18n.ts")
    fa = {k: v["fa"] for k, v in strings.items()}
    en = {k: v["en"] for k, v in strings.items()}
    if len(fa) != len(en):
        raise ValueError("fa/en key sets differ")

    def emit(name, mapping):
        items = ", ".join(f"{k!r}: {v!r}" for k, v in mapping.items())
        return f"{name} = {{{items}}}\n"

    header = '''"""Seed translations for StoredLanguage, generated from frontend/src/i18n.ts.

Regenerate with: python3 backend/scripts/regenerate_languages_seed.py
(from the repo root) — the key set is the frontend's ``strings`` map
(fa/en). Stored rows are the server-side source of truth once an admin
edits them; the seed only fills an empty table on first read.
"""

'''
    SEED.write_text(header + emit("SEED_FA", fa) + emit("SEED_EN", en),
                    encoding="utf-8")
    print(f"wrote {SEED} ({len(fa)} keys)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
