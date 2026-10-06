# 2026-10-07 支付宝购买链路接续

## 结论

服务端已经报告支付宝签名/查单运行就绪；手机第 18 版没有支付宝原生模块，旧内部例外已过期。当前仍不能宣称主包可付款，也不能把内部构建或本地合成交易当作真实到账验收。

用户本轮授权继续打通。按仓库规则完成可独立推进的检查和修复，下一步具体候选见 [ADR-0006](../../adr/ADR-0006-支付宝购买流程内部验收候选.md)，状态 Proposed。没有恢复过期例外、改 SDK registry 状态、添加原生依赖或启动安装包构建。

## 本轮修复

旧公开预检在只有通用 `paymentConfigured/refundConfigured=true`、没有支付宝状态时也返回 passed。新增回归复现旧行为，然后修复 `servicePreflight.mjs`：健康和就绪两个接口都必须报告固定支付宝 contract、configured、workerReady，且 stopping=false。缺失、错误类型、错误渠道、错误 contract 或任一快照异常均阻断。

`refundSigningAllowed` 明确为未知，不能从 `refundConfigured=true` 推断。公共预检通过仍不代表商户登记、真实登录、设备支付或退款通过；现有这些验收字段保持 false。

## 当前现场证据

2026-10-07 00:50:44（北京时间）的 [公开只读观察](alipay-connect-evidence/public-service-observation.json) 来自修复后的预检：健康和就绪 HTTP 200、匿名账户 HTTP 401、OIDC discovery/JWKS 通过，Alipay worker ready。仅执行公开 GET，没有登录、签名订单、服务变更或资金操作。

观察值：服务报告 releaseSha `a203f32d46aaf85ff95cb9488507e09f2d0ac470`、API contract `2026-09-05-b80`、schema `0138_designer_order_intents`。这些是接口自报值，不等于现场源码/镜像摘要审计。检查器复用了 Spike 公共网络检查，因此 requiredClient 字段指向独立验收包，不代表主包 client 已重新登记或真机登录通过。

历史 [商户策略回执](../../../apps/mobile/spikes/alipay-app-sdk/registration/server-public-merchant-verification.json) 明确 `allowRefunds=false`、金额上限 200000 分。本轮没有读取当前服务器私有策略，不能把历史值当成当前值，也不能声称退款限制已经解除。

## 本地验证

- 只读预检 8 项通过；新增矩阵覆盖两个接口各 11 种缺失或错误支付宝状态。修改前两个回归失败，修改后通过。
- 客户端支付宝 action/adapter/handoff/runtime/订单确认及路由装配 181 项通过。
- 支付宝订单签名、通知验签、查单、退款业务/命令及 runtime 11 文件、418 项通过。
- 现有主包支付组件装配 2 项通过；使用历史时钟和明确原生替身，仅验证代码行为，不授予当前候选准入。
- 新建本机临时 PostgreSQL + loopback HTTP 的 36 项通过，包含真实 SQL、交易事务、重复通知、未知退款恢复和唯一结算；支付渠道为合成实现。测试容器结束后已删除，未操作云数据库。见 [执行回执](alipay-connect-evidence/postgres-result.json) 和 [日志](alipay-connect-evidence/postgres.txt)。
- 主包和 Spike 的 TypeScript 检查、修改文件的 ESLint 通过。
- 原生历史文件 8/8 与冻结审核摘要相符，见 [源码复核](alipay-connect-evidence/native-source-audit.json)。没有把文件复制回主包。
- 独立工程 iOS Development / release-evidence 配置内省及真实 autolinking 通过，模块和 AppDelegate subscriber 均识别；主包仍排除该模块。未运行 Xcode、pod install 或构建 IPA。
- `check:mobile-guardrails` 内的两个原始 Node 检查（架构和 staging 绑定）通过；已有 mobileOidcAdapter 526 行、App.tsx 513 行职责审查警告保留。完整 pnpm 启动命令未通过：预装 11.19.0 与仓库不符；临时下载官方 pnpm 11.9.0 并核对 registry SHA512 后，依赖检查报告 workspace structure changed。根 node_modules 是指向 f53f 工作区的既有 Junction。自动安装在无 TTY 删除确认处退出，后以 verify-deps-before-run=error 复查仅报告错误。没有批准依赖清除、重装或全局修改。安装包上传前必须在独立准备目录按原 lockfile 验证依赖，不能把此启动器限制隐藏或删除共享依赖。

## 下一步与边界

1. 接受本次新的 iPhone 内部候选和一个安装包构建后，复用冻结 SDK/桥接资产，完成主包配置、准入约束及构建前核验。原 AGENTS.md 要求每次新安装包单独授权；此前第 18 版许可已使用。
2. 真机确认现有订单、调起与返回；同时只读核实当前签名策略/商户绑定。不要上传或重跑历史 purchase 修复包。
3. 在明确具体订单、金额与退款范围后，由用户确认真实支付，验收服务端到账及原路退款。正式 releaseReady 继续为 false，直到发布门禁证据齐备。

检查点 `checkpoint/alipay-connect-before-20261007-v1` 指向 `0bd873b0193b97963c5226151e237cf5677b4928`。本轮产品 UI、商户材料、数据库、服务部署、原期限和历史上传文件均未改动；这里只修正本地只读检查并保存下一步评审材料。
