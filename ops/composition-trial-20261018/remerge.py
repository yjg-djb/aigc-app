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

from PIL import Image, ImageChops


sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "composition-tuning-20261018"))
from merge import merge  # noqa: E402  The one merge used by the tuning trial.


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
