"""
More houses for the customer walkthrough's "On a house" view (components/HouseScene.tsx), cut from the Novatech
brochures the website keeps in public/brochures/entry-doors, the same way the website makes its own three
(Betterview scripts/door-scenes/make_scenes.py). Run from window-ai/ with the website repo beside this one:

    python -P utils/make_door_scenes.py ../../Betterview/public/brochures/entry-doors   (needs pymupdf, opencv, pillow; -P keeps utils/logging.py from hiding the standard logging module)

The scene pulls a photo apart at its door and stretches only the strip between the two walls, so the opening is as
wide as the door being designed. A ceiling light in that strip would stretch, so it is painted out here and saved
as a small picture the scene puts back above the door (lib/doorOpenings.json has the positions). Writes the
pictures to frontend/public/door-openings; the openings themselves are measured by hand in doorOpenings.json.
"""
import sys
from pathlib import Path

import cv2
import numpy as np
import pymupdf
from PIL import Image

OUT = Path(__file__).resolve().parents[1] / "frontend" / "public" / "door-openings"


def photo(pdf_dir: Path, name: str) -> np.ndarray:
    doc = pymupdf.open(pdf_dir / f"{name}.pdf")
    xref = max(doc[0].get_images(full=True), key=lambda im: im[2])[0]
    px = pymupdf.Pixmap(doc, xref)
    if px.colorspace.n != 3:
        px = pymupdf.Pixmap(pymupdf.csRGB, px)
    if px.alpha:
        px = pymupdf.Pixmap(px, 0)
    return np.frombuffer(px.samples, np.uint8).reshape(px.h, px.w, 3).copy()


def save(img: np.ndarray, name: str, quality: int = 84) -> None:
    Image.fromarray(img).save(OUT / f"{name}.webp", quality=quality, method=6)
    print(name, img.shape, round((OUT / f"{name}.webp").stat().st_size / 1024), "KB")


def thumb(img: np.ndarray, x: int, y: int, w: int, name: str) -> None:
    """The house's square swatch in the house picker: a patch of its wall."""
    save(cv2.resize(img[y:y + w, x:x + w], (96, 96), interpolation=cv2.INTER_AREA), f"{name}-wall", 80)


def soft_ellipse(h: int, w: int, inner: float = 0.55) -> np.ndarray:
    y, x = np.mgrid[0:h, 0:w]
    r = np.hypot((x - (w - 1) / 2) / (w / 2), (y - (h - 1) / 2) / (h / 2))
    return np.clip((1 - r) / (1 - inner), 0, 1)


def take_light(img: np.ndarray, box: tuple[int, int, int, int], erase: tuple[int, int, int, int], name: str) -> np.ndarray:
    """Save the ceiling light in `box` (x, y, w, h) with soft edges, then paint the ellipse `erase` out of the photo."""
    x, y, w, h = box
    light = img[y:y + h, x:x + w].copy()
    alpha = (soft_ellipse(h, w, inner=0.7) * 255).astype(np.uint8)
    save(np.dstack([light, alpha]), f"{name}-light", 90)
    mask = np.zeros(img.shape[:2], np.uint8)
    cx, cy, rx, ry = erase
    cv2.ellipse(mask, (cx, cy), (rx, ry), 0, 0, 360, 255, -1)
    return cv2.inpaint(img, mask, 5, cv2.INPAINT_TELEA)


def siding(pdf_dir: Path) -> None:
    img = photo(pdf_dir, "novatech-altitude-collection")
    thumb(img, 385, 110, 150, "siding")
    img = take_light(img, (820, 14, 64, 36), (852, 32, 34, 14), "siding")
    save(img, "siding")


def modern(pdf_dir: Path) -> None:
    img = photo(pdf_dir, "novatech-solstice-tinted-glass")
    thumb(img, 1040, 600, 220, "modern")
    img = take_light(img, (827, 46, 56, 54), (855, 74, 26, 28), "modern")
    save(img, "modern")


def stucco(pdf_dir: Path) -> None:
    img = photo(pdf_dir, "novatech-infinite-black-v-groove")
    thumb(img, 1140, 240, 180, "stucco")
    save(img, "stucco")


# How each house's light changes the street the stone house's glass reflects: the colour it is multiplied by at the top
# of the pane and at the bottom (darker under a deep porch).
REFLECTIONS = {
    "siding": ((0.96, 0.97, 0.98), (0.74, 0.76, 0.78)),
    "modern": ((0.80, 0.74, 0.68), (0.46, 0.40, 0.35)),
    "stucco": ((0.98, 0.97, 0.95), (0.80, 0.79, 0.76)),
}


def glass(website_pictures: Path) -> None:
    """What clear glass shows on each house: the website's pictures for its three, and its street re-lit for ours."""
    for key, name in (("stone", "one-modern-stone-glass.jpg"), ("wood", "one-wood-porch-glass.jpg"), ("brick", "brick-glass.webp")):
        save(np.array(Image.open(website_pictures / name).convert("RGB")), f"{key}-glass")
    street = np.array(Image.open(website_pictures / "one-modern-stone-glass.jpg").convert("RGB")).astype(float)
    down = np.linspace(0, 1, street.shape[0])[:, None, None]
    for key, (top, bottom) in REFLECTIONS.items():
        save((street * ((1 - down) * np.array(top) + down * np.array(bottom))).clip(0, 255).astype(np.uint8), f"{key}-glass")


if __name__ == "__main__":
    brochures = Path(sys.argv[1] if len(sys.argv) > 1 else "../../Betterview/public/brochures/entry-doors")
    for make in (siding, modern, stucco):
        make(brochures)
    glass(brochures.parents[1] / "images" / "door-openings")
