"""Window City "Order Checklist" PDF -> estimate window lines, no LLM.

The checklist PDF has real text. Each item starts with ``<item#> <qty> <room>``
followed by its configuration line (``C1- Casement (left) SINGLE FRAME cl``,
``F1 - Fixed ...``, ``C2 - Casement (left)+Casement (right) clcr``,
``Patio Door 5 ft XO5``). Mulled units list their sections as separate items
(``18.1``, ``18.2``) anywhere in the document; those become the children of
the parent's ``cols`` layout and are not lines of their own.

Hinges, like the order's drawings, are as viewed from outside.

Output is the ``windows[]`` shape /api/customer-estimates accepts:
``{"location", "description", "spec", "details"}``.
"""
from __future__ import annotations

import io
import re
from dataclasses import dataclass, field
from typing import Any

from . import layout

# Window City style code -> (series, operation). Units carry the series and an
# op per section; the layout resolves the code back.
STYLE_OPS: dict[str, tuple[str, str]] = {
    code: (series, op)
    for series, entry in layout.SERIES.items()
    for op, code in entry["styles"].items()
}
# Sliders that are a style of the Classic series rather than its default: the
# WC-300 and the lift-outs (WC-325 single, WC-350 double). They keep their code
# as a style override on the section.
STYLE_OVERRIDES: dict[str, tuple[str, str]] = {
    code: ("classic", op) for code, op in layout.STYLE_OPERATIONS.items()
    if code in ("WC-300", "WC-325", "WC-350")
}

ITEM_HEADER = re.compile(r"^(\d+(?:\.\d+)?)\s+(\d+)\s+(\S.*?)\s*$")
# "VS1 or VSL1 - Single Slider ..." and "VFS1 / VFSL1 - Fixed over ..." name the
# left-hand variant too (order 125400937).
CONFIG_LINE = re.compile(r"^(?:[A-Z]{1,3}\d+(?:\s*(?:or|/)\s*[A-Z]{1,5}\d+)?\s*-|Patio Door\b|\d Panel\b|Fix over Patio Door\b|Fixed (?:Sidelite|Transom)\b)")
FRAME_SIZE = re.compile(r"Frame Size W:\s*([\d.]+)\s*x\s*H:\s*([\d.]+)")
DIVISION = re.compile(r"^Division\s+([\d.:\s]+?)\s*inch", re.M)
# Half the steel joint between a sliding door and the transom above it
# (config engine.patio.transom_joint_in / 2; the tests hold the two together).
TRANSOM_JOINT_HALF_IN = 0.5162
STYLE_CODE = re.compile(r"\b((?:WC|HC)-\d{3})\b")
COLOUR = re.compile(r"Color:\s*outside:\s*(.+?)\s*/\s*inside:\s*(.+?)\s*(?:\b[a-z]{1,3})?\s*$", re.M)
HINGE = re.compile(r"^(left|right|top)\s+hinge\b", re.M)
WOOD_JAMB = re.compile(r"-wood jamb\s+([\d.]+)''\s*,\s*color:\s*([A-Za-z]+)")
BRICKMOULD = re.compile(r"\b(Classic|Heritage)\s+BM\s*-\s*([\d /]+?)\s*inch", re.I)
VENT_LATCHES = re.compile(r"^-\s*vent latches\b", re.I | re.M)
# "Vertical PVC Mullion with Steel Reinforcement , 2'' , Vreinf1"; not the
# "Sash With Steel Reinforcement" casements carry.
STEEL_MULLION = re.compile(r"\b(Vertical|Horizontal) PVC Mullion with Steel Reinforcement\b", re.I)
SCREEN = re.compile(r"-\s*Full Screen\s*,?\s*Color:\s*([^,]+),\s*Mesh Color\s*:\s*(\S+)")
SPACER = re.compile(r"^-(.+?)\s+Spacer\b", re.M)
PATIO = re.compile(r"Patio Door\s+(\d+)\s*ft\s+(OXXO|XOOX|OXO|XOX|XO|OX)\d*", re.I)
CUSTOM_PATIO = re.compile(r"Patio Door\b.*non[- ]standard.*?\b(OXXO|XO|OX)-", re.I)
PATIO_LITE = re.compile(r"Fixed (Sidelite|Transom) \(WC-55[01]\)", re.I)
# The sealed unit, outside pane first: 1" Low E 180 4 mm / Laminated Clear 6 mm
SEALED_UNIT = re.compile(r'^\d[\d /]*"\s*.*?(\d+)\s*mm\*?\s*/\s*.*?\d+\s*mm', re.M)
# Glass lines that change the price, and the tint each one is.
TINT_LINES = (("frosted", r"frosted"), ("grey", r"gr[ea]y"), ("glue_chip", r"glue\s*chip"),
              ("sandblasted", r"sand\s*blast"), ("delta", r"delta"), ("bronze", r"bronze"),
              ("black_painted", r"black glass"))
# Charges the importer reads but the engine has no confirmed price for
# (painted grilles, "custom painted SDL interior").
UNPRICED = (("custom paint", r"^-\s*custom painted (?!(?:exterior|interior|brickmould)\b)"),)
# Custom paint the engine prices: "-custom painted Exterior custcolex".
PAINT_LINES = (("custom_paint_exterior", re.compile(r"^-\s*custom painted exterior\b", re.I | re.M)),
               ("custom_paint_interior", re.compile(r"^-\s*custom painted interior\b", re.I | re.M)),
               ("custom_paint_brickmould", re.compile(r"^-\s*custom painted brickmould\b", re.I | re.M)))
# "-vinyl jamb _vjamb" / "depth 4.50'' color White,17.67 ft., *Prof#1 : EP112"
VINYL_JAMB = re.compile(r"^-\s*vinyl jamb\b.*\n\s*depth\s+([\d.]+)''", re.I | re.M)
VINYL_JAMB_ROWS = {1.25: '1 1/4" PVC jamb', 2.5: '2 1/2" PVC jamb', 3.375: '3 3/8" PVC jamb',
                   4.5: '4 1/2" PVC jamb'}
# Sections per row, top down: "4 Panel [1/3]", or unbracketed "4 Panel 1/2/1"
# (125401068) and "5 Panel 2/1/2" (125400849).
PANEL_UNIT = re.compile(r"^\d Panel (?:\[([\d/]+)\]|(\d+(?:/\d+)+)\b)")
PANEL_DIVISION = re.compile(r"Div\.(horizont|vertical)\s*\.?\s*([\d.:]+)")
SHAPE_CHARGE = re.compile(r"^-\s*shape charge\s*#\s*(\d+)", re.I | re.M)
# Window City's own shape numbers (not the book's) whose charges were read in
# Cantor -> the book shape that carries the same charges.
SHAPE_NUMBERS = {1: ("architectural", "round"), 3: ("architectural", "quarter round"),
                 4: ("architectural", "gothic"), 5: ("architectural", "half round"),
                 12: ("architectural", "extended half round"), 17: ("polygon", "pentagon"),
                 18: ("architectural", "extended quarter round"),
                 # Read on HC-151 TEST rows 2026-12-17: 09 octagon 300, 11 right-angle
                 # triangle 250, 15_H trapezoid 275, shape 19 250 (the oval, 02, bills
                 # under #19 on past orders too). Frame charges only; trim charges are
                 # the book row's.
                 9: ("polygon", "octagon"), 11: ("polygon", "90˚ triangle"),
                 15: ("polygon", "trapezoid"), 19: ("polygon", "triangle")}
SECTION_NAME = re.compile(r"(Casement|Fixed|Awning|Slider|Picture)\s*(?:\((left|right)\))?", re.I)

# Configuration-line words -> layout op (mulled units with no section items).
NAMED_OPS = {"casement": "casement", "fixed": "fixed", "picture": "fixed", "awning": "awning",
             "slider": "single_slider"}


class OrderChecklistError(ValueError):
    """The document is not a Window City order checklist this parser can read."""


@dataclass
class Item:
    number: str
    qty: int
    room: str
    lines: list[str] = field(default_factory=list)

    @property
    def text(self) -> str:
        return "\n".join(self.lines)

    @property
    def parent(self) -> str | None:
        return self.number.split(".")[0] if "." in self.number else None

    @property
    def config(self) -> str:
        return self.lines[0] if self.lines else ""


def pdf_text(content: bytes) -> str:
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(content))
    return "\n".join(page.extract_text() or "" for page in reader.pages)


def _fraction(value: float) -> str:
    """6.25 -> '6 1/4', 4.5 -> '4 1/2', 9 -> '9' (sixteenths)."""
    whole = int(value)
    sixteenths = round((value - whole) * 16)
    if sixteenths == 16:
        whole, sixteenths = whole + 1, 0
    if not sixteenths:
        return str(whole)
    num, den = sixteenths, 16
    while num % 2 == 0:
        num, den = num // 2, den // 2
    return f"{whole} {num}/{den}" if whole else f"{num}/{den}"


def _number(value: str) -> float | int:
    number = float(value)
    return int(number) if number.is_integer() else round(number, 4)


def split_items(text: str) -> tuple[dict[str, Any], list[Item]]:
    """Order header facts and the items in document order."""
    rows = [row.rstrip() for row in text.replace("\r", "").split("\n")]
    header: dict[str, Any] = {}
    for row in rows[:40]:
        if not header.get("order_number") and re.fullmatch(r"\d{9}", row.strip()):
            header["order_number"] = row.strip()
        m = re.match(r"Client information:\s*(.*)", row)
        if m:
            header["client"] = m.group(1).strip()
    if "Order Checklist" not in text:
        raise OrderChecklistError("This PDF is not a Window City order checklist.")

    items: list[Item] = []
    current: Item | None = None
    for index, row in enumerate(rows):
        stripped = row.strip()
        m = ITEM_HEADER.match(stripped)
        following = next((r.strip() for r in rows[index + 1:index + 3] if r.strip()), "")
        if m and CONFIG_LINE.match(following):
            current = Item(m.group(1), int(m.group(2)), m.group(3))
            items.append(current)
            continue
        if m and CONFIG_LINE.match(m.group(3)):
            # No room name: the configuration shares the item line
            # ("1 8 F1 - Fixed SINGLE FRAME p", order 125401082).
            current = Item(m.group(1), int(m.group(2)), "", [m.group(3)])
            items.append(current)
            continue
        if "Total Qty" in stripped:
            current = None
            continue
        if current is not None and stripped:
            current.lines.append(stripped)
    if not items:
        raise OrderChecklistError("No order items were found in this PDF.")
    return header, items


def _colours(text: str) -> tuple[str, str]:
    m = COLOUR.search(text)
    if not m:
        return "white", "white"
    # Cantor also spells it "Sandlewood" (125400658).
    fix = {"sandlewood": "sandalwood"}
    outside, inside = m.group(1).strip().lower(), m.group(2).strip().lower()
    return fix.get(outside, outside), fix.get(inside, inside)


TWO_SASH_OPS = ("single_hung", "double_hung", "single_slider", "double_slider")


def _tint_on_one_sash(text: str, tint: str) -> bool:
    """A hung window or slider whose sashes differ lists each sash's glass, so
    two 'Glazing Option' lines with one tint line mean one tinted sash
    (125401063 item 1: LoE on both, frosted inside on one)."""
    words = dict(TINT_LINES).get(tint, re.escape(tint))
    sashes = len(re.findall(r"^-\s*glazing option\b", text, re.I | re.M))
    tinted = len(re.findall(rf"^-\s*{words}", text, re.I | re.M))
    return sashes >= 2 and 0 < tinted < sashes


def _glazing(text: str) -> dict[str, Any]:
    lowered = text.lower()
    # "Low E 180", "Low E180" and "LowE 180  Neat Glass" (order 125400662) all name LoE 180.
    loe = re.search(r"low\s*e\s*(180|272|366)", lowered)
    glazing: dict[str, Any] = {"loe180": bool(loe)}
    if loe and loe.group(1) != "180" and not re.search(r"low\s*e\s*180", lowered):
        glazing["coating"] = f"loe{loe.group(1)}"
    elif loe and re.search(r"\bneat\b", lowered):
        # LoE 180 Neat nets the same as plain LoE 180 on double glass but more
        # on a triple (1.99 against 1.54 a sqft), so it is kept apart.
        glazing["coating"] = "neat"
    if "i89" in lowered:
        glazing["i89"] = True
    if re.search(r"^-\s*laminated\b", lowered, re.M):
        glazing["laminated"] = True
    tint = next((name for name, words in TINT_LINES if re.search(rf"^-\s*{words}", lowered, re.M)), None)
    if tint:
        glazing.update(frost_tint=True, tint=tint)
        if tint == "black_painted" and not re.search(r"^-\s*dummy window\b", lowered, re.M):
            # The 50.00 dummy-window charge is its own order line; black glass
            # on a shaped top without it is not charged (125401006 item 8.4).
            glazing["black_glass_only"] = True
    unit = SEALED_UNIT.search(text)
    if unit and int(unit.group(1)) >= 4:
        glazing["thickness_mm"] = int(unit.group(1))
    if "triple pane" in lowered:
        glazing["triple"] = True
    gas = re.search(r"gas option\s*-\s*(.+?)\s+gas filled", lowered)
    if gas:
        mix = gas.group(1)
        argon = re.search(r"(\d+)%\s*argon", mix)
        krypton = re.search(r"(\d+)%\s*krypton", mix)
        if argon and krypton:
            glazing["gas"] = f"{argon.group(1)}/{krypton.group(1)}"
        elif krypton or "krypton" in mix:
            glazing["gas"] = "krypton"
        else:
            glazing["gas"] = "argon"
    else:
        glazing["gas"] = "argon"
    return glazing


def _tempered(text: str, warnings: list[str], tag: str) -> int:
    """Sides of a window tempered, from "Tempered interior pane" / "exterior pane"
    or the glass construction ("-glass constr. Tempered//Tempered glass").

    Patio doors are always tempered and never come through here.
    """
    lowered = text.lower()
    if "tempered" not in lowered:
        return 0
    sides = len(set(re.findall(r"tempered\s+(interior|middle|exterior)\s+pane", lowered)))
    construction = re.search(r"glass constr\.(.{0,80})", lowered, re.S)
    if construction:
        sides = max(sides, len(re.findall(r"tempered", construction.group(1).split("\n-")[0])))
    sides = min(sides, 3 if "triple pane" in lowered else 2)
    if not sides:
        warnings.append(f"Item {tag}: the order mentions tempered glass; choose one or both sides by hand")
    return sides


def _shape(text: str, warnings: list[str], tag: str) -> dict[str, str] | None:
    charge = SHAPE_CHARGE.search(text)
    if not charge:
        return None
    # A plain half round is charged as one even when its charge is numbered 12 (125401186-24).
    half_round = re.search(r"^Shape:\s*05\b(?!_)", text, re.M)
    known = SHAPE_NUMBERS.get(5 if half_round else int(charge.group(1)))
    if not known:
        warnings.append(f"Item {tag}: Window City shape #{charge.group(1)} has no confirmed price; "
                        "add the shape charge by hand")
        return None
    return {"family": known[0], "name": known[1]}


def _paint(text: str, keys: tuple[str, ...] = tuple(k for k, _ in PAINT_LINES)) -> dict[str, bool]:
    """The custom paint lines in ``text``, as spec flags."""
    return {key: True for key, pattern in PAINT_LINES if key in keys and pattern.search(text)}


def _unpriced(text: str, warnings: list[str], tag: str) -> None:
    """Warn about charges left for a hand entry."""
    found = [name for name, pattern in UNPRICED if re.search(pattern, text, re.I | re.M)]
    if found:
        warnings.append(f"Item {tag}: the order has {' and '.join(found)}; not priced here, add it by hand")


def _accessories(text: str, *, patio: bool, warnings: list[str], tag: str) -> list[dict[str, Any]]:
    accessories: list[dict[str, Any]] = []
    if re.search(r"-brickmould\b", text):
        bm = BRICKMOULD.search(text)
        if patio:
            accessories.append({"kind": "brickmould", "name": "Brickmould EP326 installed",
                                **({"width_in": 0.01} if "EP326-0" in text else {})})
        elif bm:
            size = bm.group(2).strip()
            # "Classic BM - 0 inch, EP326-0" (order 125401101) is the 1" Classic
            # profile flush with the frame: the same rate, and only enough width to
            # push a whole even inch up to the next one (order 125401102).
            flush = size == "0" and "EP326" in text
            accessories.append({"kind": "brickmould",
                                "name": f'{"1" if flush else size}" brickmould ({bm.group(1).lower()})',
                                **({"width_in": 0.01} if flush else {})})
        else:
            warnings.append(f"Item {tag}: brickmould type not recognised; add it by hand")
    jamb = WOOD_JAMB.search(text)
    if jamb:
        depth = float(jamb.group(1))
        finish = "primed" if jamb.group(2).lower().startswith("primed") else "unfinished"
        accessories.append({"kind": "wood_jamb", "name": f'{_fraction(depth)}"', "depth_in": _number(jamb.group(1)),
                            "finish": finish})
    if vinyl := VINYL_JAMB.search(text):
        depth = float(vinyl.group(1))
        row = next((name for size, name in VINYL_JAMB_ROWS.items() if abs(size - depth) < 0.01), None)
        if patio:
            warnings.append(f"Item {tag}: a vinyl jamb on a patio door is not priced here; add it by hand")
        elif row is None:
            warnings.append(f"Item {tag}: a {_fraction(depth)}\" vinyl jamb has no stock price; add it by hand")
        else:
            # Cantor bills EP112 at the book's 4 1/2" rate, 6.00/lf (125401056).
            accessories.append({"kind": "pvc_jamb", "name": row})
    elif re.search(r"^-\s*vinyl jamb\b", text, re.I | re.M):
        warnings.append(f"Item {tag}: vinyl jamb depth not readable; add it by hand")
    if re.search(r"-\s*nailing flange\b", text, re.I):
        # "-nailing flange , lenght 23 ft. nail_flang" (order 125401151)
        accessories.append({"kind": "misc", "name": "Nailing Flange"})
    if re.search(r'^-\s*3/4"\s*drywall return\b', text, re.I | re.M):
        accessories.append({"kind": "misc", "name": "Drywall or Wood Return"})
    casing = re.search(r'^-\s*(\d \d/\d)"?\s*vinyl casing\b.*?(?:length\s+([\d.]+)\s*ft)?', text, re.I | re.M)
    if casing:
        accessories.append({"kind": "pvc_casing", "name": f'{casing.group(1)}" PVC Casing'})
        if re.search(r"^-\s*rosette", text, re.I | re.M):
            accessories.append({"kind": "pvc_casing", "name": f'{casing.group(1)}" circle rosette PVC', "qty": 2})
    return accessories


def _details(item: Item, *, notes: list[str]) -> dict[str, Any]:
    text = item.text
    details: dict[str, Any] = {"tag": item.number}
    screen = SCREEN.search(text)
    details["screen"] = ({"frame_colour": screen.group(1).strip().lower(), "mesh_colour": screen.group(2).strip().lower()}
                         if screen else None)
    hardware = []
    if re.search(r"fold away handle", text, re.I):
        m = re.search(r"-fold away handle\s*,\s*(\w+)", text, re.I)
        hardware.append(f"Fold-away handle{', ' + m.group(1).lower() if m else ''}")
    m = re.search(r"^(Twin Point .+?)$", text, re.M)
    if m:
        hardware.append(m.group(1).strip())
    if hardware:
        details["hardware"] = "; ".join(hardware)
    spacer = SPACER.search(text)
    if spacer:
        details["spacer"] = spacer.group(1).strip()
    jamb = WOOD_JAMB.search(text)
    if jamb:
        details["jamb_finish"] = "primed" if jamb.group(2).lower().startswith("primed") else "unfinished"
    if notes:
        details["notes"] = "; ".join(notes)
    return details


GRILLE_FIELD = re.compile(r"-grill\s+field#\s*\d+\s*,\s*type\s+(.+?)\s+Grill\s*,\s*Color-\s*(\w+)", re.I)
GRILLE_GRID = re.compile(r"\b(\d+)\s+by\s+(\d+)\s+grid\b", re.I)
GRILLE_COLOURS = {"white": "white", "ww": "white", "black": "black", "jj": "black", "jw": "two-tone"}


def _grilles(text: str, warnings: list[str], tag: str) -> dict[str, Any] | None:
    """'-grill field# 1, type Colonial Grill, Color- black' + '2 by 2 grid' -> 4 squares."""
    field_match = GRILLE_FIELD.search(text)
    if not field_match:
        return None
    kind, colour = field_match.group(1).lower(), field_match.group(2).lower()
    grids = GRILLE_GRID.findall(text)
    squares = sum(int(a) * int(b) for a, b in grids)
    if not squares and "prairie" in kind:
        grids, squares = [("3", "3")], 9  # a bar near each edge makes nine panes
    if not squares:
        warnings.append(f"Item {tag}: grilles without a readable grid; add them by hand")
        return None
    if "simulated" in kind:
        # EP236 is the 3/4" bar, which Window City also puts on Classic windows.
        narrow = re.search(r'\bHC-\d{3}|EP236|3/4"\s*simulated', text)
        style = "sdl heritage" if narrow else "sdl classic"
    elif "two-tone" in kind or "two tone" in kind:
        style, colour = "colonial", "two-tone"
    else:
        style = "georgian" if "georgian" in kind else "pencil" if "pencil" in kind else "colonial"
    grille: dict[str, Any] = {"style": style, "colour": GRILLE_COLOURS.get(colour, colour), "squares": squares}
    if len(grids) == 1:
        grille.update(across=int(grids[0][0]), down=int(grids[0][1]))
    return grille


def _leaf_from_section(item: Item, warnings: list[str]) -> dict[str, Any]:
    code = STYLE_CODE.search(item.text)
    override = STYLE_OVERRIDES.get(code.group(1)) if code else None
    op = (override or STYLE_OPS.get(code.group(1), (None, None)))[1] if code else None
    if op is None:
        op = _ops_from_config(item.config)[0]["op"]
    leaf: dict[str, Any] = {"op": op}
    if override:
        leaf["style"] = code.group(1)
    if VENT_LATCHES.search(item.text):
        leaf["vent_latches"] = True
    grilles = _grilles(item.text, warnings, item.number)
    if grilles:
        leaf["grilles"] = grilles
    hinge = HINGE.search(item.text)
    if op in ("casement", "single_slider") and hinge:
        leaf["hinge"] = hinge.group(1)
    elif op == "awning":
        leaf["hinge"] = "top"
    elif op == "casement":
        warnings.append(f"Item {item.number}: casement hinge side not found")
    return leaf


def _ops_from_config(config: str) -> list[dict[str, Any]]:
    """'C4 - Casement (left)+Fixed clp' -> [casement left, fixed]."""
    body = re.sub(r"^[A-Z]{1,3}\d+(?:\s*(?:or|/)\s*[A-Z]{1,5}\d+)?\s*-\s*", "", config)
    leaves = []
    for part in body.split("+"):
        m = SECTION_NAME.search(part)
        if not m:
            continue
        op = NAMED_OPS[m.group(1).lower()]
        leaf: dict[str, Any] = {"op": op}
        if m.group(2):
            leaf["hinge"] = m.group(2).lower()
        elif op == "awning":
            leaf["hinge"] = "top"
        leaves.append(leaf)
    return leaves


def _grid_by_size(sizes: list[tuple[float, float]], divisions: dict[str, list[float]],
                  n_rows: int, n_cols: int) -> list[list[int]] | None:
    """The sections of a rows x cols grid, placed by their frame sizes.

    Cantor numbers sections down its division tree, not row by row: a 3x3 is
    the top row first, then column by column (125401117 item 5: 5.4 is the
    middle-left casement, 5.5 the bottom-left fixed, 5.6 the middle centre).
    Each section takes the first free cell, row by row, that its frame fits:
    the frame is the cell's nominal size less up to two joints. Returns None
    when the divisions are not both printed or a section fits no cell."""
    widths, heights = divisions.get("horizont", []), divisions.get("vertical", [])
    if len(widths) != n_cols or len(heights) != n_rows or len(sizes) != n_rows * n_cols:
        return None

    def fits(nominal: float, frame: float) -> bool:
        # A plain coupler takes 0.025" a side, a 1" steel mullion 0.5162".
        return -0.05 <= nominal - frame <= 1.1

    for row_heights in (heights, heights[::-1]):
        grid: list[list[int | None]] = [[None] * n_cols for _ in range(n_rows)]
        for i, (w, h) in enumerate(sizes):
            cell = next(((r, c) for r in range(n_rows) for c in range(n_cols)
                         if grid[r][c] is None and fits(widths[c], w) and fits(row_heights[r], h)), None)
            if cell is None:
                break
            grid[cell[0]][cell[1]] = i
        else:
            return [[i for i in row if i is not None] for row in grid]
    return None


def _panel_tree(item: Item, sections: list[Item], leaves: list[dict[str, Any]]) -> dict[str, Any] | None:
    """The layout of a unit in rows: a "4 Panel [1/3]" names how many sections each
    row has; a "Fixed over Awning (2)" with both divisions printed is read from
    how many section widths fill the frame."""
    unit = PANEL_UNIT.match(item.config)
    frame = FRAME_SIZE.search(item.text)
    divided = {kind for kind, _ in PANEL_DIVISION.findall(item.text)}
    if not frame or not (unit or divided == {"horizont", "vertical"}) or len(sections) != len(leaves):
        return None
    total_w = float(frame.group(1))

    def fills(row: list[int]) -> bool:
        # Every steel joint takes a little over an inch off the sections beside it.
        return abs(sum(sizes[i][0] for i in row) - total_w) < 0.5 + 1.04 * (len(row) - 1)

    sizes = []
    for section in sections:
        found = FRAME_SIZE.search(section.text)
        if not found:
            return None
        sizes.append((float(found.group(1)), float(found.group(2))))
    if unit:
        per_row = [int(n) for n in (unit.group(1) or unit.group(2)).split("/")]
    else:
        per_row, row = [], []
        for i in range(len(sizes)):
            row.append(i)
            if fills(row):
                per_row.append(len(row))
                row = []
        if row or len(per_row) < 2 or max(per_row) < 2:
            return None
    if sum(per_row) != len(leaves):
        return None
    # Sections are numbered from either end; the row widths say which.
    for flip in (False, True):
        counts = per_row[::-1] if flip else per_row
        rows, start = [], 0
        for count in counts:
            rows.append(list(range(start, start + count)))
            start += count
        if all(fills(row) for row in rows):
            break
    else:
        return None
    if flip:
        rows.reverse()
    divisions = {kind: [float(n) for n in values.strip(":").split(":")]
                 for kind, values in PANEL_DIVISION.findall(item.text)}
    if len(set(per_row)) == 1 and len(per_row) > 1:
        rows = _grid_by_size(sizes, divisions, len(per_row), per_row[0]) or rows
    # A unit one section wide or one high prints a plain "Division 53:106:53".
    # Those are nominal sizes; the frames printed per section are already less
    # each joint (52.48/104.97/52.48 with steel between, 125401072 item 18).
    plain = DIVISION.search(item.text)
    if plain and not divisions:
        parts = [float(p) for p in plain.group(1).split(":") if p.strip()]
        if len(rows) > 1 and all(len(row) == 1 for row in rows) and len(parts) == len(rows):
            divisions["vertical"] = parts
        elif len(rows) == 1 and len(parts) == len(rows[0]):
            divisions["horizont"] = parts

    def nominal(size: float, options: list[float]) -> float:
        return min(options, key=lambda o: abs(o - size)) if options else size + 0.025

    children = []
    for row in rows:
        cells = [leaves[i] for i in row]
        widths = [_number(str(round(nominal(sizes[i][0], divisions.get("horizont", [])), 4))) for i in row]
        children.append(cells[0] if len(cells) == 1 else
                        {"split": "cols", "sizes": [*widths[:-1], "*"], "children": cells})
    heights = [_number(str(round(nominal(sizes[row[0]][1], divisions.get("vertical", [])), 4))) for row in rows]
    return {"split": "rows", "sizes": [*heights[:-1], "*"], "children": children}


def _window_line(item: Item, sections: list[Item], warnings: list[str]) -> dict[str, Any]:
    text = item.text
    size = FRAME_SIZE.search(text)
    if not size:
        raise OrderChecklistError(f"Item {item.number}: no frame size")
    width, height = _number(size.group(1)), _number(size.group(2))
    if re.match(r"^\d+ Panel\b.*\(", item.config):
        # "3 Panel [1/(1/1)]", "5 Panel (1/1)+1+(1/1)": a stack inside a row
        # (4 of ~400 multi-panel units, 2023-2026). Better left out than mispriced.
        raise OrderChecklistError(f"Item {item.number}: '{item.config}' has panels stacked inside a "
                                  "column; the importer can't lay that out yet — add it by hand")
    code = STYLE_CODE.search(text)
    mulled = "mulled units" in text.lower() or bool(sections)
    series = None
    known = {**STYLE_OPS, **STYLE_OVERRIDES}
    if code and code.group(1) in known:
        series = known[code.group(1)][0]
    if series is None:
        for section in sections:
            sc = STYLE_CODE.search(section.text)
            if sc and sc.group(1) in known:
                series = known[sc.group(1)][0]
                break
    if series is None:
        series = "heritage" if re.search(r"heritage", text, re.I) else layout.DEFAULT_SERIES
        if not mulled:
            warnings.append(f"Item {item.number}: style {code.group(1) if code else 'code'} not recognised; "
                            f"priced as {series} — check it")

    notes: list[str] = []
    if mulled:
        children = []
        # The unit carries the first section's glass; a section ordered with
        # other glass says only what is different.
        glasses = [_glazing(section.text) for section in sorted(sections, key=lambda s: float(s.number))]
        for section, glass in zip(sorted(sections, key=lambda s: float(s.number)), glasses):
            leaf = _leaf_from_section(section, warnings)
            own = {key: glass.get(key, False) for key in {*glasses[0], *glass}
                   if glass.get(key, False) != glasses[0].get(key, False)}
            if tempered := _tempered(section.text, warnings, section.number):
                own["tempered"] = tempered
            if own:
                leaf["glazing"] = own
            if shape := _shape(section.text, warnings, section.number):
                leaf["shape"] = shape
            # Paint is listed on each section it covers.
            leaf.update(_paint(section.text, ("custom_paint_exterior", "custom_paint_interior")))
            # A Heritage arch over a Classic awning: the odd one out names its style.
            found = STYLE_CODE.search(section.text)
            if found and found.group(1) in STYLE_OPS and STYLE_OPS[found.group(1)][0] != series:
                leaf["style"] = found.group(1)
            children.append(leaf)
        if not children:
            children = _ops_from_config(item.config)
            if children:
                warnings.append(f"Item {item.number}: section details missing; layout read from "
                                f"'{item.config}'")
        division = DIVISION.search(text)
        parts = [float(p) for p in division.group(1).split(":")] if division else []
        # "Fixed over Awning" stacks its sections; everything else sits side by side.
        stacked = " over " in item.config.lower()
        # Each section item carries its own frame size. The Division line is
        # not always in section order (order 125401151 item 1, "Fixed +
        # Casement (right)", Division 24:48, has the 48" fixed as section 1.1),
        # so each section takes the Division value nearest its own frame --
        # frames run 0.025" under nominal and the book bills the nominal size.
        section_sizes = []
        for section in sorted(sections, key=lambda s: float(s.number)):
            frame = FRAME_SIZE.search(section.text)
            section_sizes.append(float(frame.group(2 if stacked else 1)) if frame else None)
        if children and len(section_sizes) == len(children) and None not in section_sizes:
            remaining = list(parts) if len(parts) == len(children) else []
            nominal = []
            for size in section_sizes:
                if remaining:
                    match = min(remaining, key=lambda p: abs(p - size))
                    remaining.remove(match)
                    nominal.append(match)
                else:
                    nominal.append(size + 0.025)
            sizes: list[Any] = [_number(str(round(p, 4))) for p in nominal[:-1]] + ["*"]
        elif len(parts) == len(children):
            sizes = [_number(str(p)) for p in parts[:-1]] + ["*"]
            warnings.append(f"Item {item.number}: section sizes read from the Division line; "
                            "check the order of the sections")
        else:
            if parts:
                warnings.append(f"Item {item.number}: {len(parts)} divisions for {len(children)} sections")
            sizes = ["*"] * len(children)
        panels = _panel_tree(item, sorted(sections, key=lambda s: float(s.number)), children)
        tree: dict[str, Any] = panels or {"split": "rows" if stacked else "cols", "sizes": sizes,
                                          "children": children}
        if panels:
            warnings[:] = [w for w in warnings if w != f"Item {item.number}: section sizes read from the "
                           "Division line; check the order of the sections"]
        if division:
            notes.append(f"Division {':'.join(_fraction(p) for p in parts)}")
        if len(children) < 2:
            raise OrderChecklistError(f"Item {item.number}: mulled unit without readable sections")
    else:
        tree = _leaf_from_section(item, warnings)

    glazing = glasses[0] if mulled and sections else _glazing(text)
    if not mulled and glazing.get("frost_tint") and tree.get("op") in TWO_SASH_OPS \
            and _tint_on_one_sash(text, glazing["tint"]):
        glazing["tint_one_sash"] = True
    # A mulled unit's sections carry their own tempered glass.
    if not mulled and (tempered := _tempered(text, warnings, item.number)):
        glazing["tempered"] = tempered
    elif mulled and not sections and "tempered" in text.lower():
        warnings.append(f"Item {item.number}: the order mentions tempered glass; choose the sections by hand")
    all_text = "\n".join([text, *(s.text for s in sections)])
    _unpriced(all_text, warnings, item.number)
    colour_ext, colour_int = _colours(text)
    spec = {
        "type": "unit",
        "series": series,
        "width": width,
        "height": height,
        "qty": item.qty,
        "colour_ext": colour_ext,
        "colour_int": colour_int,
        "glazing": glazing,
        "accessories": _accessories(text, patio=False, warnings=warnings, tag=item.number),
        "layout": tree,
    }
    # The unit's own paint covers every section; brickmould paint is the unit's.
    spec.update(_paint(text))
    if _paint(all_text, ("custom_paint_brickmould",)):
        spec["custom_paint_brickmould"] = True
    try:
        layout.resolve(tree, width, height)
    except layout.CatalogError as exc:
        # A layout read wrong would fail the whole estimate; leave this one out.
        raise OrderChecklistError(f"Item {item.number}: the layout of '{item.config}' could not be "
                                  f"read ({exc}); add it by hand") from exc
    if mulled:
        # Bill the steel mullions the order lists, not the rule's guess.
        found = sorted({m.group(1)[0].lower() for m in STEEL_MULLION.finditer(all_text)})
        spec["steel"] = found or False
    shape = _shape(text, warnings, item.number)
    if mulled and not shape and re.search(r"^-\s*shaped (?:extension|brickmould)", text, re.I | re.M):
        # The trim follows the shape of a section, which carries the frame's own charge.
        shape = next((leaf["shape"] for leaf in children if leaf.get("shape")), None)
    if shape:
        spec["shape"] = shape
    detail_source = Item(item.number, item.qty, item.room, [*item.lines, *(l for s in sections for l in s.lines)])
    return {"location": item.room, "description": "", "spec": spec,
            "details": _details(detail_source, notes=notes)}


def _patio_accessories(text: str, warnings: list[str], tag: str) -> list[dict[str, Any]]:
    accessories = _accessories(text, patio=True, warnings=warnings, tag=tag)
    for accessory in accessories:
        if accessory["kind"] == "wood_jamb":
            accessory.pop("name", None)
    return accessories


def _lite_line(item: Item, warnings: list[str]) -> dict[str, Any]:
    """A WC-550 sidelite or WC-551 transom ordered on its own."""
    text = item.text
    size = FRAME_SIZE.search(text)
    if not size:
        raise OrderChecklistError(f"Item {item.number}: no frame size")
    kind = PATIO_LITE.search(item.config).group(1).lower()
    glazing = _glazing(text)
    if kind == "transom" and (tempered := _tempered(text, warnings, item.number)):
        glazing["tempered"] = tempered
    colour_ext, colour_int = _colours(text)
    _unpriced(text, warnings, item.number)
    spec = {"type": "patio_lite", "kind": kind, "width": _number(size.group(1)), "height": _number(size.group(2)),
            "qty": item.qty, "colour_ext": colour_ext, "colour_int": colour_int, "glazing": glazing,
            "accessories": _patio_accessories(text, warnings, item.number), **_paint(text)}
    return {"location": item.room, "description": "", "spec": spec, "details": _details(item, notes=[])}


def _is_mulled_lites(sections: list[Item]) -> bool:
    """A mulled unit made only of WC-551 transoms or WC-550 sidelites."""
    return len(sections) > 1 and all(PATIO_LITE.search(s.config) for s in sections)


def _mulled_lite_lines(item: Item, sections: list[Item], warnings: list[str]) -> list[dict[str, Any]]:
    """WC-551 transoms (or WC-550 sidelites) mulled side by side over a door
    that is ordered as its own line ("2 Panel MULLED" of two O5Ts, 125401117
    item 19). Each lite is priced on its own frame; the first carries the
    unit's steel mullion and the trim round the whole frame."""
    size = FRAME_SIZE.search(item.text)
    if not size:
        raise OrderChecklistError(f"Item {item.number}: no frame size")
    ordered = sorted(sections, key=lambda s: float(s.number))
    kinds = {PATIO_LITE.search(s.config).group(1).lower() for s in ordered}
    if len(kinds) > 1:
        raise OrderChecklistError(f"Item {item.number}: transoms and sidelites mulled together; add them by hand")
    if kinds == {"sidelite"}:
        warnings.append(f"Item {item.number}: sidelites mulled together are priced like mulled transoms, "
                        "the steel mullion on the height; not yet checked against a priced order")
    lines = []
    for i, section in enumerate(ordered):
        line = _lite_line(section, warnings)
        line["spec"]["qty"] = section.qty * item.qty
        line["location"] = item.room
        if i == 0:
            line["spec"].update(
                mulled_frame={"width": _number(size.group(1)), "height": _number(size.group(2)),
                              "steel": bool(STEEL_MULLION.search(item.text))},
                accessories=_patio_accessories(item.text, warnings, item.number), **_paint(item.text))
            line["details"] = _details(Item(section.number, section.qty, item.room, [*item.lines, *section.lines]),
                                       notes=[f"Mulled with {', '.join(s.number for s in ordered[1:])}: "
                                              "carries the unit's steel mullion and trim"])
        lines.append(line)
    return lines


def _door_over_line(item: Item, sections: list[Item], warnings: list[str]) -> dict[str, Any]:
    """A sliding door with a fixed transom above it, mulled into one frame."""
    ordered = sorted(sections, key=lambda s: float(s.number))
    door = next((s for s in ordered if "WC-500" in s.text), None)
    transom = next((s for s in ordered if "WC-551" in s.text), None)
    size, division = FRAME_SIZE.search(item.text), DIVISION.search(item.text)
    if not door or not transom or not size or not division:
        raise OrderChecklistError(f"Item {item.number}: door and transom sections not readable")
    line = _patio_line(door, warnings)
    spec = line["spec"]
    spec.pop("nominal_ft", None)
    # The engine takes the door as the frame less the transom and half the
    # steel joint, so the transom is set to leave the door at its own printed
    # frame. The Division line is no guide: 125401030 item 23 (92" frame) prints
    # 12.475:79.525 over a 79.5 door, which read as is left a 79.0 custom door
    # ($486 over Cantor); with steel (125401186, 125401090) it prints x:80.0162.
    door_size = FRAME_SIZE.search(door.text)
    if door_size:
        transom_height = float(size.group(2)) - float(door_size.group(2)) - TRANSOM_JOINT_HALF_IN
    else:
        transom_height = float(division.group(1).split(":")[0].strip())
    # Trim wraps the whole frame, so it is listed on the unit, not the door.
    spec.update(width=_number(size.group(1)), height=_number(size.group(2)), qty=item.qty,
                transom_height=_number(str(round(transom_height, 4))),
                accessories=_patio_accessories(item.text, warnings, item.number), **_paint(item.text))
    glass = _glazing(transom.text)
    if tempered := _tempered(transom.text, warnings, transom.number):
        glass["tempered"] = tempered
    if glass != spec["glazing"]:
        spec["transom_glazing"] = glass
    line.update(location=item.room, details=_details(Item(item.number, item.qty, item.room,
                                                          [*item.lines, *door.lines]), notes=[]))
    return line


def _door_side_lines(item: Item, sections: list[Item], warnings: list[str]) -> list[dict[str, Any]]:
    """'Patio Door Non Standard (OX) + Fix': a sliding door mulled beside a
    WC-550 sidelite. Each is priced on its own frame; the door line carries
    the steel mullion and the trim round the whole unit (125401086 item 5)."""
    ordered = sorted(sections, key=lambda s: float(s.number))
    doors = [s for s in ordered if "WC-500" in s.text]
    lites = [s for s in ordered if "WC-550" in s.text]
    size = FRAME_SIZE.search(item.text)
    if len(doors) != 1 or len(lites) != 1 or not size:
        raise OrderChecklistError(f"Item {item.number}: door and sidelite sections not readable; add them by hand")
    door = _patio_line(doors[0], warnings)
    door_size = FRAME_SIZE.search(doors[0].text)
    door["spec"].pop("nominal_ft", None)
    door["spec"].update(width=_number(door_size.group(1)), height=_number(door_size.group(2)), qty=item.qty,
                        mulled_frame={"width": _number(size.group(1)), "height": _number(size.group(2))},
                        accessories=_patio_accessories(item.text, warnings, item.number), **_paint(item.text))
    door.update(location=item.room, details=_details(Item(item.number, item.qty, item.room,
                                                          [*item.lines, *doors[0].lines]), notes=[]))
    lite = _lite_line(lites[0], warnings)
    lite["spec"]["qty"] = item.qty
    lite["location"] = item.room
    return [door, lite]


def _patio_grilles(text: str, warnings: list[str], tag: str) -> dict[str, Any] | None:
    if not re.search(r"^-\s*grill\b", text, re.I | re.M):
        return None
    prairie = re.search(r"prairie,.*?Color-\s*(\w+)", text, re.I)
    if not prairie:
        warnings.append(f"Item {tag}: the patio door's grilles are not priced here; add them by hand")
        return None
    return {"style": "prairie", "colour": prairie.group(1).lower(),
            "non_standard": bool(re.search(r"grill upcharge Non Standard", text, re.I))}


def _patio_line(item: Item, warnings: list[str]) -> dict[str, Any]:
    text = item.text
    m = PATIO.search(item.config)
    custom = None if m else CUSTOM_PATIO.search(item.config)
    frame = FRAME_SIZE.search(text)
    if not m and not (custom and frame):
        raise OrderChecklistError(f"Item {item.number}: patio door size/operation not readable "
                                  f"('{item.config}')")
    colour_ext, colour_int = _colours(text)
    glazing = _glazing(text)
    glazing.pop("thickness_mm", None)  # door glass is priced by the panel, whatever its thickness
    if re.search(r"^-\s*venetian blind", text, re.I | re.M):
        glazing["blinds"] = True
    accessories = _patio_accessories(text, warnings, item.number)
    _unpriced(text, warnings, item.number)
    roto_key_lock = re.search(r"ROTO MODERN-13\"?\s+with Key Lock", text, re.I)
    if re.search(r"ROTO MODERN", text, re.I) and not roto_key_lock:
        warnings.append(f"Item {item.number}: the Roto Modern handle without a key lock has no confirmed "
                        "price; add it by hand")
    notes = []
    size = FRAME_SIZE.search(text)
    if size:
        notes.append(f"Frame {_fraction(float(size.group(1)))} x {_fraction(float(size.group(2)))}")
    spec: dict[str, Any] = {
        "type": "patio_sliding",
        **({"nominal_ft": int(m.group(1))} if m else
           {"width": _number(frame.group(1)), "height": _number(frame.group(2))}),
        "operation": (m.group(2) if m else custom.group(1)).upper(),
        "qty": item.qty,
        "colour_ext": colour_ext,
        "colour_int": colour_int,
        "glazing": glazing,
        "assembled": (bool(re.search(r"-assembled\b", text))
                      or any(a["kind"] in ("brickmould", "wood_jamb") for a in accessories)),
        "kick_lock": bool(re.search(r"kick lock", text, re.I)),
        "accessories": accessories,
        **_paint(text),
    }
    if re.search(r"security bar", text, re.I):
        spec["security_bar"] = True
    if re.search(r"CLASSIC-14", text):
        spec["handle"] = "classic-14"
    elif re.search(r"CLASSIC-10\"?\s+with Key Lock", text, re.I):
        spec["handle"] = "classic-10 key lock"
    elif roto_key_lock:
        spec["handle"] = "roto modern-13 key lock"
    if grilles := _patio_grilles(text, warnings, item.number):
        spec["grilles"] = grilles
    return {"location": item.room, "description": "", "spec": spec, "details": _details(item, notes=notes)}


def lines_from_text(text: str) -> dict[str, Any]:
    """Parse checklist text into ``{"order": {...}, "windows": [...], "warnings": [...]}``."""
    header, items = split_items(text)
    warnings: list[str] = []
    sections: dict[str, list[Item]] = {}
    for item in items:
        if item.parent:
            sections.setdefault(item.parent, []).append(item)
    tops = sorted((item for item in items if not item.parent), key=lambda item: float(item.number))
    numbers = {item.number for item in tops}
    for parent in sections:
        if parent not in numbers:
            warnings.append(f"Sections {', '.join(s.number for s in sections[parent])} have no item {parent}; "
                            "skipped")

    windows: list[dict[str, Any]] = []
    for item in tops:
        try:
            if item.config.lower().startswith("fix over patio door"):
                windows.append(_door_over_line(item, sections.get(item.number, []), warnings))
            elif re.match(r"patio door\b.*\+\s*fix\b", item.config, re.I):
                windows.extend(_door_side_lines(item, sections.get(item.number, []), warnings))
            elif PATIO_LITE.search(item.config):
                windows.append(_lite_line(item, warnings))
            elif _is_mulled_lites(sections.get(item.number, [])):
                windows.extend(_mulled_lite_lines(item, sections[item.number], warnings))
            elif item.config.lower().startswith("patio door") or "WC-500" in item.text:
                windows.append(_patio_line(item, warnings))
            else:
                windows.append(_window_line(item, sections.get(item.number, []), warnings))
        except OrderChecklistError as exc:
            warnings.append(str(exc))

    units = sum(int(line["spec"].get("qty", 1)) for line in windows)
    return {"order": {**header, "lines": len(windows), "units": units}, "windows": windows, "warnings": warnings}


def lines_from_pdf(content: bytes) -> dict[str, Any]:
    try:
        text = pdf_text(content)
    except Exception as exc:  # pypdf raises a zoo of errors on non-PDF input
        raise OrderChecklistError("The file could not be read as a PDF.") from exc
    return lines_from_text(text)
