# 6.3-AX 创作 Agent 有界持久观察

2026-09-06，北京时间。接续 AW `e3a5fb1`，按用户“继续”指示推进本地阶段；自动化保持暂停。

## 新增连续观察入口

内部服务新增 watchAttempt，逐次调用现有 observeAttempt。每一步先核对当前 worker / attempt / 租约，再查询原绑定任务，并在保存时重新核对资格。步骤串行执行，上一步真实数据库结果返回后才可能开始下一步。

选项为 maxReads（默认 10，范围 1–30）、intervalMs（默认 1000，范围 1–10000）和可选 signal，均在首次等待前与原 fence 一起捕获。次数上限约束尝试观察的调用次数，不等同于 HTTP 请求数或总耗时上限；HTTP 沿用自身超时，已开始的数据库操作仍等待真实结果。

结果包含 reason、readCount 和 latest。latest 是最后一次确认的 observation 与 recorded 外层快照；任务结果中的媒体字段仍为 opaque。连续结果核对原命令身份、任务绑定、持久版本及状态推进，并要求 recorded 的状态与当前 task 一致、attempt / worker 与本次观察一致。

| 结束场景 | 返回或错误 |
| --- | --- |
| 外部 completed / failed 已被本次尝试保存 | terminal_observed，包含该次真实 recorded |
| prepared，或尚无 taskId 的已派发/未知提交 | not_dispatched / submission_unknown，不补发创建 |
| 达到次数上限 | read_limit，包含最后确认的持久观察 |
| 开始前或间隔等待中停止 | aborted，保留已有 latest；清理间隔计时器与监听器 |
| 写入开始后停止，随后写入成功返回 | aborted，并保留该次真实提交回执 |
| 单次观察抛错，包括读取中停止及任何数据库失败 | 原样抛出，不自动重试，不改写为正常停止结果 |

单次失败时可通过既有 checkpoint 重新读取最后持久状态；watchAttempt 不将内存中的旧观察冒充本次成功。特别是错误对象恰好等于 signal.reason，也仍保留错误，避免把真实写入失败吞掉。连续观察不会完成本地 GenerationJob、结算额度、导入媒体或调用上游取消接口。

## 验证范围

新增 22 项单元测试，与单次 worker 观察组成 46 项定向回归，全部通过。覆盖排队/运行到两种终态、次数上限、三种未绑定状态、停止时点、真实回执保留、失败原样传播、持久身份/状态/版本及原 fence 校验、选项范围和捕获。日志 `.tmp/verification-6.3-AX/targeted.log` 保留。

新增 3 项实际 PostgreSQL 合同，覆盖新连接逐步保存 queued → processing → completed、首个观察已提交后停止并返回该条记录、两次观察之间 worker 被替换时旧尝试在下一次 GET 前失败且新尝试可恢复推进。均核对原 taskId 和不重发 POST。

AI 套件从 97 项增至 100 项，固定 16 套从 285 增至 288 项，清单与 runner 计数同步更新。

## 最终验证

完整 `.tmp/verification-6.3-AX/results.json` 的 13 项检查全部 exit 0：根测试 226 文件 / 2,114 项通过，常规运行按规则跳过 PG 16 文件 / 288 项；移动合同 669、API 合同 4、架构 143 模块、runtime lock 40 包，以及类型/移动规约/config/构建/资源预算通过。lint 0 错误、46 条既有警告。

冻结源码后串行执行独占 PostgreSQL 16 套 / 288 项，全部通过、0 跳过、errors 为空。报告 `.tmp/postgres-verification/1cae7a52-a5f6-46a9-a0b3-45bbc277be0e/report.json`；容器 `bfd2ee75973c7b51dccaff798ed7be4920e3a0ececafad75405e749999a6d160` 已删除且 verifiedAbsent=true，deploymentReady=false。提交后审计 `.tmp/verification-6.3-AX/audit.json` 核对最终源码指纹与报告一致。

## 接入与交接边界

没有新增或修改迁移，0094/0095 候选 SQL 与校验和不变，主清单仍为 0093 / 93 项，候选表仅在隔离测试显式应用。新增服务入口尚未接入主 worker、bootstrap 或 API 路由，原键查询与私有结果合同仍待补齐。

原始 50 个 WIP 在源目录和本目录保留字节及未提交身份，固定引用不变。依赖、Expo、原生 SDK、现有环境与部署未变更；真实 AI、支付/退款、上传/分享/报告/推送和 Internal Release 继续关闭，CB-03 缺口未放行。
