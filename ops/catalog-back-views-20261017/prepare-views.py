"""Write views.json: the 18 missing views (apparel backs, pendant backs) with the store front photo as reference.

Local only. Ring and bracelet inner faces are visible in the existing photos, so they need no new view.
The pearl pendant (NECKLACE-03) and the open wire triangle (NECKLACE-04) have no engravable back, so no view either.
"""
import hashlib
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
catalog = json.loads((ROOT / "scripts/experience-catalog/catalog-manifest.json").read_bytes())
ORIGIN = "https://staging.fcztcx.com"

COMMON = ("构图、拍摄角度、光线、阴影和纯色浅灰背景与参考图完全一致，商品居中、完整、平整，"
          "单件商品，像同一次棚拍的另一张照片。")
CLOSE_UP = "近景特写：吊坠位于画面中央、约占画面一半，链条自然延伸出画面；纯色浅灰背景、柔和棚拍光线和金属质感与参考图一致，单件商品。"
NEGATIVE = "任何新增图案、文字、标志、刺绣、印花，模特，人体，衣架，多件商品，拼图，边框，夸张褶皱，改变颜色或面料"
PROMPTS = {
    "TSHIRT": ("参考图是这件T恤正面平铺的商品照。请生成同一件T恤的背面平铺照：颜色、面料纹理、圆领的后领口、肩线、袖长和袖口、"
               "下摆与参考图完全一致；背面是干净的纯色，没有任何图案。"),
    "PANTS": ("参考图是这条长裤正面平铺的商品照。请生成同一条长裤的背面平铺照：颜色、面料、裤型、裤长、裤脚和腰头与参考图完全一致，"
              "按这类裤子常见的结构呈现后腰、后口袋和后中缝；背面没有任何图案或标签。"),
    "SKI": ("参考图是这件滑雪服正面平铺的商品照。请生成同一件滑雪服的背面平铺照：颜色、面料光泽、连帽外形、肩部和袖子的拼接线、"
            "袖口魔术贴、下摆与参考图完全一致；背面没有图案、标志或反光条。"),
    "NECKLACE": ("参考图是这条项链的商品照。请生成同一枚吊坠背面的特写商品照：吊坠形状、尺寸比例、金属颜色和抛光质感与参考图完全一致，"
                 "背面没有任何刻字或花纹，可以看到与参考图相同的链条和吊环。"),
}
VIEW = {"TSHIRT": "back", "PANTS": "back", "SKI": "back", "NECKLACE": "pendant_back"}
SKIP = {"IDO-EXP-NECKLACE-03", "IDO-EXP-NECKLACE-04"}
PENDANT = {  # What the back of each remaining pendant physically is.
    "IDO-EXP-NECKLACE-01": "吊坠是一枚圆形金属牌，背面是平整的圆形金属面。",
    "IDO-EXP-NECKLACE-02": "吊坠是一颗实心金属水滴，背面是与正面同样饱满的水滴曲面。",
    "IDO-EXP-NECKLACE-05": "吊坠是镶在金属包边里的方形宝石，背面是包边的平整金属底托，可以看到底托边缘和宝石轮廓，不出现宝石正面的切面。",
}


def uuid(text: str) -> str:
    hexa = hashlib.sha256(text.encode()).hexdigest()
    return f"{hexa[:8]}-{hexa[8:12]}-4{hexa[13:16]}-a{hexa[17:20]}-{hexa[20:32]}"


views = []
for product in sorted(catalog["products"], key=lambda row: row["sku"]):
    kind = product["sku"].split("-")[2]
    if kind not in PROMPTS or product["sku"] in SKIP:
        continue
    cover = product["cover_url"] if product["cover_url"].startswith("https://") else ORIGIN + product["cover_url"]
    stem = cover.rsplit("/", 1)[1].removesuffix(".png")
    views.append({"key": stem + "-" + VIEW[kind].replace("_", "-"), "sku": product["sku"], "productId": product["id"], "name": product["name"],
                  "view": VIEW[kind], "reference": cover, "prompt": PROMPTS[kind] + PENDANT.get(product["sku"], "") + (CLOSE_UP if kind == "NECKLACE" else COMMON), "negative": NEGATIVE})
assert len(views) == 18, len(views)
raw = json.dumps({"format": "ido-catalog-back-views-v1", "user": uuid("catalog-back-views-20261017"), "views": views},
                 ensure_ascii=False, indent=1).encode() + b"\n"
(HERE / "views.json").write_bytes(raw)
print(len(views), hashlib.sha256(raw).hexdigest())
