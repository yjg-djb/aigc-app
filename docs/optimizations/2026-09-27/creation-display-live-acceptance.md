# 创作/展示修复上线与验收状态

## 2026-09-27 上线结果

用户回传终端截图 `codex-clipboard-a59a1e8b-537f-46a9-82d9-f1b1089e70ce.png`，末尾已经返回 shell 提示符。本次操作完成，无需重跑取消、构建、stage 或 apply。

- 测试支付处理：`user-confirmed-test-payment-voided`，`auditSaved=true`，`remainingPending=0`。
- 关联订单原本已是 `cancelled/unpaid`。本次仅将残留测试支付本地标记为 `failed / USER_CONFIRMED_TEST_VOID`；`providerOutcome=not_asserted`，没有调用支付渠道，也不代表渠道确认失败或退款。
- 原切换预检通过，依次完成关闭入口并检查空闲、停止并切换、启动新服务、健康检查并重新开放入口。
- 最终状态：`creation-display-live`，`admissionOpen=true`，`deviceAccepted=false`。
- 修复源码：`8b4cbee5a2d26c857f93b6a7360f417f3f8f3a0d`。
- 运行目录：`/srv/ido-mobile-candidate-v1/creation-display-20260927-v1`。
- API 镜像：`sha256:9fd3cd9a68dbf61348476f7c97abee01c26b51e305dad140725566b16713c7e2`。
- Agent 镜像：`sha256:b7e3546f5391b9d898716d329771911dfd0e5f8fb7ca3b8a86cef12aff3e3626`。
- 本次切换 `schemaChanges=0`、`mobileBuilds=0`、`paidCalls=0`。没有进行新一轮真实生成测试。

固定清单、模板、操作范围和回退边界见 [交付记录](creation-display-server-delivery.md)。支付审计与恢复边界见 [测试支付处理记录](test-payment-cancellation.md)。

## 独立外网复核

2026-09-27 00:56:59 UTC（北京时间 08:56:59），从工作电脑并发发起四个匿名 HTTPS GET，TLS 验证开启，不发送 Cookie、令牌或账号信息。目标主机 `staging.fcztcx.com`。

| 检查 | 结果 | 单次耗时 |
|---|---|---:|
| `/mobile-candidate/app-api/api/health/ready` | HTTP 200，`ok=true`，`schemaCompatible=true` | 0.297 秒 |
| `/mobile-candidate/app-api/api/agent-runtime/api/v1/health/ready` | HTTP 200，Agent 及 PostgreSQL dependency 均为 `ok` | 0.234 秒 |
| `/mobile-candidate/app-api/api/account` | HTTP 401，符合未登录请求预期，未被维护入口返回 503 | 0.219 秒 |
| `/manage/` | HTTP 200，HTML 响应 | 0.219 秒 |

这些是健康接口的一次响应耗时，不是出图时长或性能统计。API 的 `releaseSha=a203f32d46aaf85ff95cb9488507e09f2d0ac470` 与固定运行清单的历史 `apiSourceCommit` 一致；健康接口没有独立证明覆盖修复的源码版本。修复源码身份由上述离线逐文件校验和上线镜像回执确定。

## App 验收边界

服务上线不等于原生 App 流程验收。尚未测得本轮实际出图时长、效果、保存后可用性、选定模特一致性或完整流程成功率；不把 9 月 24 日旧测试计作本次结果。

已交付 Android 0.1.0（12）基于 `d4b3d789`，iOS 0.1.0（15）的移动端代码也对应该基线。它们尚未包含 `a972a3076`、`fb6631cc0` 等本轮客户端修复。服务端更新不更新手机内嵌 JS，旧包只能用来观察新服务与旧客户端的兼容性。

最新客户端的 5–10 轮验收须使用包含本轮修复的新原生安装包；现有逐次构建授权已用完，不能重用。构建前须按根目录 AGENTS.md 获取该次构建的明确授权并记录源码检查点。每轮记录对话、首次出图、复查/重绘、预览、保存、展示、积分结算以及最终输出；出现相同故障先看诊断，避免无效付费重试。

## 原生操作环境准备

09:04 北京时间，使用 computer-use 的 `@oai/sky` 原生窗口工具成功打开已有雷电模拟器及已安装 IDO，首页商品图和底部导航可见。模拟器启动时曾出现 Android 系统界面无响应提示，选择等待后恢复；这是启动环境现象，不能归因于 IDO 生图流程。原生窗口可控制，因此无需以网页测试代替 App 测试。

本步只验证窗口与现有 App 能打开，没有提交创作/展示、消耗积分或计入测试轮次。已请求一次新 Android 构建与保留数据覆盖安装的授权；收到授权之前不上传源码或创建云任务。
