"""Verification sheets for design-zones.json, made with the engine's own composition code (no model call).

For every zone: the whole photo with the zone's maximum box (red) and keep-clear boxes (blue), and a close-up
of a sample design composed exactly as production would place it. Usage:
  python -I render-zone-sheets.py OUT_DIR
"""
import json
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path.insert(0, str(ROOT / "ido-ai-engine" / "backend"))
from PIL import Image, ImageDraw, ImageStat  # noqa: E402

from app.composition import AreaZone, BandZone, FontSource, PlateZone, compose_artwork, engrave_band, engrave_plate  # noqa: E402

TILE = 420
FONT = FontSource("builtin-latin")
LABEL_FONT = next((path for path in ("C:/Windows/Fonts/msyh.ttc", "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc") if Path(path).exists()), None)


def sample_artwork(ink):
    art = Image.new("RGBA", (600, 480), (0, 0, 0, 0))
    draw = ImageDraw.Draw(art)
    draw.ellipse((420, 20, 530, 130), fill=(*ink, 255))
    draw.polygon([(0, 470), (220, 130), (340, 300), (420, 200), (600, 470)], fill=(*ink, 255))
    return art


def photo_of(zone):
    url = zone["photo"]["url"].rsplit("/", 1)[1]
    folder = HERE / "back-views" if url.endswith("-back.jpg") else ROOT / "public" / "experience-catalog-v1"
    return Image.open(folder / url).convert("RGB")


def compose(photo, zone):
    geometry = {key: value for key, value in zone.items() if key != "photo"}
    if zone["kind"] == "area":
        model = AreaZone.model_validate(geometry)
        half_w, half_h = model.max_width_cm * model.px_per_cm / 2, model.max_height_cm * model.px_per_cm / 2
        box = (model.center_x - half_w, model.center_y - half_h, model.center_x + half_w, model.center_y + half_h)
        light = ImageStat.Stat(photo.crop(tuple(round(v) for v in box)).convert("L")).mean[0] > 110
        result = compose_artwork(photo, sample_artwork((28, 52, 96) if light else (240, 240, 236)), model, model.processes[0])
        return result, [box], [(b.left, b.top, b.right, b.bottom) for b in model.avoid]
    if zone["kind"] == "band":
        model = BandZone.model_validate(geometry)
        result = engrave_band(photo, "Forever" if model.max_characters >= 7 else "Love", FONT, model)
    else:
        model = PlateZone.model_validate(geometry)
        half_w, half_h = model.width_px / 2, model.height_px / 2
        result = engrave_plate(photo, "Forever" if model.max_characters >= 7 else "Love", FONT, model)
        return result, [(model.center_x - half_w, model.center_y - half_h, model.center_x + half_w, model.center_y + half_h)], []
    return result, [result.changed_box], []


def tiles(name, zone):
    photo = photo_of(zone)
    result, boxes, avoid = compose(photo, zone)
    whole = result.image.copy()
    draw = ImageDraw.Draw(whole)
    width = max(2, photo.width // 300)
    for box in boxes: draw.rectangle(box, outline=(220, 30, 30), width=width)
    for box in avoid: draw.rectangle(box, outline=(30, 90, 230), width=width)
    whole = whole.resize((TILE, TILE), Image.Resampling.LANCZOS)
    x0, y0, x1, y1 = result.changed_box
    side = max(x1 - x0, y1 - y0) * 2.2 + 40
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    crop = [cx - side / 2, cy - side / 2, cx + side / 2, cy + side / 2]
    close = result.image.crop(tuple(round(v) for v in crop)).resize((TILE, TILE), Image.Resampling.LANCZOS)
    label = "%s · %s · %s" % (name, zone["option"], zone.get("processes", [""])[0])
    return whole, close, label


def sheet(entries, out):
    rows = len(entries)
    canvas = Image.new("RGB", (TILE * 2 + 30, rows * (TILE + 34) + 10), "white")
    draw = ImageDraw.Draw(canvas)
    for index, (whole, close, label) in enumerate(entries):
        y = 10 + index * (TILE + 34)
        draw.text((10, y), label, fill=(20, 20, 20), font=FontSource("label", LABEL_FONT).load(18))
        canvas.paste(whole, (10, y + 24)); canvas.paste(close, (TILE + 20, y + 24))
    canvas.save(out, optimize=True)


def main(out_dir):
    out_dir.mkdir(parents=True, exist_ok=True)
    zones = json.loads((HERE / "design-zones.json").read_text(encoding="utf-8"))["products"]
    groups = {}
    for name, items in zones.items():
        groups.setdefault(name.split("-")[0], []).extend(tiles(name, zone) for zone in items)
    for group, entries in groups.items():
        for part in range(0, len(entries), 6):
            sheet(entries[part:part + 6], out_dir / ("%s-%d.png" % (group, part // 6 + 1)))
    print(json.dumps({group: len(entries) for group, entries in groups.items()}))


if __name__ == "__main__":
    main(Path(sys.argv[1]))
