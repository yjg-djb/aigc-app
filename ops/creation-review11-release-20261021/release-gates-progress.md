# 第11轮：支付观测后的本地发布检查进度

2026-10-21。此页记录已经实现的检查组件及下一阶段接入点，不能作为服务器执行说明或发布许可。

## 已收到的线上证据

`observed-payment-expiry-observation.json` 保留用户截图转录及摘要。2026-10-21T08:09:43.271658Z 的只读快照确认：pending=2、matchesPriorExpiryFilter=2、remainingPending=0。计数差值来自第10轮既有筛选，数据库没有被清理，支付渠道状态没有被核实。该次观测没有重跑原26项活动统计，没有建立停止写入的屏障，也没有放行发布。

## 已完成的离线组件

| 组件 | 已实现内容 | 最终专项测试 |
| --- | --- | ---: |
| `release-database-gates.py` | 复用精确v2收集器，将26项活动、2项支付分类和4项事务统计合并；保留身份、账本、四表catalog及前后绑定校验 | 13 |
| `rollback-zone-compatibility.mjs` | 实际旧API解析原始区域，识别整项丢弃、截断和不明结构；不是单纯查字符串 | 17 |
| `rollback-composition-compatibility.py` | 实际旧/新Pydantic解析合成输入，并核对旧渲染器支持的所选工艺 | 12 |
| `compatibility-zone-paths.py` | 两个持久化路径的完整提取；历史geometry按真实旧恢复函数映射，不先过滤/截断 | 18 |
| `compatibility-composition-paths.py` | 四个持久化路径的提取；job归属、prompt/input双份一致性、所有状态及input/receipt区别 | 14 |
| `compatibility-process-scan.py` | 六表投影逐行计数、快照摘要、未知/不兼容阻断、累计大小/行数/深度限制及封闭错误码 | 12 |
| `test_compatibility_process_integration.py` | 四路径接实际旧/新schema和计数器；10工艺×4路径的40行矩阵，另测completed和异常输入 | 3 |

最终89项专项测试通过、无跳过。四路径矩阵20条旧工艺兼容、20条新工艺不兼容；不是40条线上记录。另一次真实PostgreSQL16.15临时数据库验证确认合并查询的32键、127条合成账本及四表catalog吻合，本地身份被生产身份守卫正确拒绝。测试环境无网络、无拉取镜像、无业务数据；没有服务器连接、付费调用或安装包构建。

每组结果及最终文件SHA见本目录对应 `local-*-validation.json`，综合文件清单见 `local-release-gates-stage-validation.json`。新的source/tool文件尚未导出为服务器交付包，现有上传文件与成功回执保持原样。

## 判定范围与调用合同

固定业务来源为 `631f201c90eafcd9560931a756e0b5f4a7f4556c`，旧API为 `185e140a586dbfd07561ea8b4ee8efc74b1aa9fb`，旧引擎相关模块为 `72f56d825eb9724bd47c2dcf6f92e37c156c98a2`。实际旧引擎采用历史组合来源，不能由后者推断整个线上文件树。完整静态消费者范围和引用证据见 `compatibility-scope-audit.md`。

扫描器入口接收 `ido-review11-process-snapshot-v1`，精确六表均必须提供 `totalRows` 和 `rows`，不允许遗漏空表、额外表或截断。最多5000行、8MiB、200000节点、深度48；各提取器还有更小的单记录上限。超限须拒绝并另行设计完整枚举，不能提高成功计数或只取前N行。所有 `unknown` 都阻断判断。

| 表 | 每行投影的精确键 |
| --- | --- |
| `product_templates` | `manufacturing_rules` |
| `ai_designer_turns` | `input` |
| `ai_designer_generations` | `snapshot` |
| `ai_generation_jobs` | `kind`, `input`, `prompt`, `agent_binding` |
| `ai_agent_submissions` | `request_body` |
| `agent_runtime_tasks` | `snapshot` |

`agent_binding` 必须由收集器实际关联 `ai_agent_app_tasks` 得到：`{count:0}` 或 `{count:1,agent:creative|display}`。缺证据、多个绑定、kind矛盾或prompt/input不一致都归unknown。数据必须覆盖所有保留状态；completed任务仍可能被修订。

`project_zones`/`project_compositions` 的 `present` 仅表示提取到了内部原值；必须继续交实际旧分类器。内部 `zones`/`compositions` 不得写入日志、回执或交付包。最终汇总只返回固定表名、计数、快照摘要及范围标志。回调失败返回固定失败码，不能输出原异常内容。

没有在此模块做共享DTO、引用/幂等字节关系、全库catalog、数据库来源、实际完整枚举或writer静止证明。它因此始终保留这些证据为false，即使所有提供的行都兼容或六表都为空。新增工艺出现在简报文字、模型建议或CompositionReceipt.process，不自动构成执行输入不兼容；需要对应旧DTO规则和实际消费路径。

## 接入顺序（本轮已完成第1项，当前结果见 process-observation-progress.md）

1. 在既有v2身份及绑定守卫下实现正式收集器：固定表/列/catalog注册表，同一只读事务完整枚举六表并关联job归属；把本组件接入经过来源认证的旧API/引擎隔离校验器。完整范围限定为本轮新增工艺的读取/执行差异（review11-added-process-execution-contract-v1），不再把未变共享DTO及全库引用完整性扩展为本次必须重建的审计项目；必须继续核对prompt/input副本和job归属，以及全部保留行、旧解析器和实际执行输入。原始用户行只在受控内存中流转，最终仅输出聚合证据。
2. 实现实际停止写入与数据库受控接管。现有 `linux-supervisor.py` 停止整个部署时会移除app-db和identity-db容器；因此不能先停止再继续向旧DB容器ID发查询。复用固定源码的 `maintenance-database.py` DatabaseTakeover/DatabaseHandoff 和 `purchase-stopped-writers.py` 的卷所有权、网络与namespace检查思路，使用第11轮独立claim、租约与状态机。不能将docker pause或只关AI admission当作已证实的writer屏障。
3. 在关闭写入后的受控数据库中重新运行活动/兼容检查，再做加密备份、隔离恢复及逐表指纹核验。仅准备阶段失败可保证旧服务未动；若已进入停止窗口，失败必须依状态机保留关闭或执行一次有证据的受控恢复，不能承诺“备份失败时旧服务始终没停过”。
4. 协调选择新API、引擎、商家web，交接30/90天维护timer并核验健康及入口。保持现有已建镜像，不重建安装包、不迁移表、不立即prune。新服务可能写入后回退，必须重新关闭写入并扫描兼容；有新工艺/unknown或无法证明完整性，阻断自动重开旧服务，保留数据。
5. 完成正常、失败、部分切换、恢复仅一次、timer交接等本地演练后，再从已提交工具生成有固定大小/SHA的短Bash交付命令。用户在服务器执行；当前阶段没有新的服务器命令需要运行。

第11轮协调切换控制器、收集器完整接入、备份恢复和真实上线验收尚未完成。所有本地通过结果保持 `rolloutReady=false`。
