# IDO 消费者移动端：真实账户读取与受保护 Deep Link 恢复

日期：2026-08-26

## 本次范围

- 完善主 App 对真实 `/api/account` 的加载、401、离线、协议/服务错误、手动重试和读屏反馈。
- 在未取得已验证账号时隐藏账号写入演示区，避免演示用户资料被误认为真实账号回退。
- 保留 `/orders` 与 `/order/:id` 的受保护 Deep Link 目标，在安全登录与真实账号校验后恢复续接。
- 不新增或升级 native-like 依赖，不修改 Expo/CNG 配置，不运行 EAS，不接支付、推送、退款、Internal Release、订单写入或真实 AI 流量。后续检查点已开放真实购物车与订单只读 UI。

## 账户读取状态合同

| 状态 | 触发条件 | 页面行为 | 恢复动作 |
| --- | --- | --- | --- |
| `loading` | 启动检查、登录后验号、重新验证或刷新 | 显示可播报进度，不留空白 | 等待当前请求 |
| `authentication-required` | 无安全会话、401 或鉴权恢复失败 | 不展示演示账号，显示错误代码/Trace ID（若有） | 使用系统浏览器安全登录 |
| `offline` | typed API client 返回网络不可用或超时 | 保留本机安全会话边界，不回退演示数据 | 联网后手动重新读取 |
| `error` | 配置、协议或服务端响应未通过验证 | 显式失败，不保存为真实账号 | 手动重新检查；错误仍保留可审计代码 |
| `ready` | `/api/account` 严格解码且存在 Request ID | 展示真实账号值与 Request ID | 可重新验证或刷新 |

账户状态仍只由 `MobileSessionProvider` 持有；页面不直接请求网络，Token 仍只经过已批准的平台适配器与安全存储。

刷新失败现在分为两类：网络、超时或临时 IdP 故障会保留 Keychain/Keystore 凭据并显示可重试失败；只有 IdP 明确返回 `invalid_grant` 时才清除本机会话并要求重新登录。凭据写入失败也会显式中止，不能以“已登录”继续。

## 受保护 Deep Link 恢复合同

1. 路由策略只接受白名单 scheme、host、path 和安全资源 ID。
2. 未登录或尚未验证账号时创建仅含原始 URL、目标标识、创建时间、可选会话绑定和 `requiresAuthoritativeRefresh: true` 的待续接状态。
3. 待续接状态只写入已批准的 SecureStore，使用 `WHEN_UNLOCKED_THIS_DEVICE_ONLY`；不会进入 AsyncStorage、路由参数、日志或普通全局状态。
4. 续接状态最长保留 10 分钟。读取时重新执行白名单解析；过期、损坏或被修改的数据会先删除再显式提示。
5. App 打开账号中心并显示“登录后继续打开”的具体目标；取消/返回会清理内存和持久化状态。
6. 只有 Session Provider 进入 `authenticated`（安全会话与真实 `/api/account` 均验证）且会话绑定一致时才消费目标；换账号或旧会话续接会被拒绝。
7. 消费采用“先删除、后返回”，防止崩溃或重渲染造成重复续接。
8. `/orders` 在验号后直接进入真实订单列表；`/order/:id` 只接受 UUID，并进入列表父路由与真实详情子路由。
9. 列表与详情均经单一 typed API client 重新读取服务端权威状态；链接、路由参数和本地 UI 不推断支付、履约或退款状态。会话绑定变化时丢弃迟到结果。

## 自动化验收

```powershell
cd apps/mobile
pnpm test:contracts
pnpm verify:protected-deep-link
pnpm typecheck
pnpm check:config
```

仓库根目录继续运行：

```powershell
pnpm check:mobile-guardrails
pnpm check:architecture
```

独立 Deep Link 验收脚本覆盖 `/orders`、UUID-only `/order/:id`、未登录等待、进程恢复、10 分钟 TTL、会话绑定、消费前删除、非法 ID/参数拒绝，以及登录后直达真实列表/详情并强制服务端重读的源码边界。

## 仍需后续真机验收

- Android/iOS 冷启动与前后台 Deep Link。
- 登录取消、401、断网、超时、恢复联网与重复链接。
- VoiceOver/TalkBack、200% 字体、375–430 pt/dp、横屏、Safe Area 和系统返回。
- 真实购物车/订单按 ID 重读、空/错/离线/重试、账号切换与进程恢复。

这些项目需要与后续主 App Development Build 或真实订单阶段一起验证；当前代码检查不冒充真机或 Release 证据。
