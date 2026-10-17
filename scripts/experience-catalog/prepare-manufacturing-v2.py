"""Build manufacturing-plan-v2.json (plan v1 + measured design zones + the 7 approved jewellery corrections)
and embed both plans in update-manufacturing-v2.py. Local only; never connects to a server.

Corrections approved by the user on 2026-10-18:
  NECKLACE-03, NECKLACE-04, BRACELET-03  plating only (no engraving surface in their photos)
  RING-02, RING-03                       inner engraving only; RING-03 at most 6 characters (thin band)
  BRACELET-02                            engraving on the disc: 圆牌正面 / 圆牌背面
  BRACELET-04                            engraving on the metal bar: 金属扣条
"""
import copy
import hashlib
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
V1 = json.loads((HERE / "manufacturing-plan.json").read_bytes())
ZONES = json.loads((HERE / "design-zones.json").read_bytes())["products"]
POSITION = "engraving_position"
PLATING = dict(key="plating_color", label="电镀颜色", options=["原色银", "18K 金色", "玫瑰金色"])
CORRECTIONS = {
    "IDO-EXP-NECKLACE-03": "plating", "IDO-EXP-NECKLACE-04": "plating", "IDO-EXP-BRACELET-03": "plating",
    "IDO-EXP-RING-02": ["内侧"], "IDO-EXP-RING-03": ["内侧"],
    "IDO-EXP-BRACELET-02": ["圆牌正面", "圆牌背面"], "IDO-EXP-BRACELET-04": ["金属扣条"],
}
LIMITS = {"IDO-EXP-RING-03": dict(key="engraving_limit", label="刻字上限", value="最多 6 个字符")}


def corrected(template):
    item = copy.deepcopy(template)
    change = CORRECTIONS.get(item["sku"])
    if change == "plating":
        assert item["manufacturing_rules"]["required_materials"] == ["925 银"]
        item["editable_attributes"] = [dict(PLATING)]
        item["manufacturing_rules"]["allowed_processes"] = ["电镀换色"]
        item["manufacturing_rules"]["quality_checks"] = [c for c in item["manufacturing_rules"]["quality_checks"] if c != "刻字清晰度"]
    elif change:
        [position] = [a for a in item["editable_attributes"] if a["key"] == POSITION]
        position["options"] = change
    if item["sku"] in LIMITS: item["fixed_attributes"].append(dict(LIMITS[item["sku"]]))
    name = item["sku"].split("-", 2)[2].lower()  # IDO-EXP-TSHIRT-01 -> tshirt-01
    zones = ZONES.get(name, [])
    options = {o for a in item["editable_attributes"] for o in a.get("options", [])}
    processes = set(item["manufacturing_rules"]["allowed_processes"])
    for zone in zones:
        assert zone["option"] in options and set(zone["processes"]) <= processes, (name, zone["option"])
    if zones: item["manufacturing_rules"]["design_zones"] = zones
    return item


def main():
    templates = [corrected(item) for item in V1["templates"]]
    plan = dict(V1, format="ido-experience-manufacturing-plan-v2", basePlan="manufacturing-plan.json",
                designZones="design-zones.json", templates=templates)
    raw = (json.dumps(plan, ensure_ascii=False, indent=2) + "\n").encode()
    (HERE / "manufacturing-plan-v2.json").write_bytes(raw)
    v1_raw = (HERE / "manufacturing-plan.json").read_bytes()
    updater = HERE / "update-manufacturing-v2.py"
    text = updater.read_bytes().decode()
    quote = "'" * 3
    for name, body in (("V1", v1_raw), ("V2", raw)):
        decoded = body.decode()
        assert quote not in decoded and "\\" not in decoded
        start, end = text.index(name + '_SHA256 = "'), text.index("# end " + name)
        text = text[:start] + name + '_SHA256 = "' + hashlib.sha256(body).hexdigest() + '"\n' + name + "_TEXT = r" + quote + decoded + quote + "\n" + text[end:]
    compile(text, updater.name, "exec")
    updater.write_bytes(text.encode())
    changed = sum(a != b for a, b in zip(V1["templates"], templates))
    print("plan-v2", len(raw), hashlib.sha256(raw).hexdigest(), "changed", changed,
          "zones", sum(len(t["manufacturing_rules"].get("design_zones", [])) for t in templates))


if __name__ == "__main__":
    main()
