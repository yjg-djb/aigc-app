# 6.3-AA 服务端账号终态写入约束验证

日期：2026-09-06（北京时间）。接续 Z 的移动端编辑资格限制，本批补齐资料、偏好显式修改命令的服务端事务约束。

## 实现与边界

- `server/context/account.ts` 统一允许 `active`、`deletion_scheduled`，其他状态失败关闭，返回 409 / `ACCOUNT_WRITE_UNAVAILABLE`。冷静期仍可编辑。
- memory 仓储在原键回执检查后、版本检查与修改前检查状态。已有公共内存接口不能进入执行/完成终态，因此没有为了测试增加状态后门；内存验证覆盖公共冷静期写入、重放及版本冲突，终态实际仓储行为由 PG 验证。
- PostgreSQL 资料/偏好命令在原键回执检查后 `SELECT account_status … FOR UPDATE`，锁持有至修改、审计事件和幂等回执一同提交。缺账号返回 404；终态拒绝不会新增修改、事件或回执。
- 历史同键同内容回执可重放，历史结果不代表当前账号仍可编辑；同键异内容继续拒绝。这没有新增写入或重新激活账号。
- 补迁 X 遗漏的两处根 HTTP 测试夹具到必需的 `readAccessSession/recoverAccessSession` 合同。生产没有裸 token 兼容回退。
- 固定 16 套 PG 清单保持不变，账号套件新增 14 项，严格预期数量从 4 提高至 18，总数 175 → 189；计数仍精确匹配，不能用少跑/跳过冒充成功。未修改原有 CB03 50 个文件或运行器实现。

本批限定显式资料/偏好修改；`ensureIdentity` 终态身份同步、注销申请/取消的完整生命周期约束仍需后续批次检查。没有实现注销执行器、身份撤销、数据清除、导出权限保留策略或真实移动申请入口。

## 实际验证

完整检查索引：`.tmp/verification-6.3-AA/results.json`，13 项 exit 0。

| 检查 | 结果 |
| --- | --- |
| 根与移动 TypeScript | 通过 |
| 全仓 ESLint | 0 错误、46 条既有警告；本批未禁用规则 |
| 根 Vitest | 209 文件、1,691 项通过；16 个 PG 文件、189 项在无数据库根运行中按原规则跳过 |
| 完整移动合同 | 669 项通过，无跳过 |
| App API 合同 | 4 项通过 |
| 架构 / runtime lock | 129 模块、40 精确包检查通过 |
| mobile guardrails / config | 通过 |
| Vite build / bundle budget / media budget | 通过 |
| 独占本机 PostgreSQL | 16 套、189 项通过，无跳过、无错误，源码指纹未漂移 |

新增根 11 项；新增 PG 14 项涵盖两种终态、冷静期、缺账号、历史回执和同键冲突，以及资料/偏好在两个相反事务顺序下的锁行为。并发测试使用实际数据库事务及 `pg_blocking_pids` 观察阻塞关系，不用短延时猜测提交顺序；屏障在 finally 释放并收敛待处理操作。

首次根类型检查发现两处旧会话夹具；迁移后通过。首次完整根运行读取了尚未同步的计数夹具，18 个运行器单元用例失败；已同步独立精确计数并完整重跑通过，失败记录保留于 `results-initial.json` / `unit-initial.log`。PowerShell 子进程受现有脚本执行策略限制，后续在当前进程执行已审阅的命令列表，没有更改系统策略。

PG 报告：`.tmp/postgres-verification/13cb0ecf-e8fb-4df8-bdef-bc37e26a7822/report.json`。既有 `postgres:16` 镜像，本机独占随机容器、每套独立数据库；容器 `0ce2015ee6c78508c6b3e4fc196ead2e7b345620cab03db6353b8ccb71eeeaed` 已删除，`verifiedAbsent=true`。仅合成身份和数据，`deploymentReady=false`；不代表旧库恢复、staging 或主 App 真机通过。

## 保留约束

API b80 / schema 0093 未改变，无迁移、依赖、原生配置或发布变更。真实 AI、支付/退款及其他未准入能力保持关闭。原始 50 个 CB03 WIP 摘要和固定分支引用须保持原样；本批仅独立文件提交。9:00 按用户要求停止新增开发并汇总。
