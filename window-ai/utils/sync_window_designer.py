"""Copy the website's 3D window designer into the estimating tool's customer walkthrough for windows.

The website (Betterview repo, components/guides/WindowDesigner.jsx) shows a window in 3D in a house wall, its frame cut
through, its frames side by side and its glass up close. The walkthrough
(frontend/components/WindowWalkthrough.tsx) shows the same picture from the same files, so a customer who designed
windows on the website sees exactly the same thing at the home visit, with real prices beside it.

    python -m utils.sync_window_designer [path to the Betterview repo]

Writes frontend/components/windowDesigner/*.js(x) and the pictures the scene uses under frontend/public. Never edit those
copies: change the website, then run this again. Their types are in the .d.ts files beside them, written by hand.
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SOURCE = ROOT.parents[1] / "Betterview"
CODE = ["windowOptions.js", "windowSections.js", "windowScene.js", "studio.js", "MeasureHelp.jsx"]
CODE_OUT = ROOT / "frontend" / "components" / "windowDesigner"
PICTURES = [
    *(f"images/scene/{name}{kind}.webp" for name in ("brick", "stone", "stucco", "siding", "paving") for kind in ("", "-n")),
    "guides/entry-doors/web/finish-wood-light-oak.webp",
]
PICTURES_OUT = ROOT / "frontend" / "public"
ABOUT = "// Copied from the website (Betterview components/guides/{name}) by utils/sync_window_designer.py. Do not edit by hand.\n"


def code_for(name: str, source: str) -> str:
    """The website's file as the estimating tool uses it: its own icons instead of the website's icon package."""
    text = source.replace("\r\n", "\n").replace("from 'lucide-react'", "from './icons'")
    # A page here renders on the server unless it says otherwise.
    use_client = "'use client';\n" if name.endswith(".jsx") else ""
    return use_client + ABOUT.format(name=name) + text


def main(argv: list[str]) -> None:
    site = Path(argv[1]) if len(argv) > 1 else DEFAULT_SOURCE
    CODE_OUT.mkdir(parents=True, exist_ok=True)
    for name in CODE:
        source = (site / "components" / "guides" / name).read_text(encoding="utf-8")
        (CODE_OUT / name).write_text(code_for(name, source), encoding="utf-8", newline="\n")
    for name in PICTURES:
        out = PICTURES_OUT / name
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_bytes((site / "public" / name).read_bytes())
    print(f"{len(CODE)} files -> {CODE_OUT}, {len(PICTURES)} pictures -> {PICTURES_OUT}")


if __name__ == "__main__":
    main(sys.argv)
