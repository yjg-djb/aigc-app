# 第11轮切换：主机适配器接入清单

2026-10-22，只读源码审计；仓库 `ido-claude-full-20261013`，审计时 HEAD `fc1b43cc56dae24c64aab27b4d3eb27d8506d183`。以下路径相对该仓库，行号对应实际已读源码；未连接服务器、未读取私有 runtime、未执行停止/切换。

**当前最小必要工作是本地实现并演练切换状态机与主机适配器。现有第11轮目录没有正式 switch/run-template/prepare-switch 控制器，不能给用户发送停止命令。** 已有检查组件应直接接入，不继续要求用户重复历史诊断。

## 最新 v4 证据边界

用户截图：`2026-10-22T02:27:14.913760Z` 的六表快照共262行，`incompatibleRows=0`、`unknownRows=0`、`blockerCodes=[]`，`addedProcessRollbackCompatibleOnlyAtSnapshot=true`。generation 的34行是13 compatible、21 absent；absent 表示没有本项工艺执行输入，不是21条全业务兼容证明。所有3次绑定检查稳定，数据库写入0、服务未切换。

这结束了本项历史格式诊断。实际切换窗口必须重新检查；`writerBarrierEstablished=false`、`formalPreflightPassed=false`、`rolloutReady=false` 保持。未变共享DTO、全库业务引用完整性不扩展为本轮新审计门槛。备份逐表指纹只用于确认还原与备份一致，不冒称全库业务语义审计。

## 已有公共源码及待接入合同

| 适配器职责 | 可复用入口与准确行号 | 尚需实现/核实 |
| --- | --- | --- |
| 预备阶段：父运行/镜像/web、租约、健康与TLS | R10 `ops/creation-review10-release-20261020/switch.py:151` lease、`:157` verify_delivery、`:169` verify_release_inputs、`:182` verify_startup_tls；R11 `ops/creation-review11-release-20261021/derive-runtime.py:434` derive | 固定第11轮三端产物与第10轮实际父值；区分准备完成与允许切换。预备失败不得进入停止阶段。 |
| 关闭入口并停止业务/维护writer | `ops/designer-orders/purchase-stopped-writers.py:42` base、`:129` verify；`ops/mobile-candidate/linux-supervisor.py:273` stop | 独立R11 lease、时间窗、持久阶段及单次dispatch记录；关闭入口不足以停止后台scheduler。停止当前维护timer并核实维护service退出，同锁防止检查期间prune。 |
| 接管数据库与隔离证明 | `ops/designer-orders/maintenance-database.py:20` DatabaseContainment、`:102` DatabaseTakeover、`:221` ensure、`:284` source；purchase上述verify检查额外卷所有者、读写bind mount、共享network namespace | 从固定旧模板/launcher产生R11独立scope和claim，不采纳任意live spec。supervisor的`:21` STOP_ORDER包含两DB，stop会rm容器，因此接管后查询维护容器新ID，同时保持固定database/system_identifier/OID/image/volume。 |
| 同一稳定窗口重新检查 | R11 `process-observation-entry-v4.py:43` configure；`process-database-observation.py:229` configure；`process-snapshot-query.py:35` build_projection_sql / `:262` validate_projection_result；`process-worker-transport.py:225` WorkerTransport / `:358` classify | 复用实际v4查询、旧新解析器与来源pins；现有collector依赖运行中state/template/binding，需明确接管binding适配，不可把预先截图或任意callback布尔值当正式证据。每次读/分类前后核对租约与containment。 |
| 加密备份、隔离恢复 | R10 `database.py:79` backup(host, upgrade=False)，含加密pg_dump、隔离恢复、前后fingerprint及恢复容器清理 | 接维护DB的受控host/db/reader，备份须在writer已停止窗口。数据库备份文件不授权自动全库恢复。 |
| 释放数据库卷、启动候选、协调timer | `maintenance-database.py:370` DatabaseHandoff / `:400` verify_released；R10 `retention.py:74` verify_files、`:89` verify、`:105` take_over、`:124` restore_previous | 两维护容器停止/移除并证明卷无附件后才启动业务；R11阶段/ownership替代历史migration/purchase字段。固定修后旧维护脚本SHA `c13bd118a90cdd809a5b602c22899931608e474d454fe6776004237b5185b8c2`，保留30/90天。Persistent timer启用可能补跑，须在同一交接协议处理。 |

上表短文件名 `database.py` / `retention.py` 均位于 `ops/creation-review10-release-20261020/`。这些是复用点，不是现成可运行R11适配器；尤其不能直接调用历史purchase入口或迁移完成journal。

## 禁止误用与恢复规则

- **不调用** R10 `database.py:121` install、`:134` prune；R10 `switch.py:474` 会安装观看历史表，`:420` 会立即清理，均不适用于本轮。
- **不复用** R10 `switch.py:437` restore_old 的无条件旧服务重开。新API即使入口仍关闭也可能有后台写入；失败后先停止新writer、受控接管、重新扫描，再允许一次有记录的旧端恢复。unknown/incompatible或无法证明停止/完整扫描时保留关闭、数据和诊断，记录 recovery-required。
- 在停止前失败可保持旧服务未动；进入停止窗口后不能承诺“备份失败时旧服务从未停止”。超时/结果不明不能自动重新发起create/start/恢复。
- 新stage代码若只注入测试host，必须标为离线状态机原型，不得报告真实writer屏障、正式preflight或可执行服务器交付。

## 本地验收重点

准备失败无副作用；部分停止/接管中断及租约过期；外来卷附件/网络客户端；DB镜像或身份变化；扫描非零/缺失/陈旧证据；备份/恢复失败；新服务写入后失败；恢复最多一次；旧timer和新timer不并行；所有失败保留卷与业务数据。真实适配器与隔离演练通过后，才从已提交工具导出固定大小/SHA的用户执行包。

当前离线模块拟定接口顺序：`acquire_lease → verify_readiness → persist_stop_intent → claim_stop_once → close_entry → stop_maintenance → stop_old_runtime → verify_writers_stopped → take_over_database → observe_fresh_v4 → create_encrypted_backup → rehearse_isolated_restore → cleanup_restore → return_database_volume → persist_stage_result`。仅接受 `kind=synthetic`，在任何生产操作前拒绝；不提供旧服务start或生产DB restore API。每项证明绑定execution/lease/window/claim及DB身份、卷、来源；scan nonce在停写确认后产生，不接受用户截图作为正式切换输入。独立审查重点是持久claim中断、重放或陈旧证明、清理后的复查、return DB失败与最终状态一致性。

## 独立审查结果

发现并修复两项：任意adapter `Refused`异常内容原可进入回执，现只输出封闭错误码；隔离还原后原缺少源库再次指纹核对，现要求cleanup阶段验证源绑定/维护容器ID及源指纹与备份精确一致后才能归还卷。对应8个独立测试方法通过（含多个畸形输入子例），见 `test_cutover_independent_review.py` 与固定源码摘要报告 `local-cutover-independent-review-validation.json`。

当前不阻断离线模块提交。原子持久claim、真实主机租约、完整带schema的表枚举、真实接管/备份/还原由未来主机适配器负责；现有内存fixture只模拟跨实例状态，不能证明进程崩溃后持久性。调用方任意构造的StagePlan及adapter声明也不是可信生产凭证；源码文档和全部结果保留synthetic范围、productionAdapterAvailable/liveWriterBarrierEstablished/liveBackupVerified/formalPreflightPassed/rolloutReady=false。


## 后续实现：三个实际主机部件已完成，尚未集成为控制器

2026-10-22新增posix_release_journal.py、review11-database-containment.py、maintenance-observation-transport.py。对应接入说明和精确验证范围见 [主机部件进度](host-components-progress.md)。上文关于“持久claim尚未实现”的描述属于前一阶段离线编排审查；现在已经实现并在真实Linux进程故障下验证，但真实部署锁、固定root预置、全部writer停止、受控创建/启动、备份还原和有界恢复仍须由生产控制器串联。不能把部件通过等同于完整适配器或线上预检通过。
