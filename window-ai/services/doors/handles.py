"""Multipoint handle photos for the estimate: the handle the customer chose, as Palma shows it.

The library is config/door_handles.json (Palma's "2025 Entry Door Multi-Point Hardware" sheet,
palmadoor.com/brochures) with one photo per handle in config/door_handles/<key>.jpg. The door
builder reads a copy of each (frontend/lib/doorHandles.data.json, frontend/public/door-handles)
and matches model names with the same rules (frontend/lib/doorHandles.ts:handlePhotoKey).
Belcanto and Miami Small are priced in the book but not on the sheet, so they have no photo.
"""

from __future__ import annotations

import functools
import json
import re
from pathlib import Path
from typing import Any

from services.doors.pipeline import HANDLE_CHOICES, _clean, handle_label, with_default_handle

ROOT = Path(__file__).resolve().parents[2]
HANDLES_PATH = ROOT / "config" / "door_handles.json"
PHOTOS_DIR = ROOT / "config" / "door_handles"


@functools.lru_cache(maxsize=1)
def handle_library() -> dict[str, dict[str, Any]]:
    return json.loads(HANDLES_PATH.read_text(encoding="utf-8"))["handles"]


def handle_photo_key(model: Any) -> str | None:
    """The photo for a handle model, as the pipeline names it or as a rep typed it ("Miami 910 Lever")."""
    text = str(model or "").lower()
    if not text.strip():
        return None
    thirty = bool(re.search(r"\b30\b", text.replace("30mm", "30 mm")))
    if "berlin" in text:
        return "berlin-gripset" if "grip" in text or "thumb" in text else "berlin-lever-handleset"
    for word, key in (("roma", "roma"), ("berkeley", "berkeley"), ("capri", "capri")):
        if word in text:
            return key
    if "venice" in text:
        return "venice-30" if thirty else "venice-45"
    if "torino" in text:
        return "torino-30" if thirty else "torino-45"
    if "allegro" in text:
        return "allegro"
    if "verona" in text:
        return "verona"
    if "miliano" in text:
        return "miliano-small" if "small" in text else "miliano"
    if "tuscana" in text or "tuskana" in text:
        return "tuscana-small"
    if "ribbon" in text:
        return "ribbon"
    if "country" in text:
        return "country"
    if "miami" in text and "small" not in text:
        for word, key in (("693", "miami-693-large"), ("910", "miami-910-large"), ("round", "miami-round-large")):
            if word in text:
                return key
    return None


def handle_photo_path(key: Any) -> Path | None:
    """The photo file for a library key, or None (unknown key, or the file is missing)."""
    if not isinstance(key, str) or key not in handle_library():
        return None
    path = PHOTOS_DIR / f"{key}.jpg"
    return path if path.is_file() else None


def door_handle(pipe: Any) -> dict[str, Any] | None:
    """The handle a door's estimate shows with its photo: {"photo", "model", "finish"}.

    Only a multipoint lock with a handle that has a photo: the model the rep picked, else
    the row's only handle (a Berlin row), else nothing, since a row of several is not
    one handle. A multipoint lock with no handle is the default black Capri, as on the
    spec lines.
    """
    if not isinstance(pipe, dict) or not pipe.get("material"):
        return None
    standard = (with_default_handle(pipe).get("standard") or {})
    if standard.get("lock") != "multipoint" or not standard.get("handle"):
        return None
    model = _clean(standard.get("handle_model"))
    if not model:
        models = (HANDLE_CHOICES.get(handle_label(standard["handle"])) or {}).get("models") or []
        model = models[0] if len(models) == 1 else ""
    key = handle_photo_key(model)
    if not key or key not in handle_library():
        return None
    return {"photo": key, "model": model, "finish": _clean(standard.get("handle_finish")) or None}
