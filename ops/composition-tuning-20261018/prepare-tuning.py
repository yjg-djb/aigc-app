"""Build bundle.json for the composition tuning trial. Local only.

  python ops/composition-tuning-20261018/prepare-tuning.py <first-trial results folder> <back-views folder>
Reuses the first trial's artwork (so only the render varies). Zones measured on the store photos:
jeans seams (left leg 357/543, right leg 713/895 at the hem), black T-shirt body 747 px ~ 60 cm.
"""
import base64
import hashlib
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
ENGINE = ROOT / "ido-ai-engine/backend/app/composition"
JEANS_PX = 230 / 21
TEE2_PX = 747 / 60


def stars(left: float, right: float, y: float) -> list[dict]:
    return [{"option": "裤脚", "view": "front", "center_x": round(left + (right - left) * k / 4, 1), "center_y": y,
             "max_width_cm": 1.8, "max_height_cm": 1.8, "px_per_cm": round(JEANS_PX, 3), "processes": ["电脑刺绣"], "max_colors": 2}
            for k in range(5)]


KEEP = "{cloth}面料、颜色、褶皱、缝线和光线全部保持原样，不新增任何元素、阴影或纹理。"
CASES = [
    {"key": "jeans", "photo": "pants-02.png", "artwork": "art/pants.png", "process": "电脑刺绣",
     "zones": stars(379, 521, 1110) + stars(735, 873, 1112), "groups": [[0, 1, 2, 3, 4], [5, 6, 7, 8, 9]],
     "prompts": ["这是牛仔裤裤脚的局部特写。图上已经有一排 5 颗白色五角星，位置和大小就是最终要求。请输出同一张照片："
                 "每颗星保持原来的形状、大小（不要放大或缩小）、位置和数量，只把它们呈现为真实的白色电脑刺绣：缎面绣线、细密针脚、"
                 "略微凸起、绣线有柔和光泽；" + KEEP.format(cloth="牛仔布")]},
    {"key": "ski", "photo": "inline:ski-01-back.png", "artwork": "art/ski.png", "process": "热转印", "widthCm": 20,
     "zones": [{"option": "后背", "view": "back", "center_x": 1010, "center_y": 860, "max_width_cm": 22, "max_height_cm": 22,
                "px_per_cm": 14.4, "processes": ["热转印"]}], "groups": [[0]],
     "prompts": ["这是滑雪服后背的局部特写，后背中间已经有一个白色雪山线条图案，位置和大小就是最终要求。请输出同一张照片："
                 "图案的每一根线条保持原来的形状、粗细、位置和大小，只把线条呈现为真实的热转印效果：表面平滑、略带光泽、紧贴面料；"
                 "面料必须保持完全平整，" + KEEP.format(cloth="滑雪服"),
                 "只修改白色线条本身的材质，让它们看起来是热转印在防水面料上的：平滑、略带光泽。除了这些白色线条，画面中的一切都与原图完全相同："
                 "不要改变面料的平整度、褶皱、颜色、光线和缝线，不要移动线条，不要改变线条的形状、粗细和大小。"]},
    {"key": "black-tee", "photo": "tshirt-02.png", "artwork": "art/tshirt.png", "ink": [245, 245, 240], "process": "数码直喷", "widthCm": 8,
     "zones": [{"option": "左胸", "view": "front", "center_x": round(634 + 10 * TEE2_PX, 1), "center_y": round(135 + 17 * TEE2_PX),
                "max_width_cm": 8, "max_height_cm": 6, "px_per_cm": round(TEE2_PX, 3), "processes": ["数码直喷"]}], "groups": [[0]],
     "prompts": ["这是一件黑色纯棉T恤的胸前局部特写，左胸已经有一个白色雪山线条图案，位置和大小就是最终要求。请输出同一张照片："
                 "图案形状、线条粗细、大小和位置保持完全不变，只让它呈现为真实印在黑色棉布上的白色数码直喷印花：白墨略带哑光、"
                 "隐约可见棉布纹理、随布料自然起伏；" + KEEP.format(cloth="T恤")]},
]


def main(trial: Path, back_views: Path) -> None:
    files = {"tuning.json": json.dumps({"format": "ido-composition-tuning-v1", "cases": CASES}, ensure_ascii=False, indent=1).encode() + b"\n",
             "merge.py": (HERE / "merge.py").read_bytes(), "ski-01-back.png": (back_views / "ski-01-back.png").read_bytes()}
    for key in ("pants", "ski", "tshirt"):
        files[f"art/{key}.png"] = (trial / f"{key}-1-artwork-raw.png").read_bytes()
    for name in ("__init__.py", "zones.py", "render.py"):
        files["overlay/app/composition/" + name] = (ENGINE / name).read_bytes()
    bundle = {"format": "ido-composition-tuning-bundle-v1", "files": {n: base64.b64encode(b).decode() for n, b in files.items()},
              "pins": {n: hashlib.sha256(b).hexdigest() for n, b in files.items()}}
    raw = json.dumps(bundle, sort_keys=True).encode()
    (HERE / "bundle.json").write_bytes(raw)
    print({"files": len(files), "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()})


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
