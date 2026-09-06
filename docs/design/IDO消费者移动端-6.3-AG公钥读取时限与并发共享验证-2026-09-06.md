# 6.3-AG 公钥读取时限与并发共享验证

日期：2026-09-06（北京时间）。接续 AF `36eecd0`。

独立 `identity-jwks.ts` 负责读取和缓存签名公钥集合。一次读取的 5 秒时限覆盖 fetch、流式响应体和解析；最多读取 256 KiB、最多接受 64 个键。声明大小和实际累计大小都受检查，缺失或伪报 Content-Length 不绕过限制。HTTP、流、JSON 或集合结构错误统一返回可观察的 503 / `IDENTITY_PROVIDER_UNAVAILABLE`，无演示成功或过期缓存回退。

并发冷缓存读取和重叠轮换共享同一进行中的操作。轮换按观察到的缓存对象核对，其他请求已更新快照后直接使用新快照，不重复刷新旧代次。刚读取的冷缓存找不到 kid 时不立即重复读取同一集合；使用已有有效缓存遇到新 kid 时仍允许一次刷新。缓存只在有界读取成功后发布，超时后的迟到成功/失败都不能替换新缓存；超时触发 abort，所有等待者得到明确失败。

当前仍为进程内缓存，不是跨实例协调，也没有新增全局未知 kid 限流或长期负缓存。连续串行未知 kid 仍可能触发刷新，不能把并发共享描述成完整抗滥用措施。公钥本身的用途/操作/实际算法绑定将在下一批收紧。

## 验证

最终索引 `.tmp/verification-6.3-AG/results.json`：13 项全部 exit 0。根/移动类型、全仓 lint（0 错误、46 条既有警告）、API 4 项、架构 130 模块、runtime lock 40 包、mobile guardrails/config、构建及预算通过。

- 根 Vitest：213 文件、1,784 项通过；无数据库运行按规则跳过 16 PG 文件 / 208 项。
- 移动完整合同：669 项通过。
- 新增 22 项：16 并发读取、16 并发轮换、未知 kid、缓存到期与失败、共享失败、fetch/响应体超时、迟到成功/失败、集合结构/数量、真实字节上限和 HTTP/JSON/流错误。
- 使用实际合成签名 JWT、注入 Response/ReadableStream 与虚拟时钟；验证 4,999ms 尚待处理、5,000ms 明确失败，以及超时后新快照不被旧响应覆盖。没有访问真实 IdP。

首次根类型检查发现 Vitest 对环境中重载 fetch 的 Mock 类型推断冲突；改用明确的 test-only 参数类型（unknown 输入、可选 signal、Promise<Response>），未改变生产接口或添加 any。行为测试 22 项和完整根运行均通过，类型修正后重跑根类型通过；初始 `results-initial.json` / `root-types-initial.log` 保留。

固定独占 PG 16 套 / 208 项全部通过，无跳过、无错误、源码指纹无漂移。报告 `.tmp/postgres-verification/b1e8168e-bec4-4f9f-ad51-6576f12647b2/report.json`；容器 `b7fe15028414ca4174e61bd1bbdd8580230ae951e84c60832e4bf773f895c86e` 已删除并核验不存在，`deploymentReady=false`。

未更改真实 JWKS URL、issuer、audience、IdP、SDK、依赖或原生配置。API b80 / schema 0093、原始 50 个 CB03 WIP、固定引用与真实能力关闭状态均保留。
