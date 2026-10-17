"""Zero-cost prototype run: compose three designs onto the unchanged experience-catalog photos.

  python ops/composition-poc-20261017/demo.py <output folder>
Artwork here is drawn by code as a stand-in for the AI-drawn pattern; the composition path is the same.
"""
import math
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

sys.path.insert(0, str(Path(__file__).resolve().parent))
from compose import Zone, engrave, place  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
PHOTOS = ROOT / "public/experience-catalog-v1"
FONTS = Path("C:/Windows/Fonts")  # Prototype only; production uses fonts licensed for commercial embedding.


def mountain(color=(27, 52, 84)) -> Image.Image:
    art = Image.new("RGBA", (1200, 600), (0, 0, 0, 0))
    d = ImageDraw.Draw(art)
    w = 34
    d.line([(60, 540), (430, 120), (640, 360), (780, 220), (1140, 540), (60, 540)], fill=color, width=w, joint="curve")
    d.line([(430, 120), (520, 330), (640, 360)], fill=color, width=w - 10, joint="curve")
    d.line([(780, 220), (860, 400)], fill=color, width=w - 10)
    return art


def star(size=400, color=(246, 246, 240)) -> Image.Image:
    art = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    c, outer, inner = size / 2, size * 0.48, size * 0.2
    points = [(c + (outer if k % 2 == 0 else inner) * math.sin(math.pi * k / 5), c - (outer if k % 2 == 0 else inner) * math.cos(math.pi * k / 5)) for k in range(10)]
    ImageDraw.Draw(art).polygon(points, fill=color)
    return art


def leg_mask(photo: Image.Image) -> Image.Image:
    """Garment area from the plain studio background, shrunk so designs stay off the edges."""
    grey = photo.convert("L")
    background = grey.getpixel((10, 10))
    mask = grey.point(lambda v: 255 if abs(v - background) > 18 else 0)
    return mask.filter(ImageFilter.MinFilter(9))


def main(out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    # T-shirt: 8 cm navy mountain on the wearer's left chest, digital direct print. Scale: body 942 px ~ 58 cm.
    shirt = Image.open(PHOTOS / "tshirt-01.png")
    px = 942 / 58
    result = place(shirt, mountain(), Zone(cx=650 + 10 * px, cy=405, max_w=8 * px, max_h=6 * px, px_per_cm=px), "print")
    result.save(out / "tshirt-print.png")
    # Same artwork as embroidery (6 colours max), to show the process changes the look, not the product.
    place(shirt, mountain(), Zone(cx=650 + 10 * px, cy=405, max_w=8 * px, max_h=6 * px, px_per_cm=px), "embroidery").save(out / "tshirt-embroidery.png")

    # Jeans: a row of 2 cm white embroidered stars just above each hem (front of the leg as photographed).
    pants = Image.open(PHOTOS / "pants-02.png")
    px = 230 / 21
    clip = leg_mask(pants)
    for left, right, y in ((346, 574, 1108), (688, 924, 1112)):
        margin = 1.6 * px  # keep clear of the outer and inner seams
        count = 6
        for k in range(count):
            x = left + margin + (right - left - 2 * margin) * k / (count - 1)
            pants = place(pants, star(), Zone(cx=x, cy=y, max_w=1.8 * px, max_h=1.8 * px, px_per_cm=px), "embroidery", warp_strength=1.5, clip=clip)
    pants.save(out / "pants-embroidery.png")

    # Ring: "Ruby" in a handwritten face, laser-engraved on the outer band (mid-face circle measured from the photo).
    ring = Image.open(PHOTOS / "ring-01.png")
    engrave(ring, "Ruby", str(FONTS / "segoesc.ttf"), centre=(675, 545), radius_x=400, radius_y=255, letter_height=40).save(out / "ring-engraving.png")
    engrave(ring, "爱你", str(FONTS / "STXINGKA.TTF"), centre=(675, 545), radius_x=400, radius_y=255, letter_height=44).save(out / "ring-engraving-zh.png")

    # Proof that the product outside the zone is byte-identical to the store photo.
    for name, photo in (("tshirt-print.png", "tshirt-01.png"), ("ring-engraving.png", "ring-01.png")):
        diff = ImageChops.difference(Image.open(out / name).convert("RGB"), Image.open(PHOTOS / photo).convert("RGB"))
        print(name, "changed box", diff.getbbox())


if __name__ == "__main__":
    main(Path(sys.argv[1]))
