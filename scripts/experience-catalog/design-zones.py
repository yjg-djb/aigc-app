"""Measured design zones of the 30 experience products, compiled to design-zones.json.

Every number is read from the store photo it applies to (front: public/experience-catalog-v1/<name>.png,
1254 px; back: back-views/<name>-back.jpg, 2048 px JPEG, AI-generated and labelled). Real size comes from
px_per_cm = measured garment width in pixels / its flat width in centimetres. A position that is not
listed here is not measured: the server keeps the whole-image path for it (POSITION_NOT_MEASURED),
never a guess. Run `python design-zones.py` to rewrite design-zones.json; `--check` verifies it.
"""
import hashlib
import json
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
FRONTS = HERE.parent.parent / "public" / "experience-catalog-v1"
BACKS = HERE / "back-views"
BASE = "https://staging.fcztcx.com/mobile-candidate/static/experience-catalog-v1/"
OUT = HERE / "design-zones.json"

APPAREL = ["数码直喷", "热转印", "电脑刺绣"]
PANTS = ["热转印", "电脑刺绣"]
SKI = ["热转印", "反光贴膜", "贴片刺绣"]
LASER = ["激光刻字"]


def area(option, view, cx, cy, w_cm, h_cm, ppc, processes, avoid=()):
    zone = {"kind": "area", "option": option, "view": view, "center_x": round(cx, 1), "center_y": round(cy, 1),
            "max_width_cm": w_cm, "max_height_cm": h_cm, "px_per_cm": round(ppc, 2), "processes": processes}
    if avoid: zone["avoid"] = [dict(zip(("left", "top", "right", "bottom"), box)) for box in avoid]
    return zone


def band(option, side, cx, cy, rx, ry, letter_px, letter_mm, arc, chars):
    return {"kind": "band", "option": option, "view": "front", "side": side, "center_x": cx, "center_y": cy, "radius_x": rx,
            "radius_y": ry, "letter_height_px": letter_px, "letter_height_mm": letter_mm, "max_arc_degrees": arc,
            "max_characters": chars, "processes": LASER}


def plate(option, view, cx, cy, w, h, letter_mm, chars, rotate=0):
    zone = {"kind": "plate", "option": option, "view": view, "center_x": cx, "center_y": cy, "width_px": w, "height_px": h,
            "letter_height_mm": letter_mm, "max_characters": chars, "processes": LASER}
    if rotate: zone["rotate_degrees"] = rotate
    return zone


# T-shirts. Front: neck centre x, collar top y, chest width px / flat chest cm. Back: same on the 2048 view.
# 左胸 = wearer's left = viewer's right; 正面居中 starts ~4 cm under the front neckline; 后背 under the back neck.
TEES = {  # name: (front cx, collar, ppc), (back cx, collar, ppc)
    "tshirt-01": ((650, 131, 942 / 58), (1005, 215, 1050 / 58)),
    "tshirt-02": ((632, 135, 735 / 60), (1000, 210, 1100 / 60)),
    "tshirt-03": ((630, 140, 730 / 54), (1000, 220, 1000 / 54)),
    "tshirt-04": ((628, 160, 725 / 60), (985, 260, 1070 / 60)),
    "tshirt-05": ((628, 140, 725 / 52), (1000, 230, 1040 / 52)),
}
POCKET_TEE03 = (700, 415, 855, 590)  # Chest patch pocket of tshirt-03.


def tee_zones(name):
    (fx, fy, fp), (bx, by, bp) = TEES[name]
    if name == "tshirt-03":  # Above the pocket, small; the centre print stays below it.
        chest = area("左胸", "front", 778, 360, 8, 4.5, fp, APPAREL, [POCKET_TEE03])
        centre = area("正面居中", "front", 630, 780, 24, 24, fp, APPAREL, [POCKET_TEE03])
    else:
        drop = 19 if name in ("tshirt-02", "tshirt-04") else 16  # Drop-shoulder cuts sit lower under the collar.
        chest = area("左胸", "front", fx + 10 * fp, fy + drop * fp, 10, 10, fp, APPAREL)
        centre = area("正面居中", "front", fx, fy + 27 * fp, 28, 30, fp, APPAREL)
    width = 24 if name == "tshirt-05" else 28  # tshirt-05: raglan seams close in at the shoulders.
    back = area("后背", "back", bx, by + (28 if name == "tshirt-05" else 27) * bp, width, 35, bp, APPAREL)
    return [(chest, name), (centre, name), (back, name + "-back")]  # 袖口: not measured.


# Pants. 左前腿 = wearer's left = viewer's right leg; 裤脚 on that leg; 右后口袋上方 = viewer's right on the back.
def pants_zones(name):
    front = {
        "pants-01": [area("左前腿", "front", 757, 500, 8, 8, 470 / 40, PANTS),
                     area("裤脚", "front", 805, 1075, 6, 4, 470 / 40, PANTS)],
        "pants-02": [area("左前腿", "front", 785, 480, 8, 8, 460 / 40, PANTS),
                     area("裤脚", "front", 804, 1090, 6, 4, 460 / 40, PANTS)],
        "pants-03": [area("左前腿", "front", 760, 835, 7, 5, 460 / 40, PANTS),  # Below the cargo pocket and the knee seam (y≈775).
                     area("裤脚", "front", 765, 1095, 6, 4, 460 / 40, PANTS)],
        "pants-04": [area("左前腿", "front", 785, 560, 8, 8, 470 / 40, PANTS)],  # 裤脚 is a rib cuff: not offered as a zone.
        "pants-05": [area("左前腿", "front", 815, 560, 6, 6, 402 / 40, PANTS, [(742, 250, 768, 700)]),  # Beside the pressed crease.
                     area("裤脚", "front", 855, 1100, 6, 4, 402 / 40, PANTS, [(745, 700, 775, 1180)])],
    }[name]
    back = {  # Between the waistband and the back pocket; darts and welts are kept clear.
        "pants-01": area("右后口袋上方", "back", 1175, 232, 4.5, 3, 780 / 40, PANTS, [(1228, 175, 1250, 300), (1105, 275, 1375, 325)]),
        "pants-02": area("右后口袋上方", "back", 1235, 295, 5, 2.5, 760 / 40, PANTS),
        "pants-03": area("右后口袋上方", "back", 1230, 420, 7, 5, 760 / 40, PANTS),  # No back pocket on this side: right hip.
        "pants-04": area("右后口袋上方", "back", 1255, 268, 6, 3, 760 / 40, PANTS),
        "pants-05": area("右后口袋上方", "back", 1250, 280, 4, 2.5, 780 / 40, PANTS, [(1180, 215, 1208, 345)]),
    }[name]
    return [(zone, name) for zone in front] + [(back, name + "-back")]


# Ski jackets. Front ppc = hem width px / 60 cm; back ppc likewise on the 2048 view. 左袖: not measured.
SKI_ZONES = {
    "ski-01": [area("左胸", "front", 740, 520, 9, 9, 752 / 60, SKI), area("后背", "back", 1010, 910, 26, 28, 982 / 60, SKI)],
    "ski-02": [area("左胸", "front", 775, 560, 7, 7, 618 / 60, SKI, [(660, 465, 700, 670)]),  # Chest pocket zip.
               area("后背", "back", 1017, 1004, 26, 28, 1049 / 60, SKI)],
    "ski-03": [area("左胸", "front", 720, 519, 8, 8, 645 / 60, SKI), area("后背", "back", 1005, 1020, 26, 28, 1055 / 60, SKI)],
    "ski-04": [area("左胸", "front", 734, 510, 8, 8, 750 / 60, SKI), area("后背", "back", 1010, 924, 26, 28, 1084 / 60, SKI)],
    "ski-05": [area("左胸", "front", 770, 537, 7, 7, 743 / 60, SKI, [(665, 450, 700, 645)]),  # Chest pocket zip.
               area("后背", "back", 1005, 926, 26, 28, 1040 / 60, SKI)],
}

# Jewellery. Bands: the circle at the lettering's mid-height projects to an ellipse; inner = far wall.
JEWELLERY = {
    "ring-01": [(band("外侧", "outer", 622, 606, 357, 162, 40, 1.2, 60, 12), "ring-01"),
                (band("内侧", "inner", 625, 600, 300, 155, 36, 1.0, 50, 10), "ring-01")],
    # ring-02: the wave band follows no circle; inner lettering is not measured (whole-image path).
    "ring-03": [(band("内侧", "inner", 628, 570, 360, 135, 30, 0.7, 40, 6), "ring-03")],
    # ring-04: tilted signet, no horizontal circle to measure; not measured.
    "ring-05": [(band("内侧", "inner", 575, 586, 350, 158, 36, 1.0, 50, 10), "ring-05")],
    # bracelet-01: the thin wire shows ~16 px of inner wall and its outer front is the opening; not measured.
    "bracelet-02": [(plate("圆牌正面", "front", 631, 958, 110, 56, 2, 8), "bracelet-02")],  # 圆牌背面: no back photo yet.
    "bracelet-04": [(plate("金属扣条", "front", 628, 822, 280, 46, 2.5, 14), "bracelet-04")],
    "bracelet-05": [(band("外侧", "outer", 642, 514, 437, 276, 54, 4.0, 60, 12), "bracelet-05")],  # Inner back is the opening.
    "necklace-01": [(plate("吊坠背面", "pendant_back", 1045, 1135, 520, 250, 2, 10), "necklace-01-pendant-back")],
    "necklace-02": [(plate("吊坠背面", "pendant_back", 1024, 1430, 300, 110, 1.5, 6), "necklace-02-pendant-back")],
    "necklace-05": [(plate("吊坠背面", "pendant_back", 1024, 1213, 330, 200, 2, 8), "necklace-05-pendant-back")],
}


def photo(image):
    back = image.endswith("-back")
    suffix, mime = (".jpg", "image/jpeg") if back else (".png", "image/png")
    path = (BACKS if back else FRONTS) / (image + suffix)
    entry = {"url": BASE + image + suffix, "sha256": hashlib.sha256(path.read_bytes()).hexdigest(), "mime_type": mime}
    if back: entry["provenance_marked"] = True
    return entry


def compile_zones():
    products = {}
    for name in TEES: products[name] = tee_zones(name)
    for n in range(1, 6): products["pants-0%d" % n] = pants_zones("pants-0%d" % n)
    for name, zones in SKI_ZONES.items():
        products[name] = [(zone, name + ("-back" if zone["view"] == "back" else "")) for zone in zones]
    products.update(JEWELLERY)
    return {"format": "ido-experience-design-zones-v1", "photoBase": BASE,
            "products": {name: [{**zone, "photo": photo(image)} for zone, image in zones] for name, zones in sorted(products.items())}}


if __name__ == "__main__":
    text = json.dumps(compile_zones(), ensure_ascii=False, indent=1) + "\n"
    if sys.argv[1:] == ["--check"]:
        if OUT.read_text(encoding="utf-8") != text: raise SystemExit("design-zones.json is stale")
    else:
        OUT.write_text(text, encoding="utf-8", newline="\n")
    print(OUT.name, hashlib.sha256(text.encode()).hexdigest())
