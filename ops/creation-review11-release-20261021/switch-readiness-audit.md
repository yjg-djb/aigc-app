# 第 11 轮切换与数据回退审计

## 证据边界

本审计只读取 Git 提交，不读取工作区业务修改、私有 runtime、`.env` 或线上数据库，不执行服务器命令。审计基准：运维文档及第 10 轮实现取 `582b490fb954fe0dd4cb340a0393dc7bfd2e26cc`（下称 H）；业务源码取 `631f201c90eafcd9560931a756e0b5f4a7f4556c`（S）；旧 API 取 `185e140a586dbfd07561ea8b4ee8efc74b1aa9fb`（A）；旧 engine 取 `72f56d825eb9724bd47c2dcf6f92e37c156c98a2`（E）。以下行号均属于这些固定提交，不代表当前工作区行号。

镜像构建成功是独立交付证据；不证明数据库、写屏障、备份恢复、正式切换或数据兼容回退通过。本轮纯 runtime 派生及只读 preview 不实现下述正式 controller，也不能将 `rolloutReady` 改为 true。本文是实现依据，不是线上 preflight 回执。

## 1. 第 10 轮可复用结构与必须替换的行为

| 固定源码依据 | 已验证事实 | 第 11 轮要求（待实现） |
| --- | --- | --- |
| H `ops/creation-review10-release-20261020/run-template.py:217` | 独立 preflight 仅检查 progress、旧 complete、目录及镜像存在性，没有执行完整 `Host.check()` | 不复用其成功状态冒充完整切换准入；必须补实际绑定、健康/TLS、数据库、写屏障和备份证据 |
| H `switch.py:240,251,455,474`（同目录） | R10 的 check 要求 `viewing_status` 为 false；apply 调用 `DATABASE.install()` | R11 必须要求推荐表及 `viewing_history` 都已存在且 catalog 精确相同；不打包/调用安装 SQL，不修改迁移账本，不现场修表 |
| H `database.py:34,43,79,121` | status/viewing_status 在表存在时比较固定 catalog；backup 支持 `upgrade=False`；install 会先演练再执行生产安装 | 复用存在且精确的 catalog 比较及 `backup(upgrade=False)`；禁止 install 和 upgrade rehearsal |
| H `switch.py:396,419–420` | reopen(after) 会接管 timer，并立即 prune | R11 切换流程不自动 prune；维护验收与正常 timer 执行单独记证据 |
| H `switch.py:437` | restore_old 无新数据兼容检查即可选回/启动/重开旧服务 | 必须在旧 writer 启动前加入新鲜、完整、稳定的数据兼容闸门；失败保持关闭并记录 recovery-required |
| H `retention.py:81,96,105,124` | 新 unit 先禁用，接管停止旧 timer；恢复旧 timer 可因 Persistent 立即补跑；旧 maintenance 检查未固定内容 SHA | R11 固定已修复 R10 maintenance 字节及摘要，保留原 unit 字节；同锁接管，旧 timer 停止/禁用确认后才启新，恢复时核对修后旧入口 |

上述 `switch.py`、`database.py`、`retention.py` 路径均在 `ops/creation-review10-release-20261020/`。H README 第 89–95、107–135 行已要求无 DDL、观看历史保留、30/90 天维护和新数据回退闸门；这些是要求，尚不是 R11 controller 已实现的事实。

固定修后旧维护脚本为 127444 字节，SHA-256 `c13bd118a90cdd809a5b602c22899931608e474d454fe6776004237b5185b8c2`，root/0400；不得回装原 `/run` 临时目录错误的脚本。推荐会话保留 30 天、观看历史 90 天；timer 04:20 Asia/Shanghai、随机延迟 600 秒、Persistent。R10 维护 `busySkipped` 可退出 0，不能因此记成功；完整成功日志、当前 boot/PID/执行时间及 unit 退出状态仍需关联。

## 2. 写屏障：入口关闭有效，但不等于 writer 静止

S `ops/agent-experience/edge-admission.ts:26–31` 实际行为是：gate 关闭后，API 只放行 GET/HEAD 的 `/api/health` 和 `/api/health/ready`；因此同一 edge 下商家写入也被阻断。identity 仍放行，agent 仍放行 GET/HEAD。`ops/mobile-candidate/edge-runtime.ts:51` 在代理前调用该策略。

这只证明代码行为。正式检查必须将运行中的 edge 字节、挂载、路由、端口/网络绑定与固定实现对上，并证明 API/engine 没有绕过 edge 的其他业务入口。不能只因为文件叫 AI admission 就漏掉商家入口，也不能因为 edge 已关闭就认定所有写入停止。

S `server/candidates/agent-app-host.ts:140–158` 的 poll 不读取 admission，继续运行 scheduler；`server/candidates/agent-app-runtime.ts:233–236` 仍执行任务、designer、清理和 drafts.prune 等内部写入。host 的 shutdown 在 `agent-app-host.ts:89–93` 才 abort、停止定时器并等待 API/pass/已追踪操作。故“关闭 gate + 两次活动计数为 0”仍不是写屏障。

正式流程需要：同一发布 lease 下关闭并核实入口，停止或经过验证地暂停所有本轮相关 writer，等待在途事务和外部提交处于已明确处理的状态，再做最终扫描与备份。首次启动新 API 时，后台 worker 也可能在 gate 关闭期间写入；不能把“从未重开入口”当作安全回退充分条件。

可参考 S `ops/designer-orders/purchase-stopped-writers.py:42–50,129–191` 的现有 containment：关闭 gate、停止 runtime、固定执行窗口/lease、核对数据库卷及网络 namespace 使用者、拒绝未知写入 peer，入口/出口重复确认。但该工具绑定历史 purchase 布局，不能直接当 R11 证明。数据库 `pg_stat_activity` 只输出白名单角色/类型的聚合计数（不输出 query），核对活动或 idle-in-transaction 连接、prepared transactions；这只是排空证据，不能替代停止 writer 和隔离直连证明。

R10 发布文件锁（H `switch.py:151`）约束控制器/维护执行，不是所有应用 SQL 的锁；不得把它描述为数据库写锁。timer 和维护进程必须纳入同一停止/接管窗口，否则扫描期间维护仍会改变数据。只读 preview 不启动、停止或恢复这些单元。

## 3. 数据库只读准入的最小完整范围

1. **身份与运行绑定。** 固定数据库名、system identifier `7683155203019587622`、OID `16384`、容器 ID/镜像/启动代次和持久卷绑定，扫描前后复核。H README 记录的目标数据库为 `ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867`；不从任意运行环境自动学习允许值。
2. **完整迁移账本。** schema head 必须为 `0138_designer_order_intents`，但只比较 `max(id)` 不足。S `server/storage/postgres/runtime-schema-gate.ts:22–35` 已提供按顺序比较全部 `(id, checksum)` 的只读语义；从固定提交导出预期，不调用该文件的 initialize，也不执行 migration。
3. **实际 catalog。** R10 推荐表和观看历史的固定 catalog 可复用，要求全部已存在。核对列/类型/default/not-null、约束及 validated、索引及 ready/valid、owner、RLS/forceRLS、授权。设计/任务/不可变证据表还需固定范围的触发器及函数定义、RLS policy 定义，不能只比较 policy 数量或信任账本。至少覆盖下节扫描表及其写入/不可变性约束；不将任意全库漂移自动归为本轮允许差异。
4. **活动/不确定任务。** 保留旧 IDLE_SQL 的 queued/processing/cancel_requested、engine queued/running、designer queued/running、媒体发布、支付/退款等既有准入；补 creative completed 但未产生 confirmed source 的继续交付，designer outcome_unknown、durable intent、submission prepared/dispatching/outcome_unknown 等本轮重放或未知状态。未知状态或关系不一致须阻断，不能改状态、删除行或借重试“清零”。
5. **一致扫描。** S `ops/mobile-candidate/session-review-database.py:25,71–97` 可复用固定 SQL、REPEATABLE READ READ ONLY、超时及 ROLLBACK、本地 postgres transport、绑定前后检查和受限 JSON 输出。每次 database() 是独立事务，不能把多个调用称作同一快照。最终 catalog/身份/活动/兼容扫描须在已证明无 writer 的窗口内，采用明确一致的快照/分页协议；不采样、不忽略超时、页数/字节/深度超限或 JSON 解析错误。

旧 IDLE_SQL（S 同文件第 13–23 行）漏掉一条已证实的继续写入路径：S `server/storage/postgres/agent-app-task-repository.ts:171–188` 会 claim `completed` creative job，只要 `ai_confirmed_design_sources` 尚不存在。因此只看 jobs 的非终态数量会误报空闲。

备份复用 H `database.py:79`：固定 DB 绑定、加密 pg_dump、独立无网络恢复、完整表指纹及恢复容器清理检查，且 `upgrade=False`。最终稳定备份必须与 writer 屏障衔接；如果声称“停止旧服务前即完成稳定备份”，就必须先具备覆盖所有后台 writer 的真实暂停机制。没有该机制，应在 writer 停止后、选择新 runtime 前备份。任一步失败保持数据原样；备份存在不授权自动全库恢复。

## 4. 新工艺回退兼容扫描清单

扫描所有持久化行，不只 enabled 模板、当前会话或活跃任务。下表区分已证实的结构入口和仍需关闭的候选读取面；候选未完成分析时 `scanScopeComplete=false`，不能判定可回退。

| 表/字段及结构 | 固定 S 依据 | 扫描分类 |
| --- | --- | --- |
| `product_templates.manufacturing_rules.design_zones[]` | `server/storage/postgres/merchant-catalog-repository.ts:378–387`；`server/context/merchant-catalog.ts:470–488` | 必扫原始 zone，含 draft/disabled；省略字段会保留旧值，不能假设保存自然删除新数据 |
| `ai_designer_turns.input.manufacturing`、历史可选 `.designZones`，以及 `.compositionLimits`、`.styleOptions`、`.previousDesign`/result | `designer-session-repository.ts:120–128,280–290`；`server/context/manufacturing-constraints.ts:144–151,175–198` | 当前 manufacturingGuideView 不保存像素 zone，仅 compositionPositions；restore 仍支持历史 designZones，不能漏掉。其他 brief/位置/风格字段按已审结构识别，不能全字串 grep |
| `ai_designer_generations.snapshot.command.input.creative_agent.image.composition`；snapshot 的 template/design | `designer-session-repository.ts:291–295`；`server/context/designer-generation.ts:24–26` | 已编译 composition 及其 process/zone.processes 必扫；快照不可变，不能改写救回退 |
| `ai_generation_jobs.input.creative_agent.image.composition`；对应 `prompt` 文本 JSON 副本；关联 `ai_agent_app_tasks` | `agent-app-task-repository.ts:126–128,171–188` | 必扫终态与非终态；prompt/结构副本应校验关系，缺 confirmed source 的 completed 还可继续交付 |
| `ai_agent_submissions.request_body`（文本 JSON），根 `.image.composition` | `creative-agent-submission-repository.ts:69–91,121–123`；`server/context/creative-agent-task.ts:49–65` | 请求体不是 creative_agent 包装形状；持久化提交及 outcome_unknown 不可排除 |
| `agent_runtime_tasks.snapshot.context.input`、`.context.intermediate_results`、`.result` | `ido-ai-engine/backend/app/tasks/postgres_store.py:61–105,113–120,162–200`；`app/schemas/tasks.py:34–50` | 引擎完整 task snapshot 用于读取/恢复/修订；HTTP for_client 去重不代表数据库已删副本；输入与结果中的 composition 语义都须核对 |
| `ai_agent_app_drafts.command_json`（文本 JSON） | `server/storage/postgres/agent-app-draft-repository.ts:7,31,55` | 草稿可再次读取；默认不因过期时间跳过，更不能调用 prune 后再声称兼容 |
| `ai_confirmed_design_sources.brief_json/identity_json`（文本 JSON）；`designer_purchase_versions.source_json` | `confirmed-design-candidate.ts:10–16`；`designer-purchase-source.ts:57–103`；`designer-purchase-version-repository.ts:38–39` | 确认源、再设计和采购来源相互绑定；已有不可变性/摘要不能被删除字段破坏。结构化 process/历史 manufacturing/composition 按明确路径处理，普通文案工艺词不是自动不兼容 |
| `ai_design_sessions.template/manufacturing_profile/intent/strategies/final_design`；create/intent/strategies/generation receipts 中对应快照 | `ai-generation-repository.ts:60,148–149,179–192,248`；`schema-migrations.ts:2323–2342,2567–2586` | 候选面已定位：旧设计流程有 JSON 及幂等回放副本。需逐读取路径证明哪些只是 brief/索引、哪些可再编译；未完成前不能从完整扫描清单删掉 |
| `ai_display_sessions.generation_input/generation_ids`、展示提交/任务结果及采购 quote/source 派生快照 | `ai-generation-repository.ts:61,272–275`；已确认采购源读取见上一行 | 候选面：须追踪到规范化输入/结果合同，明确 composition 是否可达及回放所需来源；本审计不声称所有候选已经证明无新工艺结构 |

本表短文件名默认 `server/storage/postgres/`；引擎 `app/` 默认 `ido-ai-engine/backend/`。未发现某字段写入新工艺，不等于证明永不含该结构；实现时需把闭合后的表/列/JSON 路径、类型、处理版本作为固定 scanner manifest。

### 旧版本识别必须同时覆盖解析和实际渲染

A `server/context/design-zones.ts:27,107–108,114–133` 的 area 允许集合只有「数码直喷、热转印、电脑刺绣、贴片刺绣、反光贴膜」；遇未知工艺或混合新旧工艺会丢弃整个 zone，解析返回数组并不代表兼容。band/plate 的「激光刻字」应独立保留。旧 API 还限制 process 数量和几何合同；应验证所有结构被完整保留，不得接受 silent drop 或 whole-image fallback。

E `ido-ai-engine/backend/app/composition/zones.py:11–12` 的 Literal 已含「激光雕刻图案」，但 `app/composition/render.py:302` 的 render_area 仍只接受 PRINT_PROCESSES 与 EMBROIDERY_PROCESSES。仅跑旧 Pydantic 验证会漏掉这一失败；旧 renderer 能力集合也是硬合同。新「UV 打印、热升华、丝网印刷、烫金、激光雕刻图案」出现在上述结构化 area/compiled composition 中，必须阻止旧端重开。

一般 `allowedProcesses`、`allowed_processes`、商家工艺介绍和自然语言 brief 早已允许工艺字符串；不能将全库出现这些中文词都判为新增格式。反之，未知 JSON 结构、解析失败、被旧解析器丢弃或无法证明旧 renderer 能处理的指令必须按 unknown/incompatible 阻断，不能默默计为 0。

扫描回执仅输出固定类别计数、范围版本、来源提交、完整性/稳定性结论和必要摘要，不输出用户 UUID、原始 JSON、prompt、照片 URL 或 SQL 错误原文。强制全部计数为非负整数，任何缺字段、截断或查询失败都不能等价“零不兼容”。

## 5. 最小分阶段交付与失败行为

1. **本轮：纯 runtime + read-only preview。** 只验证已提交来源、镜像/web 证据绑定和派生闭包；不 stage、不操作 DB/Docker/service、不生成可执行切换承诺。明确列出 DB、writer、backup、rollback、timer takeover 未验证。
2. **下一步：只读 DB collector + 纯兼容 classifier。** 固定身份/完整 ledger/catalog/任务查询和 scanner manifest，补上表中候选的读取面证明；用合成数据及固定旧/新纯解析合同测试，再由用户返回只读观测。只读观测仍不是稳定切换窗口证明。
3. **随后：正式 controller 的闭窗与恢复状态机。** 同 lease 关闭入口，证实 writer 停止和事务排空，做最终一致扫描与加密备份/恢复演练，再在同一窗口协调 API+engine+web，闭门验源/健康/DB/timer 后重开。任何失败先关入口并停止新 writer；只有重新扫描证明旧端兼容、范围完整、窗口稳定时才允许旧 writer 启动与重开。否则保持关闭、保留全部数据和诊断证据，转人工恢复或审查后的兼容修复。

必要定向测试应覆盖：历史表缺失/实际 catalog 漂移/账本 checksum 错误均拒绝且不执行 DDL；混合新旧 zone 整体丢弃、旧 Literal 接受但 renderer 拒绝；文本 JSON 损坏和扫描超限/缺页不计成功；terminal job/草稿/提交快照仍被扫描；completed 缺 confirmed source 不算 idle；gate 关闭后后台继续写入不能通过稳定性判断；新数据写入后异常路径不得启动旧端；timer 保留修后旧脚本且切换不自动 prune。不要用删字段、改工艺、强制终态、自动恢复整库或放宽解析来让这些测试通过。

**结论：源码足以确认当前入口门禁和 R10 复用边界，也足以确认新数据回退存在实质风险；尚不足以声称 R11 完整 preflight、writer 静止、数据库兼容、备份恢复或正式回退已通过。**
