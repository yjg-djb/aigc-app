# 6.3-AH 公钥用途与算法绑定验证

日期：2026-09-06（北京时间）。接续 AG `238f31f`。

独立 `identity-verification-key.ts` 先按 kid、声明 alg 与验证用途选择公钥，再检查 Node 实际解析出的密钥类型。`use` 缺省或为 sig；若提供 `key_ops`，必须为无重复字符串数组、包含 verify，且只允许 sign/verify。没有适用键返回认证失败；多个适用键或选中但无法解析的密钥返回明确的 503，不再默选第一项或泄露底层密码错误。

RS256 只接受至少 2048 位 RSA；ES256 只接受 P-256；EdDSA 保留现有 Ed25519 / Ed448。不能仅凭签名原语返回 true 就接受令牌：新增负例实际证明 Node 通用密码接口可接受算法声明不匹配的签名，而身份提供器必须拒绝。只使用已配置 JWKS 地址及集合内公钥材料，令牌 jku 和键 x5u 不触发额外请求。

用途和操作遵循 [RFC 7517 §4.2–4.3](https://www.rfc-editor.org/rfc/rfc7517.html#section-4.2)；应用选择对多适用键歧义失败关闭。声明算法与实际密码操作绑定依据 [RFC 8725 §3.1](https://www.rfc-editor.org/rfc/rfc8725.html#section-3.1)；RSA 长度和 ES256 曲线依据 [RFC 7518 §3.3–3.4](https://www.rfc-editor.org/rfc/rfc7518.html#section-3.3)。没有新增算法或调整真实 IdP 配置。

## 验证

最终索引 `.tmp/verification-6.3-AH/results.json`：13 项全部 exit 0。根/移动类型、全仓 lint（0 错误、46 条既有警告）、API 4 项、架构 131 模块、runtime lock 40 包、mobile guardrails/config、构建及预算通过。

- 根 Vitest：214 文件、1,810 项通过；常规无数据库运行跳过固定 16 PG 文件 / 208 项。
- 移动完整合同：669 项通过。
- 新增 26 项覆盖用途/操作错误和兼容组合、实际公钥类型与曲线错配、1024 位 RSA、歧义 kid、坏公钥、坏签名、只使用配置端点及 Ed448 正例。全部使用本机生成密钥和合成 Response，没有访问真实身份服务。
- 首轮 lint 的新增测试未使用参数警告已通过删除无用参数修复，全仓 lint 重跑恢复 46 条既有警告；初始日志保留为 `lint-initial.log`。

固定独占 PG 16 套 / 208 项全部通过，无跳过、无错误、源码指纹无漂移。报告 `.tmp/postgres-verification/1a7ee981-f58c-4c62-bc3d-98ebaff5d56e/report.json`；容器 `63a331576ec0d6088fc00c96abc4b2dbe6db93321f7179a18916dd2f570ff3d3` 已删除并核验不存在，`deploymentReady=false`。

AG 的进程内缓存及串行未知 kid 限流边界不变。本批不等于完整安全审计，也不代替当前主 App 双平台真机 Release 验收。没有更改依赖、SDK、原生配置、API b80 / schema 0093、原始 50 个 CB03 WIP、固定引用或真实能力关闭状态。
