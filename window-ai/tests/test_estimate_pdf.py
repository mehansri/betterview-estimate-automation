"""The estimate PDF: what it says before and after signing, its payments and its dates."""
import copy
import io
import re

import pytest

from services import payment_schedule
from services.customer_estimates import apply_tier_checked
from services.descriptions import window_description
from services.estimate_documents import _long_date, product_title, render_pdf, shared_spec_rows, window_cards


def _text(view, **options) -> str:
    from pypdf import PdfReader

    pages = PdfReader(io.BytesIO(render_pdf(view, **options))).pages
    return re.sub(r"\s+", " ", " ".join(page.extract_text() for page in pages))


SCHEDULE = [{"trigger": "deposit", "percentage": 35}, {"trigger": "completion", "percentage": 65}]


def _view(**changes):
    def line(number, room):
        return {"id": str(number), "location": room, "qty": 1, "unit_price": 1000.0, "line_total": 1000.0, "energy": "ER 33",
                "description": 'Classic casement window - 30 x 60 in - Exterior colour: white - LoE 180 - Argon gas'}

    tiers = [
        {"id": "a", "name": "Option A", "description": "Classic, double glass", "subtotal": 2000.0, "hst": 260.0, "total": 2260.0},
        {"id": "b", "name": "Option B", "description": "Heritage, triple glass", "subtotal": 3000.0, "hst": 390.0, "total": 3390.0},
    ]
    view = {
        "estimate_number": "BV-EST-2026-0042", "status": "finalized", "revision_number": 2, "customer_name": "Sample Customer",
        "estimate_date": "2026-12-16", "valid_until": "2027-01-15", "terms": "As quoted.", "notes": "",
        "sections": {"windows": {"lines": [line(1, "Kitchen"), line(2, "Den")], "subtotal": 2000.0}},
        "totals": {"subtotal": 2000.0, "hst": 260.0, "total": 2260.0, "tax_label": "HST", "tax_lines": [{"label": "HST (13%)", "amount": 260.0}]},
        "tiers": tiers, "quoted_tier": "a", "deposit": 0, "company": {"name": "Better View Solutions Inc."},
        "document": {"gst_number": "809807191", "general_notes": ["Labour warranty: 15 years."], "payment_schedule": SCHEDULE,
                     "payment_terms": payment_schedule.terms_lines(SCHEDULE), "collections": []},
    }
    view.update(changes)
    return view


def test_options_show_their_prices_and_what_each_payment_comes_to():
    text = _text(_view())
    assert "Choose your option" in text and "TICK THE OPTION YOU CHOOSE" in text
    assert "Tax included ($2,000.00 + $260.00 HST)" in text and "$3,390.00" in text
    assert "Option A summary" in text  # the price listed is option A's
    for amount in ("$791.00", "$1,469.00", "$1,186.50", "$2,203.50"):  # 35% and 65% of each option
        assert amount in text
    assert "CLIENT SIGNATURE" in text and "SALES REP SIGNATURE" in text
    assert "December 16, 2026" in text and "2026-12-16" not in text
    assert "Page 1 of" in text and "BV-EST-2026-0042 · Rev 2" in text


def test_a_signed_copy_has_only_what_was_chosen():
    accepted = {"name": "Sample Customer", "accepted_at": "2026-12-17T01:30:00+00:00", "tier_name": "Option B", "total": 3390.0}
    view = _view(status="accepted", accepted=accepted, totals={"subtotal": 3000.0, "hst": 390.0, "total": 3390.0})
    view["tiers"][1]["customer_note"] = "Den stays in the original collection."
    text = _text(view)
    assert "Den stays in the original collection." in text
    assert "Accepted by Sample Customer on December 16, 2026" in text  # 8:30 in the evening in Toronto
    assert "Option B: Heritage, triple glass" in text and "Option B summary" in text and "$1,186.50" in text
    for gone in ("Choose your", "TICK THE OPTION", "Option A", "$2,260.00", "option Option", "SALES REP SIGNATURE"):
        assert gone not in text


def test_dates_are_the_day_in_toronto():
    assert _long_date("2026-07-05") == "July 5, 2026"
    assert _long_date("2026-07-06T03:30:00+00:00") == "July 5, 2026"  # daylight time, four hours behind
    assert _long_date("2026-12-06T04:30:00Z") == "December 5, 2026"  # standard time, five hours behind
    assert _long_date("2026-12-06T05:30:00Z") == "December 6, 2026"
    assert _long_date("") == "" and _long_date("soon") == "soon"


def test_payment_amounts_add_up_to_the_total():
    three = [{"trigger": "deposit", "percentage": 33.3}, {"trigger": "delivery", "percentage": 33.3}, {"trigger": "completion", "percentage": 33.4}]
    rows = payment_schedule.amounts(three, 100.01)
    assert [(row["percent"], row["label"]) for row in rows] == [("33.3%", "at signing"), ("33.3%", "at delivery"), ("33.4%", "at completion")]
    assert round(sum(row["amount"] for row in rows), 2) == 100.01
    assert [row["amount"] for row in payment_schedule.amounts(SCHEDULE, 1000, 500)] == [500, 500]  # a set deposit
    assert payment_schedule.amounts([], 1000) == [] and payment_schedule.amounts(SCHEDULE, 0) == []


@pytest.mark.parametrize("schedule", [SCHEDULE, [{"trigger": "deposit", "percentage": 30}, {"trigger": "delivery", "percentage": 40},
                                                  {"trigger": "completion", "percentage": 30}], None])
@pytest.mark.parametrize("count", [1, 2, 5, 14, 40])
def test_any_number_of_windows_options_and_payments_renders(schedule, count):
    view = _view()
    lines = view["sections"]["windows"]["lines"]
    view["sections"]["windows"]["lines"] = [{**copy.deepcopy(lines[i % 2]), "location": f"Unit {i % 4} - Room {i}"} for i in range(count)]
    view["tiers"] = [{**view["tiers"][i % 2], "id": str(i), "name": f"Option {i + 1}", "total": 123456.78} for i in range(min(count, 7))]
    view["document"]["payment_schedule"] = schedule
    text = _text(view)
    assert text.count("Unit 0 - Room 0") >= 1 and f"Room {count - 1}" in text


def test_the_size_every_window_has_is_not_under_glass():
    rows = dict(shared_spec_rows(["Classic casement", "30 x 60 in", "Casement (left) | Fixed", "Exterior colour: white", "LoE 180", "Argon gas"]))
    assert rows["Size"] == "30 x 60 in" and rows["Layout"] == "Casement (left) | Fixed"
    assert rows["Glass & options"] == "Classic casement · LoE 180 · Argon gas"


def test_a_few_short_windows_are_cards_and_the_rest_one_a_row():
    """The same cases as windowCards() in frontend/lib/__tests__/windowSpecs.test.ts."""
    assert window_cards(["Casement", "Awning"])
    assert not window_cards(["Casement"]) and not window_cards(["Casement"] * 13) and not window_cards(["Casement", "x" * 91])


def test_the_title_says_what_the_estimate_is_for():
    window, patio = {"description": "Casement window", "qty": 1}, {"description": "Sliding patio door - 6 ft", "qty": 1}

    def title(lines, doors=()):
        return product_title({"sections": {"windows": {"lines": lines}, "doors": {"openings": list(doors)}}})

    assert title([window]) == "Your new window" and title([{**window, "qty": 2}, patio]) == "Your new windows and patio door"
    assert title([window, window, patio], [{"location": "Front entry"}]) == "Your new windows, patio door and front door"
    assert title([], [{"location": "Side"}, {"location": "Garage"}]) == "Your new doors" and title([]) == "Your estimate"


def test_an_option_rewrites_the_description_of_the_windows_it_changes():
    """Signed, the order would otherwise name the glass quoted and the glass bought."""
    spec = {"type": "window", "series": "classic", "style": "WC-100", "width": 24, "height": 36, "colour_ext": "white",
            "glazing": {"loe180": True, "gas": "argon"}}
    line = {"id": "1", "location": "Den", "spec": spec, "description": window_description({"spec": spec})}
    tier = {"id": "t", "window_overrides": {"glazing": {"loe180": True, "triple": True, "gas": "90/5"}}}
    changed, report = apply_tier_checked([line], tier)
    assert report["applied_lines"] == 1
    assert "Triple pane" in changed[0]["description"] and "argon" not in changed[0]["description"].lower()
    assert window_description(changed[0]) == window_description({"spec": changed[0]["spec"]})  # said once
    own_words, _ = apply_tier_checked([{**line, "description": "Den window by the stairs"}], tier)
    assert own_words[0]["description"] == "Den window by the stairs"
