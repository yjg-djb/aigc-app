# 6.3-AQ 创作 Agent 锁等待后的租约校验

2026-09-06，北京时间。接续 AP `826e667`，按用户“继续”指示完成本地阶段；自动化保持暂停。

## 问题与修复

提交仓库原 `lockJob` 在同一 SELECT 的输出表达式中计算租约有效性，再执行行锁等待。请求开始时租约有效，但被其他事务阻塞至到期后，仍可能使用等待前计算的 valid。首次 prepare 因此可能保存过期尝试的 prepared 命令，原命令 replay 也可能返回成功。

派发 claim 还受候选表触发器保护，过期派发原本就会被数据库拦截；旧前置检查却未能识别过期，会进入 UPDATE 后得到触发器错误。本阶段不把这个问题描述为已发生重复 POST 或越权派发。

`lockJob` 现在先在 MATERIALIZED CTE 中取得本人任务的行锁，外层再用 `clock_timestamp()` 检查 status、attempt、worker 和 lease_until。首次 prepare、prepare replay 和 claim 共用这段检查，等待期间过期统一返回 `AI_AGENT_LEASE_INVALID`，不进入后续准备写入或派发状态转换。

这是取得任务锁后的资格检查，不承诺租约在整个后续事务或外部 HTTP 期间永不到期。已有派发触发器、预检后的 claim 校验，以及观察写入的租约约束继续承担各自检查；原键、不可重复派发和未知提交恢复规则未调整。

## 锁竞争验证

新增 4 项真实 PostgreSQL 合同。测试以独立连接持有任务行锁，另一连接发起仓库操作；通过 `pg_stat_activity` 和 `pg_blocking_pids` 确认请求确实阻塞，并检查查询开始时租约尚有效。过期场景依据数据库时间等到 lease_until 后释放锁；对照场景在租约有效时释放。等待有次数上限及连接 lock_timeout，事务和连接均在结束时清理。

| 场景 | 预期结果 |
| --- | --- |
| 首次提交在任务锁等待中到期 | 返回租约错误，不保存提交，不调用 manifest 或 POST |
| 原 prepared 命令重试在锁等待中到期 | 返回租约错误，原记录逐字段不变 |
| claim 在锁等待中到期 | 前置检查返回租约错误，原 prepared 和空派发标记不变 |
| 拿到锁时租约仍有效 | 正常授予一个派发标记，第二次 claim 不再授予 |

修复前已通过固定 runner 跑完 16 套，261 项通过、3 项失败；失败仅为新增的三个到期场景，AI 套件失败位置为 29/30/31，有效租约对照通过。保留报告 `.tmp/postgres-verification/371c622d-d0b3-4f2f-ba91-32e05074587b/report.json`，容器已删除且 verifiedAbsent=true。没有改断言、跳过失败或替换测试数据库来通过验证。

## 最终验证

AI 套件从 72 项增至 76 项，固定 16 套总数从 260 增至 264，清单及 runner 计数同步更新。完整 `.tmp/verification-6.3-AQ/results.json` 的 13 项检查全部 exit 0：根测试 222 文件 / 2,031 项通过，常规运行按规则跳过 PG 16 文件 / 264 项；移动合同 669、API 合同 4、架构 142 模块、runtime lock 40 包，以及类型/移动规约/config/构建/资源预算通过。lint 0 错误、46 条既有警告。

冻结源码后串行执行独占 PostgreSQL 16 套 / 264 项，全部通过、0 跳过、errors 为空。报告 `.tmp/postgres-verification/4b33046e-269e-4f75-8521-37a93c347d65/report.json`；容器 `1928b38e85e6ec811eef22515b735091191013d3edc6ffc039977e94f27f56af` 已删除且 verifiedAbsent=true，deploymentReady=false。提交后审计 `.tmp/verification-6.3-AQ/audit.json` 核对最终源码指纹与这份报告一致。

## 接入与交接边界

本批仅修改候选提交仓库的拿锁后校验、相关合同及固定测试计数；没有新增或修改迁移，0094/0095 候选 SQL 与校验和不变，主清单仍为 0093 / 93 项，候选表仅在隔离测试显式应用。没有接入主 worker、bootstrap 或 API 路由，原键查询与私有结果合同仍待补齐。

原始 50 个 WIP 在源目录和本目录保留字节及未提交身份，固定引用不变。依赖、Expo、原生 SDK、现有环境与部署未变更；真实 AI、支付/退款、上传/分享/报告/推送和 Internal Release 继续关闭，CB-03 缺口未放行。
