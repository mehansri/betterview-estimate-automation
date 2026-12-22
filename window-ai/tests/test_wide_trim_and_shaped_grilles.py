"""Options priced from the book alone say so: wide brickmould, and grilles in a shaped window."""

import pytest

from services.windowcity.quote import price_quote

LOE = {"loe180": True, "gas": "argon"}


def _line(**extra) -> dict:
    return {"type": "window", "style": "HC-151", "width": 48, "height": 24, "colour_ext": "white", "glazing": LOE, **extra}


def _brickmould(name: str) -> tuple[float, list[str]]:
    line = price_quote({"lines": [_line(accessories=[{"kind": "brickmould", "name": name}])]})
    part = next(c for c in line["lines"][0]["components"] if "brickmould" in c["label"].lower())
    return float(part["label"].rsplit("@", 1)[1]), [str(w) for w in line["warnings"]]


@pytest.mark.parametrize(("name", "rate"), [
    ('1" brickmould (heritage)', 4.0), ('1" brickmould (classic)', 4.0),
    ('1 1/2" brickmould (heritage)', 5.0), ('2" brickmould (heritage)', 6.0), ('4" brickmould (heritage)', 8.0),
])
def test_brickmould_wider_than_an_inch_takes_the_books_rate(name, rate) -> None:
    charged, warnings = _brickmould(name)
    assert charged == rate
    assert any("not yet checked" in w for w in warnings) == (rate > 4)


def test_grilles_in_an_arch_carry_the_books_own_range() -> None:
    arch = _line(shape={"family": "architectural", "name": "half round"}, grilles={"style": "colonial", "colour": "white", "squares": 6})
    warning = next(str(w) for w in price_quote({"lines": [arch]})["warnings"] if "by pattern" in str(w))
    assert "$36 list by the square" in warning and "$60 to $450" in warning
    assert not any("by pattern" in str(w) for w in price_quote({"lines": [{**arch, "grilles": None}]})["warnings"])
