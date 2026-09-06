# 6.3-AV 创作 Agent 观察前尝试资格校验

2026-09-06，北京时间。接续 AU `7f31bd9`，按用户“继续”指示推进本地阶段；自动化保持暂停。

## 行为变化

原 observeAttempt 在上游查询完成后才核对写入租约，已过期或已被替换的 worker 虽然不能保存观察，仍可能发起不必要的 manifest / GET。本阶段增加当前尝试的前置资格校验，提前结束这些调用；既有写入保护继续保留。

仓库新增 assertAttempt，先捕获原 generation、user、attempt、worker，在一个短事务中复用取得任务行锁后再检查时钟的 lockJob。要求本人任务仍为 processing、attempt 与 worker 匹配、租约有效且有关联项目。检查结束后事务即提交，不持有锁等待上游网络。

observeAttempt 顺序变为：捕获原尝试 → 前置校验 → 按本人持久绑定恢复原任务 → 按原尝试写入观察。前置校验失败不会读取提交或发起上游请求；前置成功不是整个查询期间的授权保证，查询后 recordObservation 仍重新检查当前 attempt、worker、租约、绑定和状态推进。

用户按本人身份使用的 checkpoint、recover 和有界 observe 仍不要求 worker 租约；即使 worker 已过期，用户仍可读取原绑定任务。没有把 worker 资格规则扩大到这些只读入口。

## 验证范围

新增 4 项单元测试，验证前置/恢复/写入顺序、前置失败零读取、等待前固定原尝试，以及本人只读入口独立。修复前新增场景中 3 项失败，修复后与其他提交/观察相关测试组成 138 项定向回归，全部通过；日志 `.tmp/verification-6.3-AV/attempt-before.log` / `targeted.log` 保留。

只读和创建流程的 mock repository 将 assertAttempt 标为禁止操作，确保前置校验仅用于 worker 观察。原异步捕获测试增加明确的读取开始信号，保持其原命令捕获断言。

新增 3 项真实 PostgreSQL 合同：错误 worker / attempt / owner 及过期租约在 HTTP 前拒绝；有效租约在任务行锁等待中到期后拒绝；预检通过后、新 worker 在查询期间接替，旧尝试的观察写入仍失败，新尝试可正常保存。最后一项也验证前置事务不会持有任务锁跨越上游查询。

AI 套件从 91 项增至 94 项，固定 16 套从 279 增至 282 项，清单与 runner 计数同步更新。原观察进度及派发关联在拒绝场景中保留，用户只读恢复仍可查询原 taskId，没有新增 POST。

## 最终验证

完整 `.tmp/verification-6.3-AV/results.json` 的 13 项检查全部 exit 0：根测试 225 文件 / 2,085 项通过，常规运行按规则跳过 PG 16 文件 / 282 项；移动合同 669、API 合同 4、架构 142 模块、runtime lock 40 包，以及类型/移动规约/config/构建/资源预算通过。lint 0 错误、46 条既有警告。

冻结源码后串行执行独占 PostgreSQL 16 套 / 282 项，全部通过、0 跳过、errors 为空。报告 `.tmp/postgres-verification/58429db1-aa0a-480b-8795-beff4f567fdb/report.json`；容器 `dac54e0fafb22cfccf6f0a875e4a5fa501cda469474b590b355e0a324709d2f4` 已删除且 verifiedAbsent=true，deploymentReady=false。提交后审计 `.tmp/verification-6.3-AV/audit.json` 核对最终源码指纹与报告一致。

## 接入与交接边界

没有新增或修改迁移，0094/0095 候选 SQL 与校验和不变，主清单仍为 0093 / 93 项，候选表仅在隔离测试显式应用。没有接入主 worker、bootstrap 或 API 路由，原键查询与私有结果合同仍待补齐。

原始 50 个 WIP 在源目录和本目录保留字节及未提交身份，固定引用不变。依赖、Expo、原生 SDK、现有环境与部署未变更；真实 AI、支付/退款、上传/分享/报告/推送和 Internal Release 继续关闭，CB-03 缺口未放行。
