# D5：真实渠道接入前的公开配置诊断

基线 `b947d158357d28325a2a6c7a7de0bbd057437550`；分支 `codex/parallel-d-round4-20260908`。

## 现有能力与本轮差异

已完整重读移动 ADR、强制规约、architecture policy 和 SDK registry。现有双渠道候选无需另写交易/密码学校验器：

| 边界 | 已有实现 | 不能据此声称的能力 |
| --- | --- | --- |
| 付款与原请求 | `physical-commerce-candidate.ts`、双渠道 payment candidate、原意图预约/私有日志、APP action reader | gateway configured 只是候选装配；不证明商户线上签约或 native SDK 可用 |
| 微信验签与主动查单 | `wechatpay-notification-signature.ts`、payment fact、order query；RSA2048、公钥ID选择、原始报文、时效、商户/App/金额绑定 | 未拿到真实商户配置与真实平台响应的验收 |
| 支付宝验签与主动查单 | `alipay-app-order.ts`、payment notification、order query/signed JSON；public_key/RSA2、appId/sellerId、原交易绑定 | 现有实现不支持支付宝证书模式；不能要求凭空添加证书序列号 |
| 退款 | 两个 refund candidate；微信原路命令/查询/通知、支付宝原路命令/查询、持久租约和原收款授权 | 不是实际退款资金验收；支付宝候选没有另建退款回调地址 |
| 原生准入 | SDK registry 两项均 `spike-required`；主 `physicalPaymentAdapter` 返回 `registry-not-approved` | 合成 adapter 或公开配置齐全不能批准 SDK |

缺口是无密钥的统一前置诊断：现有构造器必须接收私钥/验签公钥才能构造，配置报错散落；没有汇总部署环境、移动/服务端公开身份及回调归属的结果。

本轮新增 `server/orchestration/physical-commerce-public-preflight.ts`，仅比较公开描述，报告字段与错误码，不回显输入值。支持缺项、标识格式、App/merchant/seller 差异、部署环境差异、固定回调 origin/path、微信商户证书序列号与可信验签 keyId、支付宝 public_key 模式及验签公钥 SHA256 标识。公钥指纹由受控配置所有者提供，本函数不读取/计算真实密钥，也不证明其正确装载或归属。

`server.channelEnvironment` 与 deployment environment 分开。现有微信与支付宝 HTTP transport 固定生产渠道 endpoint，因此 provider sandbox 明确报告 `CHANNEL_ENVIRONMENT_UNSUPPORTED`，不会因 App 是 staging 就切到供应商 sandbox。公开描述一致不代表各环境已在供应商平台注册隔离身份。

## 可复验入口

固定 Node：`C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe`，现存依赖；不使用 pnpm 包装器、不安装依赖。

在仓库根目录执行以下三个独立命令（PowerShell 的 `&` 是运行路径）：

```powershell
& 'C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe' scripts/inspect-physical-commerce-public.mjs --synthetic consistent
& 'C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe' scripts/inspect-physical-commerce-public.mjs --synthetic missing
& 'C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe' scripts/inspect-physical-commerce-public.mjs --synthetic conflict
```

CLI 仅接受固定合成场景，不读取 dotenv、凭据路径或真实私钥。`consistent` 的公开配置一致，但仍有四个阻塞：两渠道 `NATIVE_REGISTRY_NOT_APPROVED` 和 `NATIVE_ADAPTER_UNAVAILABLE`。`missing` 列出缺 App/商户/公钥标识/回调；`conflict` 包含部署环境差异、provider sandbox 不支持、商户/App差异和错误退款回调 origin。

退出码：2 = 诊断有阻塞（当前三场景均为2）；1 = 参数/执行错误；0 只表示描述一致。任何结果都保持 `paymentEnabled=false`、`paymentAccepted=false`，不是 readiness 健康探针或支付开关。

真实公开材料齐备后，受控调用配方是导入 `inspectRepositoryPublicPlan`，提供类型 `Omit<PhysicalCommercePublicPlan, "native">` 对应的 `expected/server/mobile` 三段公开描述。`expected` 来自独立批准的部署登记，server/mobile 来自各自受审查的公开配置摘录，不能用同一个未核验对象冒充三方来源。不要传 candidate options、PEM、apiV3Key、token 或整个 process.env。

该包装函数只从此 checkout 的 `config/mobile-sdk-registry.json` 与主 `physicalPaymentAdapter.availability`/渠道 handoff 函数读取准入情况，忽略调用者 `native` 属性，即使它宣称 approved/available 也不能放行。底层纯函数的 native 输入只供描述/测试，不是授权入口；包装器是部署诊断的调用入口。结果保留明确的 registry/adapter 来源路径。该函数不执行 launch、不构造候选、不访问网络。

## 最小外部依赖与下一项

优先单独推进 **支付宝 APP SDK spike**：已有 public_key 模式后端和移动 action/返回确认边界，避免同时迁移两种原生 SDK。本轮只交付前置诊断，不创建或安装 SDK。

用户/配置所有者最小提供的公开材料：

1. 选择目标部署环境、明确渠道生产/沙箱需求；确认对应环境的正式 App 包名/Bundle ID、回跳 scheme、签名证书公开指纹及渠道应用登记一致。若要求供应商 sandbox，当前 HTTP 路径还需单独设计，不能靠改描述启用。
2. 支付宝 appId、sellerId、public_key 模式、可信支付宝验签公钥 SHA256 标识、批准的 HTTPS 回调 origin 和独立审批的 `expected.publicApiPrefix`（如 `/app-api` 或 `/mobile-candidate/app-api`，根挂载必须显式填空字符串）；本地公钥/签名材料实际装载交由已有服务端密钥管理流程，勿发私钥。
3. 若随后推进微信：公开 appId/mchId 绑定确认、商户证书 serial、可信平台公钥 keyId（或平台证书标识）、付款及退款 HTTPS 回调归属；API v3 key、商户私钥不属于公开交付材料。
4. 能安装 Development/Release 构建的 Android/iOS 真机及受控构建主机；官方 SDK 版本、许可证/隐私、New Architecture/Expo/CNG 支持证据。当前 registry 卡片的未完成事项继续阻塞生产准入。

下一 spike 的现有代码入口：`apps/mobile/src/platform/payments/physicalPaymentAdapter.ts` 的 `launchAlipay` typed 边界、`alipayAppAction.ts` 的参数边界、`paymentConfirmationController.ts` 的返回→服务端查询、统一 `/api/orders/:id/payment-intents/by-idempotency/:key/app-action`。参考 registry 的 `alipay-app-sdk` 能力卡；独立 spike 应位于 `apps/mobile/spikes/`，自有 Expo Module/config plugin 在审查后实施，不改生成原生工程。

真机证据需覆盖调起/取消/失败/成功返回、冷启动/进程被杀、重复回调、前后台、身份切换，以及通知/主动查单确认后才显示付款事实；保留未知结果和原键恢复。官方 SDK 安装、真实商户联调、密钥装载、真实资金测试、主装配和 registry 批准均需各自后续任务，配置诊断不能代替。

## 验证与范围

- 定向 Vitest 两文件 **15/15**：公开缺项/身份与环境冲突/回调约束/公钥模式/无输入回显/不可变结果；三个真实 Node CLI 合成进程；调用者 native getter 不被读取、使用实际 registry/adapter。
- 定向严格 TypeScript（`--types node`）、ESLint 零警告；服务端 architecture gate **253 模块**、mobile guardrails 均通过。
- 首次直接在 Vitest 导入 CLI 时 URL 被测试变换改写，已改为实际 Node 子进程测试；首次独立 tsc 缺 Node 类型上下文，补上 `--types node` 后通过，未改依赖/配置。
- 未重复密码学测试、未启数据库/渠道请求、未安装 SDK、未生成原生构建、未读取真实密钥。共享入口、根 package/CI/policy/registry、锁文件未修改。
- 原50冻结WIP路径、字节、SHA256和未暂存状态检查通过。

## 独立复审修复：公开反向代理前缀

原诊断误把内部 `/api/...` 当成完整公开 pathname。修复新增必填公开描述 `expected.publicApiPrefix`：完整回调必须精确匹配批准的 origin + prefix + 固定内部路由，不能通过删除路径检查来兼容代理。prefix 只接受明确的字母/数字/下划线/连字符路径段；显式空字符串代表根挂载。遗漏报 MISSING，编码、空段、点段、反斜杠、query/fragment、尾斜杠均不能作为批准前缀。

CLI `consistent` 合成场景现使用 `/app-api`，例如支付宝公开回调为 `https://merchant.example.test/app-api/api/payments/provider-events/alipay`；内部处理路由仍为 `/api/payments/provider-events/alipay`。TLS 候选可提供 `/mobile-candidate/app-api`，其四项回调同样匹配通过。本模块不修改代理、付款或退款处理。

有界回归更新为 **30/30**：两个合法前缀、四回调错误前缀、八种非法批准前缀、四种实际回调规范化/编码逃逸，连同原公开诊断和真实 Node CLI 测试全部通过；定向 strict tsc、ESLint 零警告。保留原提交，追加本修复提交。
