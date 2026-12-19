"""The usual setup a new window starts from: the most common frame line, colours, glass and trim."""
from __future__ import annotations

import uuid
from pathlib import Path

from fastapi.testclient import TestClient

from db.models import CustomerEstimate, Estimate, Window
from db.init_db import init_db
from db.session import get_session, reset_engine
from services.usual_setup import MIN_WINDOWS, usual_setup


def _db(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path / 'usual.db'}")
    reset_engine()
    init_db()


def _unit(series: str, colour: str, glazing: dict, qty: int = 1, brickmould: bool = True, jamb: str | None = '5 1/2"') -> dict:
    accessories = ([{"kind": "brickmould", "name": '1" Brickmould (Classic)'}] if brickmould else []) + (
        [{"kind": "wood_jamb", "name": jamb, "finish": "primed"}] if jamb else [])
    return {"id": str(uuid.uuid4()), "location": "Room", "spec": {
        "type": "unit", "series": series, "width": 30, "height": 50, "qty": qty, "colour_ext": colour,
        "glazing": glazing, "accessories": accessories, "layout": {"op": "casement"}}}


def _estimate(session, windows: list[dict], deleted: bool = False) -> None:
    from datetime import datetime, timezone

    session.add(CustomerEstimate(id=uuid.uuid4(), status="draft", windows=windows, doors=[], commercial={},
                                 deleted_at=datetime.now(timezone.utc) if deleted else None))


TRIPLE = {"loe180": True, "triple": True, "gas": "90/5"}
I89 = {"loe180": True, "i89": True, "gas": "argon"}


def test_too_few_windows_start_from_the_good_package(tmp_path, monkeypatch):
    _db(tmp_path, monkeypatch)
    with get_session() as session:
        _estimate(session, [_unit("heritage_maximum", "black", TRIPLE, qty=3)])
        session.commit()
        answer = usual_setup(session)
    assert answer["fallback"] is True and answer["based_on"]["windows"] == 3
    assert answer["setup"]["unit_series"] == "classic"
    assert answer["setup"]["glazing"] == {"loe180": True, "i89": True, "triple": False, "gas": "argon"}
    assert answer["setup"]["brickmould"] is True and answer["setup"]["jamb_depth"] == '5 1/2"'
    assert usual_setup(None)["fallback"] is True


def test_the_most_common_setup_by_window_count(tmp_path, monkeypatch):
    _db(tmp_path, monkeypatch)
    with get_session() as session:
        # 15 Heritage Max triple, black, no brickmould; 8 Classic double + i89 in white; a deleted estimate ignored.
        _estimate(session, [_unit("heritage_maximum", "black", TRIPLE, qty=15, brickmould=False, jamb='6 1/4"')])
        _estimate(session, [_unit("classic", "white", I89, qty=4), _unit("classic", "white", I89, qty=4)])
        _estimate(session, [_unit("classic", "white", I89, qty=50)], deleted=True)
        # Imported history: no frame line, but colour, glass and trim count.
        est = Estimate(id=uuid.uuid4(), estimate_number="H-1")
        session.add(est)
        session.add(Window(id=uuid.uuid4(), estimate_id=est.id, quantity=6, color="Black", glass="Triple",
                           glass_layers=3, gas_fill="Argon/Krypton", brickmould=False, wood_jamb=True))
        session.commit()
        answer = usual_setup(session)
    assert answer["fallback"] is False
    assert answer["based_on"] == {"windows": 29, "estimates": 3}
    setup = answer["setup"]
    assert setup["unit_series"] == "heritage_maximum"  # 15 of the 23 built here; history has no frame line
    assert setup["colour_ext"] == "black" and setup["colour_int"] == "white"
    assert setup["glazing"] == {"loe180": True, "i89": False, "triple": True, "gas": "90/5"}
    assert setup["brickmould"] is False and setup["jamb_depth"] == '6 1/4"'
    assert answer["shares"]["glazing"] == round(21 / 29, 2)
    assert answer["summary"] == 'Heritage Maximum, black, triple, argon-krypton, no brickmould, 6 1/4" jamb'
    assert MIN_WINDOWS <= 29


def test_the_usual_setup_endpoint(tmp_path, monkeypatch):
    _db(tmp_path, monkeypatch)
    from api.main import app

    body = TestClient(app).get("/api/quotes/usual-setup").json()
    assert body["fallback"] is True and body["setup"]["unit_series"] == "classic"
    assert body["summary"].startswith('Classic 3 1/4"')
