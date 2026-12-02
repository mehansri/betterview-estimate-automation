"""Multipoint handle photos (config/door_handles.json, services/doors/handles.py): the door builder,
the estimate PDF and the customer portal show the handle the customer chose with Palma's photo."""

from __future__ import annotations

import io
import json
from pathlib import Path
from types import SimpleNamespace

from pypdf import PdfReader

from services.doors import handles
from services.doors.pipeline import HANDLE_CHOICES, SMALL_LEVER_ROW, STANDARD_TIER_ROW
from services.doors.presentation import customer_door_openings
from services.doors.pricing import load_config, quote_project
from services.estimate_documents import _with_door_handles, render_pdf

ROOT = Path(__file__).resolve().parents[1]
BERLIN_GRIPSET = "[NEW] Berlin - Large Thumb-Push Gripset (Black, Satin Nickel, Dark Bronze, Pewter)"
# Names reps type, beside the pipeline's own models: both resolvers must agree on every one.
TYPED = ["Miami 910 Lever", "venice 30mm", "Venice Lever", "Tuskana", "Berlin gripset", "Miami", "Miami Small", "", "Some other lever"]


def _pipe(standard: dict) -> dict:
    return {
        "material": "steel", "width": 36, "height": '6\'8"', "configuration": "single", "frame_depth": "4.625", "model": "flush",
        "colours": {"exterior": {"type": "painted", "colour": "Black"}, "interior": {"type": "painted", "colour": "Black"}},
        "glass": {"door": {"glazed": False}}, "standard": standard,
    }


def test_every_handle_has_its_photo_in_both_copies():
    library = handles.handle_library()
    assert len(library) == 19
    for key in library:
        pdf = ROOT / "config" / "door_handles" / f"{key}.jpg"
        screen = ROOT / "frontend" / "public" / "door-handles" / f"{key}.jpg"
        assert pdf.is_file() and screen.is_file(), key
        assert pdf.read_bytes() == screen.read_bytes(), f"{key}: config/door_handles and public/door-handles differ"
        assert handles.handle_photo_path(key) == pdf
    assert handles.handle_photo_path("../secrets") is None
    assert handles.handle_photo_path(None) is None


def test_pipeline_models_resolve_to_photos_like_the_builder():
    models = [model for choice in HANDLE_CHOICES.values() for model in choice["models"]]
    current = {model: handles.handle_photo_key(model) for model in models + TYPED}
    assert {key for key in current.values() if key} == set(handles.handle_library())
    # Priced in the book, not on Palma's hardware sheet.
    assert current["Belcanto Lever Euro"] is None and current["Miami Small Lever"] is None
    assert current["Miami 910 Lever"] == "miami-910-large" and current["venice 30mm"] == "venice-30"
    path = ROOT / "frontend/lib/__tests__/doorHandles.expected.json"
    assert json.loads(path.read_text(encoding="utf-8")) == current, (
        "Regenerate doorHandles.expected.json: json.dump(current, open(path, 'w'), indent=0, sort_keys=True)"
    )


def test_door_handle_is_the_one_the_customer_chose():
    large = "Large Lever Handle: Verona, Miliano, Country, Ribbon and Miami Large (Active)"
    chosen = handles.door_handle(_pipe({"lock": "multipoint", "handle": large, "handle_model": "Miami 693 Large Lever", "handle_finish": "Satin Nickel"}))
    assert chosen == {"photo": "miami-693-large", "model": "Miami 693 Large Lever", "finish": "Satin Nickel"}
    # Multipoint with no handle is the default black Capri, as the spec lines say.
    assert handles.door_handle(_pipe({"lock": "multipoint"})) == {"photo": "capri", "model": "Capri Lever", "finish": "Black"}
    # A row of one handle is that handle; a row of several, with none picked, is not one handle.
    assert handles.door_handle(_pipe({"lock": "multipoint", "handle": BERLIN_GRIPSET}))["photo"] == "berlin-gripset"
    assert handles.door_handle(_pipe({"lock": "multipoint", "handle": STANDARD_TIER_ROW})) is None
    assert handles.door_handle(_pipe({"lock": "multipoint", "handle": SMALL_LEVER_ROW, "handle_model": "Belcanto"})) is None
    assert handles.door_handle(_pipe({"lock": "double_bore"})) is None
    assert handles.door_handle(_pipe({"lock": "pull_bar"})) is None
    assert handles.door_handle(None) is None


def test_estimate_door_lines_carry_the_handle_and_the_pdf_shows_it():
    specs = [{"label": "Front", "material": "steel", "opening_type": "single_door", "pipeline": _pipe(standard)}
             for standard in ({"lock": "multipoint", "handle": SMALL_LEVER_ROW, "handle_model": "Venice Lever 30 mm", "handle_finish": "Pewter"},
                              {"lock": "double_bore"})]
    quote = quote_project(specs, load_config())
    openings = customer_door_openings([{"id": str(i), "spec": spec} for i, spec in enumerate(specs)], quote["openings"])
    assert openings[0]["handle"] == {"photo": "venice-30", "model": "Venice Lever 30 mm", "finish": "Pewter"}
    assert openings[1]["handle"] is None

    view = {"sections": {"doors": {"subtotal": 1, "openings": openings}}, "totals": {}}
    text = " ".join(page.extract_text() for page in PdfReader(io.BytesIO(render_pdf(view))).pages)
    assert text.count("Photo shows the style, not the finish.") == 1
    assert "Venice Lever 30 mm" in text


def test_older_snapshots_take_the_handle_from_the_saved_door():
    row = SimpleNamespace(doors=[{"id": "d1", "spec": {"pipeline": _pipe({"lock": "multipoint"})}},
                                 {"id": "d2", "spec": {"pipeline": _pipe({"lock": "double_bore"})}}])
    old = [{"id": "d1", "label": "Front"}, {"id": "d2", "label": "Side"}, {"id": "gone", "label": "Removed"}]
    filled = _with_door_handles(old, row)
    assert filled[0]["handle"]["photo"] == "capri"
    assert filled[1]["handle"] is None and filled[2]["handle"] is None
    # A line priced with its handle keeps it, even an empty one.
    priced = [{"id": "d1", "handle": None}]
    assert _with_door_handles(priced, row) is priced
