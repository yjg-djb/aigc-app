# 完整消费者页面真机包 · B10

源码提交：`3a30f22513bf31e6958ecf0a86c030a498a39190`。

本轮包含五个主入口及搜索、作品详情、创作者摘要、关联商品、评论、模板与属性、设计师备注、人物照片说明、展示商品小卡、商品详情/规格、购物车、结算/地址、订单/待评价、售后、个人资料/隐私、通知、钱包、功能页、历史、发布等子页面与浮层。登录受限操作会自动转到真实登录流程，成功后返回原目标，取消后可重试。

## 构建输入

- 既有EAS项目：`ido_pp/ai-personalization-mobile`，项目ID `e7b675bc-a14b-4ff1-9f91-4cfaf08562d3`。
- Android应用ID：`com.fcztcx.mobile`；profile `internal-release`，内部分发APK，使用已有签名并递增远端版本号。
- 文件清单：[B10-mobile-upload-manifest.json](B10-mobile-upload-manifest.json)，455文件，清单SHA256 `74c5eb44c40e21e23886d3358705e55053ded639ab435626d3ce212a6ff2d764`。
- 源码包8,576,177字节，SHA256 `9a27a1a45e082ce76a206a63354346a496474ef0cc3da705e5cb2822fb645bb7`。
- 原始Git文件、离线提取目录、EAS CLI实际复制目录已逐文件一致核对；封装过程网络调用0、云构建调用0。
- 已排除服务器代码、环境文件、凭据、签名与日志。源码包是构建输入，不是可安装应用。

## 当前验证与限制

- TypeScript、mobile-guardrails与staging-build-binding通过。
- 1670项移动端单元/契约、101项组件交互通过。
- 18类页面×3宽度共54项布局检查通过；17类弹层×2字号共34项检查通过。
- 浏览器布局检查使用实际组件与受控本地数据；不能当作Android/iOS原生、键盘、Safe Area或业务成功证据。
- [完整Figma覆盖表](../../design/2026-09-09-consumer-figma-coverage.md)逐项保留未接服务及设计差异。真实视频、AI生成/试穿、短信/第三方登录、钱包和售后等未接服务不能认定为可用。
- [服务器登录主题更新](../../../ops/mobile-login-theme/CANDIDATE-UPDATE.md) V2 已由用户执行成功，回执为 `login-theme-active-loopback-verified`，账号、realm 和 Nginx 未改。13:04 公网确认 `ido-consumer` 新主题、真实未登录表单、固定 CSS/PNG 摘要，以及主站、候选 ready/feed/market、衣橱素材均正常。V2 修复设计 PNG 超过 edge 响应限制的问题，4项测试含15项真实代理用例及独立审查通过。继承的 PatternFly 样式无压缩请求仍502（原有问题），13:08 两次浏览器式 gzip 协商均200，解压后完整文件摘要一致。记录：`.tmp/login-theme-20260909/public-v2-probe.json` 与 `patternfly-negotiation.json`。公网资源校验不等于真机布局或账号登录成功，真实手机登录和返回流程仍待验收。
- 本轮Android构建已于12:05完成，远端versionCode=5，构建ID `b882f456-91e4-48ac-b15c-17a98ea9ec6f`。APK已下载并通过官方apksigner及环境绑定静态核验；本轮真机验收尚未执行，旧版本code4不能当作本轮交付。
- 先前自动审批拒绝之后，用户明确回复“允许”455文件上传指定EAS项目及现有签名构建。本次经正常审批提交成功，仅提交一次；没有换上传路径绕过。[构建页面](https://expo.dev/accounts/ido_pp/projects/ai-personalization-mobile/builds/b882f456-91e4-48ac-b15c-17a98ea9ec6f)。
- [35项页面/弹层/登录预览](http://127.0.0.1:4319/acceptance.html)可在当前电脑查看；是本地布局预览，不是安装包或已上线服务。

## Android安装包

- 版本`0.1.0 (5)`，应用ID`com.fcztcx.mobile`，76,196,253字节。
- 此文件为 Android APK，不能在 iPhone 安装；本轮没有交付 iOS 安装包。
- 本地文件：`.tmp/ui-build-3a30f22/android-artifacts/ido-internal-release-0.1.0-5.apk`。
- SHA256：`2e4ed0a4c6cef71b0e8852459b10a02949ede6ff0c00c9f76dc585c41a4d8f59`。
- 签名证书SHA256：`53d355c6a907865fd6bffec1a8ac18d8c192f1cd90329a1e09cb4fc0bc9d42ba`，与既有内测包一致；签名v2验证通过。
- 非debug，无DevLauncher activities，OTA关闭；候选API、issuer、callback绑定匹配。完整静态报告：`.tmp/ui-build-3a30f22/android-artifact-review.json`。
- 安装包核验与服务器更新独立：APK构建成功不能证明服务已恢复、手机已安装或登录流程已通过。

## 真机验收顺序

1. 安装标有本轮构建ID与版本号的新包，先确认首页、创作、展示、市场、我的。
2. 首页→搜索/作品/作者/评论/关联商品→商品详情→规格；返回后确认原页面状态。
3. 创作→模板/属性/四向视角/备注；展示→人物/本人照片说明/搭配商品小卡；检查每个关闭与返回入口。
4. 市场→商品→规格→购物车→结算→收货地址→订单→售后/待评价；未开放服务应停在真实状态，不能产生假成功。
5. 我的→作品/收藏筛选、发布、订单、历史、钱包、功能、通知、资料与隐私设置。
6. 退出登录后触发受限功能，确认自动跳转真实登录页、正确账号能返回原目标、取消能回退；登录主题安装后核对提供的Logo/渐变/卡片设计。
7. 用手机默认字号与大字号、打开键盘、系统返回手势逐页核对遮挡、留白、按钮、滚动和安全区。
