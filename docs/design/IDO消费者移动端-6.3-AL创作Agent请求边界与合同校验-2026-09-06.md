# 6.3-AL 创作 Agent 请求边界与合同校验

2026-09-06，北京时间。接续 AK `5db3d1b`，按用户“继续”指示完成本地下一阶段。自动化保持暂停。

## 本阶段行为

Agent adapter 的 manifest、创建 POST 和原 taskId GET 共用有界 HTTP 读取。每次 HTTP 请求的超时覆盖连接、响应体读取和解析后的截止时间检查；沿用默认 15 秒、配置范围 1–60 秒。首次创建可能先校验 manifest，再发 POST，两次请求分别计时，不声称整个创建操作只有一个超时窗口。

| 边界 | 实现与失败行为 |
| --- | --- |
| 连接或响应体停滞 | deadline 与读取竞争；即使传输不响应 AbortSignal 或取消未结束，调用方也收到 `504 AI_ENGINE_TIMEOUT` |
| 迟到响应 | 超时后不解析、不发布 manifest 缓存、不继续创建；尽力取消响应体，不等待取消完成 |
| 响应体资源 | 实际解码前最多 1 MiB、4,096 个流块；声明长度过大提前拒绝，实际字节仍独立检查，防止缺失或虚假 Content-Length。连续空块也受限制 |
| JSON | 合并字节后以严格 UTF-8 解码，再解析 JSON；空体、无效 UTF-8、损坏 JSON 均拒绝，不以空对象兜底 |
| 重定向 | 所有请求设置 `redirect: error`，并拒绝已重定向响应；base URL 禁止内嵌用户名/密码，沿用 HTTPS 与查询参数/片段限制 |
| 错误映射 | 保留既有 HTTP 状态分类，仅本次请求产生的受控错误可透传；传输抛出的 statusCode/code/message 不作为可信业务错误或用户消息 |
| manifest | 版本和 release scope 按原始字符串严格比较，真实流量字段必须为布尔 false；数组和其他可字符串化值不能通过 |
| 验证缓存 | 并发调用共享一次验证；失败只清除对应缓存，后续调用可重新验证，当前失败操作不自动重试；成功合同和能力对象冻结 |

清理不等待异常传输完成，取消失败不覆盖原始请求失败。超时是本地观察边界，不能证明上游停止生成，也不能证明创建未发生。创建 POST 没有新增重试；接续 AK 服务时，未知提交仍保留原命令、原幂等键和已领取的发送标识。

scope 的摘要算法及默认合同 1.0.0 / `pre_integration_only` 不变；已保存的正常端点关联不因本批升级而换 scope。取消/恢复能力继续不可用。没有要求未经确认的额外 manifest 字段，没有增加假定的查询接口。

## 未完成接入边界

现有仓库合同仍只有 `/mobile-contract/manifest`、`POST /production/tasks` 和 `GET /tasks/{taskId}`，没有经验证的“按原幂等键找回 taskId”接口。丢失创建回执时保持结果未知，不能用重发 POST、替换外部 ID 或直连 Provider 代替恢复。

本阶段没有接入主 worker、bootstrap 或 API 路由，没有完成外部结果的媒体来源/归属校验、权威完成或额度结算。AK 的 0094 候选迁移仍只用于隔离测试，主迁移清单保持 0093 / 93 项。

真实 AI、支付/退款、上传/分享/报告/推送及 Internal Release 继续关闭，`AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED=false`。没有变更依赖、Expo、原生 SDK、真机二进制、生产配置或发布门禁；CB-03 的恢复验收缺口没有因此消除。

## 验证与交接

新增 46 项单元测试，连同 AJ/AK 原有 56 项，定向 102 项全部通过。覆盖不响应 abort 的 fetch、停滞响应体与不结束的取消、POST/GET 超时、迟到响应不污染较新缓存、响应字节与流块上限、拆分多字节 UTF-8、错误体不读取、传输错误不透传、重定向、manifest 类型和并发缓存行为。

完整 `.tmp/verification-6.3-AL/results.json` 的 13 项检查全部 exit 0：根测试 218 文件 / 1,931 项通过，常规运行按规则跳过固定 PostgreSQL 16 文件 / 230 项；移动合同 669、API 合同 4、架构 138 模块、runtime lock 40 包，以及类型/移动规约/config/构建/资源预算均通过。lint 0 错误、46 条既有警告。

完整检查结束后冻结源码，串行执行固定独占 PostgreSQL 16 套 / 230 项，全部通过、0 跳过、errors 为空。报告 `.tmp/postgres-verification/e04c16b4-ca2a-486c-83ca-a4b23e18579b/report.json`；容器 `f964ded4c5466482c8afea4f5bd317f45a74448baa170fca57681e1698d8028f` 已删除且 verifiedAbsent=true，deploymentReady=false。没有减少清单、修改测试超时或使用远程数据库。

原始 50 个 WIP 在源目录和本目录均保留字节及未提交身份；固定引用不变。本阶段只提交请求实现、adapter 调整、新测试、本记录与总体计划。提交后审计位于 `.tmp/verification-6.3-AL/audit.json`，核对源码指纹与最终 PostgreSQL 报告一致。
