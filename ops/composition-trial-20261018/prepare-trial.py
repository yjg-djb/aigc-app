"""Build bundle.json for the composition trial: case specs, the engine composition module and the ski back photo.

  python ops/composition-trial-20261018/prepare-trial.py <back-views folder>
Local only. Zones are measured from the store photos (front 1254 px; the generated back view 2048 px).
"""
import base64
import hashlib
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
ENGINE = ROOT / "ido-ai-engine/backend/app/composition"

PRINT = ("这是一件商品照片的局部，图案已经放在正确的位置。请输出同一张照片：图案的形状、线条粗细、颜色、大小和位置保持完全不变，"
         "只让它呈现为真实的{process}工艺质感，{feel}，与周围面料的光影、褶皱和纹理自然融合；图案以外的面料、颜色、光线、缝线全部保持原样，"
         "不新增任何元素、文字或装饰。")
TSHIRT_PX = 942 / 58
PANTS_PX = 230 / 21
pants_zones = []
for left, right, y in ((346, 574, 1108), (688, 924, 1112)):
    margin = 1.6 * PANTS_PX
    for k in range(5):
        pants_zones.append({"option": "裤脚", "view": "front", "center_x": round(left + margin + (right - left - 2 * margin) * k / 4, 1),
                            "center_y": y, "max_width_cm": 1.8, "max_height_cm": 1.8, "px_per_cm": round(PANTS_PX, 3),
                            "processes": ["电脑刺绣"], "max_colors": 2})

CASES = [
    {"key": "tshirt", "kind": "artwork", "photo": "tshirt-01.png", "process": "数码直喷", "background": "white", "widthCm": 8,
     "artworkPrompt": "一个简洁的雪山线条标志：两座相连的山峰，深海军蓝色单色线条，线条粗细均匀，扁平矢量插画，居中，四周留白，"
                      "纯白色背景，没有文字、阴影、渐变、边框或纹理。",
     "negative": "文字，字母，阴影，渐变，边框，纹理，立体效果，照片，衣服，模特",
     "zones": [{"option": "左胸", "view": "front", "center_x": round(650 + 10 * TSHIRT_PX, 1), "center_y": 405, "max_width_cm": 8,
                "max_height_cm": 6, "px_per_cm": round(TSHIRT_PX, 3), "processes": ["数码直喷"]}],
     "renderPrompt": PRINT.format(process="数码直喷印花", feel="墨水渗入棉布纤维、哑光、能看到底下细微的布纹")},
    {"key": "pants", "kind": "artwork", "photo": "pants-02.png", "process": "电脑刺绣", "background": "black",
     "artworkPrompt": "一颗白色五角星，饱满实心，边缘干净，扁平图案，居中，纯黑色背景，画面中没有其他任何元素。",
     "negative": "文字，阴影，渐变，纹理，多颗星，背景图案",
     "zones": pants_zones,
     "renderPrompt": PRINT.format(process="电脑刺绣", feel="白色缎面绣线、细密整齐的针脚、略微凸起、绣线有柔和光泽，贴合在牛仔布上")},
    {"key": "ski", "kind": "artwork", "photo": "inline:ski-01-back.png", "process": "热转印", "background": "black", "widthCm": 20,
     "artworkPrompt": "雪山与山脊的线条插画：三座连绵的雪山轮廓和一条山脊线，白色单色线条，扁平矢量风格，居中，纯黑色背景，没有文字。",
     "negative": "文字，字母，阴影，渐变，彩色，照片",
     "zones": [{"option": "后背", "view": "back", "center_x": 1010, "center_y": 860, "max_width_cm": 22, "max_height_cm": 22,
                "px_per_cm": 14.4, "processes": ["热转印"]}],
     "renderPrompt": PRINT.format(process="热转印", feel="图案表面平滑、略带光泽、紧贴防水面料并随面料起伏")},
    {"key": "ring", "kind": "lettering", "photo": "ring-01.png", "text": "Ruby",
     "zone": {"option": "外侧", "side": "outer", "center_x": 675, "center_y": 545, "radius_x": 400, "radius_y": 255,
              "letter_height_px": 40, "letter_height_mm": 2, "max_arc_degrees": 60, "max_characters": 12, "processes": ["激光刻字"]},
     "renderPrompt": ("这是一枚 925 银戒指照片的局部，外侧已经刻好了文字 Ruby。请输出同一张照片：文字的每个字母形状、大小、间距和位置保持完全不变，"
                      "只让它呈现为真实的激光刻字：刻痕略深、哑光、边缘清晰，与抛光银面的反光自然一致；戒指其他部分、背景和光线保持原样，"
                      "不新增任何宝石、花纹或文字。")},
]


def main(back_views: Path) -> None:
    files = {"trial.json": json.dumps({"format": "ido-composition-trial-v1", "cases": CASES}, ensure_ascii=False, indent=1).encode() + b"\n"}
    for name in ("__init__.py", "zones.py", "render.py"):
        files["overlay/app/composition/" + name] = (ENGINE / name).read_bytes()
    files["ski-01-back.png"] = (back_views / "ski-01-back.png").read_bytes()
    bundle = {"format": "ido-composition-trial-bundle-v1", "files": {n: base64.b64encode(b).decode() for n, b in files.items()},
              "pins": {n: hashlib.sha256(b).hexdigest() for n, b in files.items()}}
    raw = json.dumps(bundle, sort_keys=True).encode()
    (HERE / "bundle.json").write_bytes(raw)
    print({"files": len(files), "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest(), "pins": bundle["pins"]})


if __name__ == "__main__":
    main(Path(sys.argv[1]))
