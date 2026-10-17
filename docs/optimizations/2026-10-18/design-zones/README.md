# 体验商品设计区域（plan v2）

数据源：`scripts/experience-catalog/design-zones.py`（测量值）→ `design-zones.json`（含照片 sha256）→ `prepare-manufacturing-v2.py` → `manufacturing-plan-v2.json`。
验证图（本目录 *.jpg）由 `render-zone-sheets.py` 用引擎自己的合成代码生成，没有调用任何模型：左图红框 = 区域最大尺寸，蓝框 = 避让区（口袋、拉链、褶线、省道），右图 = 按生产方式放置的样例图案/刻字特写。

## 覆盖（49 个区域，28 个模板变更）

| 品类 | 已测量位置 | 未测量（保持整图生成路径） |
|---|---|---|
| T 恤 ×5 | 左胸、正面居中、后背 | 袖口 |
| 长裤 ×5 | 左前腿、右后口袋上方、裤脚（束脚裤除外） | 束脚裤裤脚（罗纹） |
| 滑雪服 ×5 | 左胸、后背 | 左袖 |
| 戒指 | ring-01 内/外侧；ring-03、ring-05 内侧 | ring-02（波浪圈无圆可测）、ring-04（倾斜印面） |
| 手环 | bracelet-02 圆牌正面；bracelet-04 金属扣条；bracelet-05 外侧 | bracelet-01（细圆线、正面是开口）；圆牌背面（无背面照） |
| 项链 | 01、02、05 吊坠背面 | — |

## 已批准的首饰修正

- 项链 03/04、手环 03：只做电镀换色（可选「原色银 / 18K 金色 / 玫瑰金色」），不再提供刻字。
- 戒指 02/03：只刻内侧；戒指 03 最多 6 个字符（写入固定属性「刻字上限」）。
- 手环 02：刻字位置改为「圆牌正面 / 圆牌背面」；手环 04：「金属扣条」。

## 背面照

18 张 AI 生成背面照（JPEG 2048²，带「AI生成」标识）由 `install-back-views.py` 发布到
`/mobile-candidate/static/experience-catalog-v1/<名称>-back.jpg`，区域里标记 `provenance_marked: true`，引擎不再叠加第二个标识。
发布只新增 nginx 路由，不改商品、价格或图库数据。

## 引擎改动

- `CompositionPhoto.provenance_marked`：照片本身已带标识时不重复加标识，回执仍记 `provenance_label: true`。
- 深色面料的明暗图加了下限（`(v+60)/(mean+60)`），白墨在黑 T、深灰上不再出现斑块。
