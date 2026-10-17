"""Offline re-merge of the 2026-10-18 trial renders with a better check (no model call).

v1 judged the design by |render - photo|, so a model that also re-lit the surrounding cloth or metal looked like a
changed design. Here:
  1. the render's tone is matched to the composite outside the design (per-channel mean/std), so pasted strokes
     sit on the photo's own light;
  2. each image's design is measured against its OWN local background (contrast to a wide median), so re-lit
     surroundings no longer count as design;
  3. only the design strokes (lightly dilated, feathered) come from the render; the product elsewhere stays the photo.
Accept when the strokes overlap (IoU), keep their extent (size and position) and keep their colour family.

  python ops/composition-trial-20261018/remerge.py <extracted results folder> <output folder>
"""
import json
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageFilter, ImageStat


def count(mask: Image.Image) -> int:
    return sum(mask.histogram()[128:])


def self_contrast(image: Image.Image, radius: int) -> Image.Image:
    """Pixels that stand out from their own neighbourhood: the strokes, independent of overall lighting."""
    grey = image.convert("L")
    background = grey.filter(ImageFilter.MedianFilter(radius | 1))
    return ImageChops.difference(grey, background).point(lambda v: 255 if v > 14 else 0)


def tone_match(render: Image.Image, target: Image.Image, mask: Image.Image) -> Image.Image:
    outside = ImageChops.invert(mask)
    bands = []
    for src, dst in zip(render.split(), target.split()):
        a, b = ImageStat.Stat(src, mask=outside), ImageStat.Stat(dst, mask=outside)
        scale = (b.stddev[0] or 1) / (a.stddev[0] or 1)
        scale = max(0.6, min(1.6, scale))
        bands.append(src.point(lambda v, s=scale, ma=a.mean[0], mb=b.mean[0]: max(0, min(255, round((v - ma) * s + mb)))))
    return Image.merge("RGB", bands)


def merge(photo: Image.Image, composite: Image.Image, render: Image.Image) -> tuple[Image.Image, dict]:
    placed = ImageChops.difference(composite, photo).convert("L").point(lambda v: 255 if v > 18 else 0)
    if not count(placed):
        return composite, {"accepted": False, "reason": "no design"}
    box = placed.getbbox()
    size = max(box[2] - box[0], box[3] - box[1])
    radius = max(9, min(41, size // 6))
    region = placed.filter(ImageFilter.MaxFilter(9))
    matched = tone_match(render, composite, region)
    drawn = ImageChops.multiply(self_contrast(matched, radius), region)
    ours = ImageChops.multiply(self_contrast(composite, radius), region)
    iou = count(ImageChops.multiply(ours, drawn)) / max(1, count(ImageChops.lighter(ours, drawn)))
    a, b = ours.getbbox(), drawn.getbbox()
    extent = max(abs(a[k] - b[k]) for k in range(4)) / max(1, size) if a and b else 1.0
    colour = max(abs(x - y) for x, y in zip(ImageStat.Stat(composite, mask=placed).median, ImageStat.Stat(matched, mask=placed).median))
    accepted = iou >= 0.45 and extent <= 0.08 and colour <= 60
    keep = placed.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.GaussianBlur(1.2))
    merged = Image.composite(matched, composite, keep) if accepted else composite
    return merged, {"accepted": accepted, "strokeIoU": round(iou, 3), "extentDrift": round(extent, 3), "colourShift": round(colour, 1)}


def main(folder: Path, out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    report = json.loads((folder / "results.json").read_text(encoding="utf-8"))
    summary = {}
    for case in report["cases"]:
        key, crop = case["case"], tuple(case["hybrid"]["crop"])
        photo = Image.open(folder / f"{key}-0-original.png").convert("RGB")
        composite = Image.open(folder / f"{key}-2-composed.png").convert("RGB")
        render = Image.open(folder / f"{key}-model-crop.png").convert("RGB").resize((crop[2] - crop[0], crop[3] - crop[1]), Image.Resampling.LANCZOS)
        merged_crop, metrics = merge(photo.crop(crop), composite.crop(crop), render)
        result = composite.copy(); result.paste(merged_crop, crop[:2])
        changed = ImageChops.difference(result, photo).getbbox()
        assert changed is None or (changed[0] >= crop[0] and changed[1] >= crop[1] and changed[2] <= crop[2] and changed[3] <= crop[3])
        result.save(out / f"{key}-4-hybrid-v2.png")
        summary[key] = metrics
    (out / "remerge.json").write_text(json.dumps(summary, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps(summary, ensure_ascii=False))


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
