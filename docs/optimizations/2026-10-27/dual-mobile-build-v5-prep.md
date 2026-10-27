# iOS build 26 / 安卓 versionCode 18（v5）：真机修复 + 两轮审查（已封存，待批准）

状态：源码已封存、离线检查通过；**尚未获得构建批准，未上传、未构建**。取代 v4（c1fca4fdb，未构建）。每个平台需用户单独批准，每个平台一个云任务，失败不自动重试。候选沿用 ADR-0012（截止 2026-11-02T11:00:00Z）。

## 封存输入
- 源码提交 44e248fbf83730654b64831ce5a0f6583d42ec04，864 个文件，13542986 字节；input.zip sha256 a1a2b2da561b10c642ab14fabfca05a78dac15c12d03a378371256ab7ed16b4d（Git blob 已复核）。
- 上传清单 dual-mobile-build-v5-upload-manifest.json，sha256 45fba3a5a1462975f400166f71caf986dacb137f49edb98966256fa4a7fec1a6；EAS NoVcs 副本逐字节一致。
- 启动器 scripts/eas-dual-mobile-build-20261027-v2.cjs，回归 5/5；两端 --check 为 offline-source-verified。
- 与 build 25/17（8a902b31e）相比无原生依赖或配置变化（package.json、app.config、plugins、modules 未改）。

## 本包内容（自 build 25/17）
- 真机问题：默认模特随包缩略图；展示场景正方形；相册/本人照片上传修复；图片附件进输入框。
- 属性设置“商品属性未能加载”修复（每页规格数超过上限）；模特小图失败自动改读原图。
- 主界面审查：关联商品展开不透字、计数为 0 显示文字、可定制角标、统一价格 ¥1,199、IDO 号、作品以商品命名、“浏览记录”。
- 子页面审查 D1–D8、B2–B4：商品详情不显示“待店铺补充”、店铺页、浅色搜索、发布页、手机号脱敏、黑色选中、草稿缩略图、作品购买页与详情一致、统一价格、缩略图加载。
- B3（首页点店铺头像进店铺页）需要下一次服务端发布返回 store_id；在此之前仍打开创作者页。

## 已通过的检查（2026-10-27）
verify-display-images（30/30）、check-mobile-checkout-readiness（passed，commerce-checkout-v2，只读）、check-mobile-guardrails、移动端 typecheck、APP 测试 1394/1394、APP 脚本测试（提交树）1838/1838、launcher 回归 5/5、两端 launcher --check。未真机验证。

## 批准后执行（每个平台一次，使用含 node 目录的完整 PATH）
```
node scripts/eas-dual-mobile-build-20261027-v2.cjs --execute ios
node scripts/eas-dual-mobile-build-20261027-v2.cjs --execute android
```
