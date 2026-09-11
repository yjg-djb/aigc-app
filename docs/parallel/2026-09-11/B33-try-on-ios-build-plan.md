# B33：现有 UI 的系统模特试穿 iPhone 测试包准备

状态：用户已提出条件式构建要求——先核对「IDO｜后续功能开发」的支付是否跑通，支付完成后与 UI/试穿汇总构建。当前核对证据尚不满足该前提，继续保留本地准备；未上传、未创建云任务、未构建 IPA/APK。

## 支付完成条件核对

支付任务后续同步用户首期范围：先打通支付宝，微信和其他支付后续完善。本轮支付验收前提仅指支付宝闭环完成，微信不再作为阻塞项。该同步不代表支付宝已验收，也不启动上传或构建；当前继续保留 `05582f80` UI/试穿基线，由支付任务负责支付宝接入和隔离验证准备。

- 已核对支付任务的 `docs/parallel/2026-09-10/支付宝服务器部署接续.md`、`alipay-staging-progress.json`，以及其独立整合目录的 `Alipay-post-private-image-acceptance.json`。服务端支付宝签名与健康检查有通过记录，但记录明确 `realPaymentExecuted=false`、`realDevicePaymentAccepted=false`；退款执行未开放。
- 支付任务记录明确 iOS 原生接入未完成；独立 Android 验证应用已有本地编译证据，仍缺平台登记和真机支付验收。不能将服务器就绪或 APK 编译成功当成 iPhone 支付全流程完成。
- 当前待打包主 App 的 `alipay-app-sdk`、`wechat-open-sdk` 均为 `spike-required`；`physicalPaymentAdapter` 实际返回 `registry-not-approved`，没有可用的支付宝/微信原生拉起实现。
- 支付任务已回复确认上述卡点仍未解除，没有已验收可直接合并的移动端支付提交。其 2026-09-11 17:20:48（北京时间）只读复核记录 `Alipay-prebuild-public-health.json` 显示：当前 0119 / `d8a7f8118552913513b1ddb9043ed67d14c65fc0` 服务就绪，支付宝 `configured=true`、`workerReady=true`；仍不构成钱包支付、返回和服务端订单确认的端到端验收。该记录位于支付任务 `.tmp/alipay-ai-integration/docs/parallel/2026-09-11/`。
- 只有支付前提满足并汇总对应已验收移动端改动后，才可执行用户本次条件式构建要求；如果源码改变，需要重新封存上传清单，不能继续使用本节下方旧的 05582f80 输入。此次核对没有改 UI、调用支付或生成模型、操作服务器或构建安装包。

## 固定方案

- 移动端源码：`05582f80e0e60cde09dc7d303db281baa1ea48f1`，包含 B31 标注的底部安全区、标签居中、完整模特和关联商品高度修复，以及 B32 原控件单件/多件试穿接线。
- 本轮打包准备没有修改移动端代码、UI、Logo、原生依赖或 Expo 配置；现有包 `0.1.0 (5)` 不会自动得到此次源码更新。
- EAS 项目：`@ido_pp/ai-personalization-mobile`，projectId `e7b675bc-a14b-4ff1-9f91-4cfaf08562d3`；`ios / internal-release / internal`，`com.fcztcx.mobile`，复用现有 AD_HOC 签名。
- 目标为之前安装 IDO 的唯一登记且启用的 iPhone。只读 EAS 记录最新 iOS 构建为 `541fa3b3-5c09-4dda-8458-854618d91ff3`、build 5；下一次预计为 `0.1.0 (6)`，实际编号由远程自增决定。
- 申请范围仅一次新 iOS 构建及其源码上传。失败后新建云重试仍需再次批准；不构建 Android、不发布 OTA、不改签名、不增加模型额度。

## 已准备的输入和检查

- 精确移动端文件 658 个，共 11,796,426 字节；不含服务器源码、凭据、签名、私密环境文件或本地日志。
- 本地源码 ZIP：9,795,044 字节，SHA-256 `db3624d846e4152ba09a7af25a681f6c5dec8cb64450930ca28c779d4ed881cf`。
- [上传清单](B33-mobile-upload-manifest.json) SHA-256：`42047b0ce26a82469b9855711fdedb276e4e09f8aa91d4ee62568018354a0a1a`；Git blobs、解压源目录和 EAS 离线复制目录核对一致。
- 已有守卫仅更新固定清单路径和摘要；`--check` 通过，`cliExecuted=false`。iOS 签名/上传守卫 25 项本地测试通过。
- iOS Metro/Hermes 本地脚本导出通过，含试穿入口和 0119 兼容字符串；不是原生安装包或真机执行证明。
- 同一固定源码已通过的 74 项组件、11 项试穿单元、901 项移动契约、TypeScript、guardrails、staging binding，以及 10 组 DOM 排版检查，见 [B32 交接](B32-try-on-ui-integration.md)。本轮未重复计为新增测试。
- 详细摘要：[B33-build-preflight.json](B33-build-preflight.json)。完整实时签名关联由既有构建守卫在批准后的执行中核验；如不匹配则停止，不创建或更新签名。

## 后端边界

2026-09-11 17:11:57（北京时间）独立无凭据 GET：health/readiness 均 200，readiness=ready，数据库和预期 schema 均 `0119_display_try_on_candidate`，release `d8a7f8118552913513b1ddb9043ed67d14c65fc0`，合同 `2026-09-05-b80`，未登录账户接口 401。独立 `agentApp` 回执为 ready，worker.failed=false、stale=false。

旧通用 AI 的 `workerReleaseCompatible=null`；原 AI scope 严格检查仍保持。实际 Studio/Create 使用账户校验和 `/api/ai/agent-tasks/session` 及 drafts/submit 托管接口，试穿来源走 `/api/ai/try-on`。后端任务确认 companion 主动关闭旧 Worker，并在托管任务提交时检查独立 Agent 快照。公开健康就绪不等于认证请求或真实出图已验收。

本人相册原生能力仍未实现/验证，本包不能宣称支持上传本人照片。两条旧 held 记录的账务审计由 AI 任务继续处理；本轮没有取消、退款、加额度或真实模型/审核调用。

AI 任务补充确认：历史 image3/used3 并非现用额度。用户此前已经将现用图片/视觉/文字各项上限扩到 10，阿里图片审核仍为原批准的 20 次总额；本次部署保留该授权，有效期到 2026-09-12 08:00（北京时间）。早前 used=0 不能当作当前余额，开始真机生成前仍需只读确认剩余及未决次数；构建无需因此加额度。

## 批准后验收

在现有画布检查默认/切换模特、作品/收藏/购物车来源、单件与上衣裤子同模特组合、原画框显示结果及返回恢复。真实 iPhone 安装和出图要取得实际回执，不能用本地夹具代替。若验收所需模型或审核额度不足，由 AI 任务处理其相应授权，安装包构建许可不包含加额度或由本任务代发真实生成。
