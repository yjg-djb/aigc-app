# 6.3-AF 令牌字段与时间边界验证

日期：2026-09-06（北京时间）。接续 AE `ea74eb8`。

JWT 头与载荷必须是 JSON 对象；签名算法、key ID 必须是字符串，不再经 String 转换接受数组。拒绝畸形 compact 编码及未支持的关键 JOSE 扩展。issuer、subject、可选 account_id 与完整 audience 列表进行类型检查。exp 必须是有限 NumericDate，nbf/iat 若提供也必须是合法数值；保留合法小数秒，过期边界为排他，nbf 生效边界为包含。原 30 秒时钟容差保留；非法容差配置明确失败。

依据 [RFC 7519 §2、§4.1](https://www.rfc-editor.org/rfc/rfc7519.html#section-4.1.4)：NumericDate 支持小数秒，exp 在到达过期时间时失效，aud 为字符串或字符串数组。可选 iat 不得超过本地现有时钟容差是本应用额外验证规则，不将其描述为近期登录凭证。

受保护角色和 AAL 值不再通过数组/对象字符串转换提升权限；正常 realm 角色、字符串/数字 ACR 与有效 AMR 保留。畸形权限值不能形成 admin/merchant/AAL2。已有 ES256 / RS256 / EdDSA 算法范围未增加；本批不调整 issuer、audience、IdP、SDK、依赖或密钥。

## 验证

`.tmp/verification-6.3-AF/results.json` 完整 13 项全部 exit 0：根/移动类型、全仓 lint（0 错误、46 条既有警告）、API 4 项、架构 129 模块、runtime lock 40 包、mobile guardrails/config、构建及预算通过。

- 根 Vitest：212 文件、1,762 项通过；无数据库运行跳过原 16 PG 文件 / 208 项。
- 完整移动合同：669 项通过。
- 新增 27 项合成签名 JWT 验证：头/载荷类型、算法/key ID 转换、关键扩展、编码、时间类型/边界、身份/audience 类型、权限提升负例、配置负例与 RSA/EdDSA 正例。与现有 EC 和 AE 近期认证场景一起运行；没有伪造认证成功或访问真实 JWKS。

独占本机 PG 固定 16 套 / 208 项全部通过，无跳过、无错误、源码指纹无漂移。报告 `.tmp/postgres-verification/998f5346-f225-4118-a167-1ecd8998506e/report.json`；容器 `7f3739b625adc8f9d0b8edbf3a7054931369ba41575f721592bcb3e8fd48a3af` 已删除并核验不存在，`deploymentReady=false`。

下一批处理 JWKS 读取超时、大小上限、并发共享和迟到缓存问题，不将本批当作完整身份系统安全验收。API b80 / schema 0093、原始 50 个 CB03 WIP、固定引用和真实能力关闭状态均保留。
