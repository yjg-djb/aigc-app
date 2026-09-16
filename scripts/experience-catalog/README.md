# 体验商品目录 · 2026-09-16

已导入 staging：3 家体验店、30 款商品、93 个规格。每款独立生成 1 张商品图，六类各 5 款。

| 店铺 | 商品 | 数量 |
| --- | --- | ---: |
| 日常衣橱 · 体验店 | T恤、长裤 | 10 |
| 雪线户外 · 体验店 | 滑雪服 | 5 |
| 微光首饰 · 体验店 | 戒指、项链、手环 | 15 |

在线总览：https://staging.fcztcx.com/mobile-candidate/static/experience-catalog-v1/index.html

连接 staging 的 APP 可刷新商品列表，或搜索“体验店”及商品名称。商品具有测试价格、规格和库存，每个规格初始库存 50。图片、描述均标记为 AI 生成体验内容，不代表实际商品或发货承诺。

## 素材与生成记录

- 生成方式：内置 image_gen，每款独立生成，未调用备用 CLI。
- 30 张原始 PNG：`public/experience-catalog-v1/`，保持生成结果原尺寸。
- 提示词集及商品创意：`products-source.json`。
- 原始生成文件映射：`generated-files.json`。
- 商品、店铺、分类、规格及图片校验值：`catalog-manifest.json`。
- 本地预览入口：`public/experience-catalog-v1/index.html`。

## 导入与验收

- `prepare.py` 只准备目录、SQL、预览页，不连接服务器。
- `catalog.sql` 仅新增指定测试数据，执行前核对数据库、schema 与冲突；遇到已存在数据拒绝重复导入。
- 导入前事务演练后回滚，静态文件逐一验证后才正式提交数据库。
- 服务器只新增素材目录和对应 nginx 静态 include；原配置已备份，未替换应用代码或执行迁移。
- `delivery/import-receipt.json`：实际提交回执，30 张图和 1 个总览页的服务器 HTTPS 内容校验通过。
- `delivery/public-verification.json`：公开商品列表、30 个详情、93 个规格的价格/库存/图片/归属及 3 家店铺搜索验收，健康接口 ready。
- 当前 schema：`0123_management_account_domains`。

没有创建登录账号或修改现有账号权限，没有覆盖既有业务数据，没有触发支付、发货或安装包构建。店铺当前为无 owner 的体验目录；登录店铺后台仍需独立管理身份及店铺授权。本次验证覆盖公开服务端接口与素材，不代表完成真机登录、下单、支付、试穿或创作验收。`testOnly` 为数据标识，本次未验证支付网关是否按该标识拦截付款。

`delivery/ido-experience-20260916-v1.zip` 为素材与目录数据归档，不是 APP 安装包。不要直接重新执行 importer；线上已成功导入，调整应另行准备可审查的增量变更。

## 首页店铺分享补充 · experience-sharing-20260916-v1

用户随后明确要求首页以店铺身份分享，并关联对应商品。本次新增：

- 30 条公开体验分享，每款商品 1 条，分别显示对应店铺名称和头像；关联商品严格属于该店。
- 3 个 `account_domain=store` 的无登录展示资料，未绑定 identity issuer/subject，未新增登录凭据、管理账号、店铺 owner 或权限。展示资料与店铺的映射保存在 `sharing-manifest.json` 以及内容 payload 中。这是测试目录的展示身份，不能当成商家登录发布能力验收。
- 30 条素材记录及 30 条 `system / staging_fixture_import` 发布事件，明确记录用户授权的测试数据导入，不冒充真人商家操作或阿里云审核结果。未制造点赞、评论或关注数据。
- 市场配置版本 2 新增 3 张店铺卡、6 个分类专题，保留旧版 5 个栏目，旧版完整保留供回退。当前客户端是否呈现这些栏目取决于安装版本；本工作区的 ConnectedMarketScreen 当前只渲染商品网格，配置入库不等同于卡片已显示。
- 3 个店铺 logo 和 30 个商品 cover 改用指向原文件的站内路径，修复公开搜索的图片过滤；原图和其他规格数据未改变。因此初版 catalog-manifest 中 cover_url 的绝对地址与当前数据库表示不同，但对应同一素材。

文件：`prepare-sharing.py`、`sharing.sql`、`sharing-manifest.json`、`verify-sharing.py`。

实际导入回执在 `delivery/sharing-import-receipt.json`，服务器备份在 `/var/backups/ido-experience-sharing-20260916-v1/`。事务演练通过后才正式提交；重复执行拒绝覆盖。

导入后已执行 `sharing-market-sequence.sql`，把市场自动版本号序列向前校正到已用版本，避免后续正常发布与显式导入的版本 2 冲突；不降低序列、不修改已有版本。

公开接口验收见 `delivery/sharing-public-verification.json`：遍历 4 页共 38 条内容（30 新增、8 原有），全部新分享的作者、头像、封面、商品详情及所属店铺一致；93 个规格可读；三店搜索和 30 款商品搜索图片均非空。分享流快照保存在 `delivery/sharing-feed-snapshot.json`。使用移动端实际解码器复核的结果在 `delivery/sharing-mobile-decoder.json`。

没有发布 APP 代码或构建安装包。当前工作区移动端的作者主页仍使用通用作者展示、商品详情内店铺页仍关闭关联搜索；本次没有把这些页面宣称为完整店铺主页。首页的“关联商品”直接进入真实商品详情链路有公开接口和解码器证据，完整真机点击体验仍待验证。

## 手机素材派生图 · experience-mobile-images-20260916-v1

`prepare-mobile-images.ps1` 核对原文件 SHA 后生成 30 张 960×960 JPEG 手机派生图，原 PNG 保持不变。总计 1,602,918 字节，原图为 46,725,624 字节。`mobile-images-manifest.json` 记录来源与输出 SHA；`install-mobile-images.py` 只新增这些静态地址并备份 nginx 配置；`verify-mobile-images.mjs` 已逐张在线校验，结果位于 `delivery/mobile-images-verification.json`。

派生图为有损 JPEG，只供小卡片使用。公共目录、首页大图、商品详情和创作素材保留原 PNG 地址；显式标记为缩略图的组件，根据实际显示尺寸乘屏幕密度，在需求不超过 960×960 像素时选用上述已验证派生图。缩略图读取失败时尝试原图；未知素材、其它域名及带签名参数的地址不改写。此能力需要更新手机包；没有自动更新旧安装包。界面修复和过期测试作品处理记录见 `docs/parallel/2026-09-16/B39-ui-media-repair.md` 及 `B40-media-quality-followup.md`。
