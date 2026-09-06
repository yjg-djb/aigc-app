# 6.3-AE 近期认证依据与时间边界验证

日期：2026-09-06（北京时间）。接续 AD `a01bf54`。修复服务端以 JWT 签发时间或当前时间补足认证时间，可能把刷新令牌误认为近期重新认证的问题。

## 依据与实现

OpenID 区分令牌签发 `iat` 与用户认证 `auth_time`；刷新时认证时间保持原认证事件，不应刷新为新签发时间。[OpenID Core §2、§12.2](https://openid.net/specs/openid-connect-core-1_0.html#IDToken)。标准 AMR `pwd` 表示密码认证。[RFC 8176 §2](https://www.rfc-editor.org/rfc/rfc8176.html#section-2)。NumericDate 可表示小数秒，不能将合法小数秒当作无效数据。[RFC 7519 §2](https://www.rfc-editor.org/rfc/rfc7519.html#section-2)。以上为本批官方原文核对，未变更真实 IdP 设置。

- 普通字符串 AMR 仅使用明确的 `auth_time`；不再回退到 `iat` 或当前时间。
- 保留已受签名信任、带独立 `timestamp` 的既有方法格式。显式错误时间不被新 `auth_time` 替换；未提供独立时间时可使用明确的认证时间。
- 缺失/畸形 AMR 不抛内部类型异常，也不通过对象/数组字符串转换提升认证强度。正常 `pwd` 保持 AAL1，既有有效 OTP/TOTP 强度解析保留。
- 近期权限要求至少一项允许的方法，在当前时刻之前且不超过既有 600 秒窗口；未来、非数值、非有限及越界时间失败关闭，合法小数秒保留。支持标准 `pwd`，继续拒绝仅有 `token_refresh` 的证据。
- 缺近期证据仍允许普通已认证账号读取；导出申请、导出下载和注销申请在身份同步前返回 403 / `ACCOUNT_RECENT_AUTH_REQUIRED`。

这没有实现强制重新登录页面、配置 auth_time mapper/max_age、改变 SDK、签名算法、OIDC issuer/audience 或二进制；当前主 App 的敏感操作真机验收仍待完成。正常登录读取可用不代表敏感操作已经获准。

## 验证

最终 `.tmp/verification-6.3-AE/results.json` 完整 13 项全部 exit 0：根/移动类型、全仓 lint（0 错误、46 条既有警告）、API 4 项、架构 129 模块/runtime lock 40 包、mobile guardrails/config、构建和预算全部通过。

- 根 Vitest：211 文件、1,735 项通过；无数据库运行按规则跳过 16 PG 文件 / 208 项。
- 移动完整合同 669 项通过。
- 新增根 21 项：16 项真实本地合成签名 JWT/注入 JWKS 场景，5 项近期权限及敏感服务操作边界。没有请求真实 IdP，没有把伪造未验签 payload 当成身份。
- 覆盖刷新保留旧认证时间、缺失/错误/未来时间、旧方法格式、标准密码、畸形 AMR、十分钟边界、小数秒、混合观察及身份准备前拒绝。

初版完整检查及 PG 已通过；进一步核对标准后补充小数秒兼容，冻结最终源码再次完整检查和回归 PG。初版索引/根日志保留为 `results-integer-only.json` / `unit-integer-only.log`，旧 PG 报告 `f510f4ed-60e5-431f-becb-18cb6360d311` 不是最终源码证据。

最终独占 PG 固定 16 套 / 208 项全部通过，无跳过、无错误、源码指纹无漂移。报告 `.tmp/postgres-verification/e107ab56-9a1d-497c-bc1d-f8acfae4dbe9/report.json`；本轮容器 `b0315ca8d5f47bb13083873ddbe78bb9275ba644a909bd95f53e740357e66d9b` 已删除并核验不存在。先前本轮容器亦已各自核验清理，`deploymentReady=false`。

API b80 / schema 0093、依赖与原生配置不变，真实能力保持关闭。原始 50 个 CB03 WIP 与固定引用保留。下一批检查 JWT 字段类型和过期边界，避免错误类型经隐式转换参与鉴权。
