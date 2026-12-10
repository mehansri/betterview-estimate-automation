"""Copy the website door builder's style groups into the estimating tool's customer walkthrough.

The website (Betterview repo, components/guides/doorBuilderData.json) groups the Palma door models by look
(Modern, Farmhouse, Craftsman, Classic) with names a homeowner can say out loud and $ signs that compare
them. That file is generated from this tool's own door catalog by the crm-build-quote skill
(catalogue/make-web-builder-data.mjs), so its model keys are ours. The walkthrough
(frontend/components/DoorWalkthrough.tsx) shows the same groups, names and signs, and the same privacy level
for each decorative glass design.

    python -m utils.sync_door_looks [path to doorBuilderData.json]

Writes frontend/lib/doorLooks.data.json. Run it again after the website's builder data is regenerated.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SOURCE = ROOT.parents[1] / "Betterview" / "components" / "guides" / "doorBuilderData.json"
OUT = ROOT / "frontend" / "lib" / "doorLooks.data.json"


def looks_data(source: dict) -> dict:
    """The parts of the website's builder data the walkthrough uses."""
    return {
        "about": "Copied by utils/sync_door_looks.py from the website's door builder data (Betterview "
                 "components/guides/doorBuilderData.json, generated from this tool's door catalog). Do not edit by hand.",
        "looks": [{"key": look["key"], "name": look["name"], "line": look["line"]} for look in source["looks"]],
        "styles": [
            {
                "key": style["key"],
                "material": style["material"],
                "model": style["model"],
                **({"pattern": style["pattern"]} if style.get("pattern") else {}),
                "look": style["look"],
                "name": style["name"],
                # Palma's code in small print: two styles can share a plain name.
                "code": style["code"],
                # $ to $$$$ per height, [standard widths, 42"]: compares doors with each other, never a price.
                "tiers": style.get("tiers") or {},
            }
            for style in source["styles"]
        ],
        # Trimlite's privacy for each decorative design, 0 (clear) to 10 (can't see through), and the glass sizes
        # Trimlite makes it in, as width-height codes ("2236" is 22" x 36", "0764" the sidelite strip).
        "designs": [
            {"key": design["key"], "name": design["name"], "group": design["group"], "privacy": design["privacy"], "sizes": design["sizes"]}
            for design in source["designs"]
        ],
    }


def main(argv: list[str]) -> None:
    source = Path(argv[1]) if len(argv) > 1 else DEFAULT_SOURCE
    data = looks_data(json.loads(source.read_text(encoding="utf-8")))
    OUT.write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{len(data['styles'])} styles, {len(data['designs'])} designs -> {OUT}")


if __name__ == "__main__":
    main(sys.argv)
