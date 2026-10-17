"""Merge an in-zone model render back onto the composite, only where the design is, only if it held. Pillow only.

  1. The render's tone is matched to the composite outside the design, so pasted strokes sit on the photo's light.
  2. What the model drew = what still differs from the store photo after that correction. It is judged in a ring
     wider than we paste, so a motif the model enlarged, moved or dropped shows up.
  3. Accept when overlap (IoU), area, extent and colour held; then only the design (lightly dilated, feathered)
     comes from the render. The product elsewhere, and the model's corner mark, stay the photo.
Verified offline on the 2026-10-18 trial renders: the T-shirt print and ring lettering accepted, the enlarged
jeans stars (area x4.8) and the re-wrinkled ski back rejected.
"""

from PIL import Image, ImageChops, ImageFilter, ImageStat

MARK = (0.72, 0.86)  # The image model stamps "AI生成" in this bottom-right corner of every image it returns.


def count(mask: Image.Image) -> int:
    return sum(mask.histogram()[128:])


def without_mark(mask: Image.Image) -> Image.Image:
    clean = mask.copy()
    clean.paste(0, (round(mask.width * MARK[0]), round(mask.height * MARK[1]), mask.width, mask.height))
    return clean


def tone_match(render: Image.Image, target: Image.Image, mask: Image.Image) -> Image.Image:
    outside = without_mark(ImageChops.invert(mask))
    bands = []
    for src, dst in zip(render.split(), target.split()):
        a, b = ImageStat.Stat(src, mask=outside), ImageStat.Stat(dst, mask=outside)
        scale = max(0.6, min(1.6, (b.stddev[0] or 1) / (a.stddev[0] or 1)))
        bands.append(src.point(lambda v, s=scale, ma=a.mean[0], mb=b.mean[0]: max(0, min(255, round((v - ma) * s + mb)))))
    return Image.merge("RGB", bands)


def differs(image: Image.Image, photo: Image.Image) -> Image.Image:
    return ImageChops.difference(image, photo).convert("L").point(lambda v: 255 if v > 24 else 0)


def merge(photo: Image.Image, composite: Image.Image, render: Image.Image) -> tuple[Image.Image, dict]:
    """photo, composite and render are the same crop; returns the merged crop and the measurements."""
    placed = ImageChops.difference(composite, photo).convert("L").point(lambda v: 255 if v > 18 else 0)
    if not count(placed):
        return composite, {"accepted": False, "reason": "NO_DESIGN"}
    box = placed.getbbox()
    size = max(box[2] - box[0], box[3] - box[1])
    wide = without_mark(placed.filter(ImageFilter.MaxFilter(max(3, min(size // 4, 61)) | 1)))
    matched = tone_match(render, composite, wide)
    drawn = ImageChops.multiply(differs(matched, photo), wide)
    ours = ImageChops.multiply(differs(composite, photo), wide)
    iou = count(ImageChops.multiply(ours, drawn)) / max(1, count(ImageChops.lighter(ours, drawn)))
    area = count(drawn) / max(1, count(ours))
    a, b = ours.getbbox(), drawn.getbbox()
    extent = max(abs(a[k] - b[k]) for k in range(4)) / max(1, size) if a and b else 1.0
    colour = max(abs(x - y) for x, y in zip(ImageStat.Stat(composite, mask=placed).median, ImageStat.Stat(matched, mask=placed).median))
    accepted = iou >= 0.45 and 0.6 <= area <= 1.6 and extent <= 0.08 and colour <= 60
    keep = without_mark(placed.filter(ImageFilter.MaxFilter(5))).filter(ImageFilter.GaussianBlur(1.2))
    merged = Image.composite(matched, composite, keep) if accepted else composite
    return merged, {"accepted": accepted, "strokeIoU": round(iou, 3), "areaRatio": round(area, 2),
                    "extentDrift": round(extent, 3), "colourShift": round(colour, 1)}
