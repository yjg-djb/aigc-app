# 购买维护核心的宿主接入要求

最新现场状态：当前服务/生效配置与候选交付预检通过，维护记录 opened/revision 287。购买专用备份和临时数据库记录已与旧维护记录分开，安装/退出/切换/恢复使用同一套新路径。详见[现场预检与修复](purchase-host-preflight-result.md)。其他写入者与完整宿主执行入口尚未接通，不能直接迁移或切换。

源码 `4f7e7e446e5f5639f3f370f3507e7292c25eb150`，原始状态为本地核心通过。第五十四批已完成独立私有输入／管道／持久日志和备份绑定，仍无完整服务器 supervisor；最新状态见文末。本文是接入说明，不是执行命令。

## 大白话解释

安装程序已经学会“先记下要做什么，再整批保存；断线后查清是否保存成功”。下一步要让服务器真的提供这份记录，以及确实停写、确实备份并恢复验证的凭证。测试里的一组 true 不能代替这些事。

## 宿主职责

1. 使用既有全局 Progress 排他锁和独立 purchaseMigration 字段，保存受保护、可核对所有者／权限的持久记录，锁覆盖整个执行与恢复期；落盘成功后再返回 CAS 成功，不清空、覆盖或借用旧迁移日志。
2. 通过 `purchaseMaintenancePlanSha` 生成新操作域的摘要。交付摘要覆盖所有参与的 API／Agent／维护工具和源码，image 对应维护执行镜像；configurationSha256 必须绑定实际生效配置的受保护回执，不能把密钥原文放入计划。restoreReceiptSha256 必须指向本次备份实际恢复验证回执。
3. inspect 必须重新验证主机事实和计划绑定，不能把传入 JSON 里的布尔值原样返回。完整写入进程清单含 API、Agent、worker、定时任务及其他同库写入者；关闭入口不能仅靠杀死当前 Node 进程。失败后维持关闭，恢复服务是独立决策。
4. `previousWorkerReaped` 指本次重试之前的旧执行进程已结束并被回收；先回收再重读。数据库事务锁负责等待旧事务结束，不能替代操作系统进程回收。维护窗口失效、无法检查或锁丢失即停止。
5. 新入口必须使用购买计划摘要绑定私有输入帧及宿主通道。现有 `maintenance-input.ts` / `maintenance-entry.ts` / 旧通道使用旧迁移摘要，不可未经修改直接连接新核心，更不能把新的记录写成旧阶段值。凭据不放命令参数、日志、仓库或 APP 配置。
6. 完成入口／宿主集成后，补测持久记录断电边界、进程终止、超时回收、旧记录拒绝及完整备份恢复；在固定来源的真实备份副本上重做安装演练。此处尚未执行这些验收。

## 数据库状态与处理

| 原持久记录 | 当前只读结构结果 | 处理 |
| --- | --- | --- |
| 无记录 | 0138＋saved_work 通过，三扩展缺失 | 前置条件通过后写 intent，再在事务中严格验证和安装 |
| 无记录 | 三扩展全部通过 | 拒绝认领；查明此前操作 |
| 同计划 intent | 三扩展缺失 | 复核前置条件及原公共对象，再尝试同一批安装 |
| 同计划 intent | 三扩展全部通过 | 只读复核后写 complete，不重复 DDL |
| 同计划 complete | 三扩展全部通过 | 只读返回已完成，业务入口仍关闭 |
| complete 对应缺失、异计划／旧日志、结构漂移、半安装、读取错误 | 任意 | 停止；保留记录，不猜成功、不删结构、不自动恢复服务 |

缺失扩展的 source 分类没有保存完整原数据库指纹，不能当成完全回滚的证明。数据库结构通过也不代表购买、库存、支付、媒体或真机通过。

## 仍缺的实物资料

当前没有新服务器镜像／完整来源证明、生效配置回执、新停写备份及恢复回执，购买专用私有输入入口已经存在，但真实 supervisor、环境／进程回收验证仍未接通。[最新清单](phase54-evidence/maintenance-readiness.json)中仍缺的现场字段保持 null；不得填入测试摘要后生成一键上线命令。APP 安装包仍需每次明确批准。

第五十四批已接通购买专用私有输入／通信入口、持久日志和备份回执验证，86 项本地测试（37 新增＋49 回归）通过，包括真实 Python 管道＋Progress 磁盘日志＋PostgreSQL 整批提交。见[第五十四批记录](implementation-phase54.md)。旧维护工具未修改；真实服务器 supervisor、运行配置／旧执行进程回收验证和新停写备份仍待接入，当前不可直接上线。下一步完成购买执行进程生命周期与现场交付绑定，再形成具体服务器步骤。未改 UI、构建安装包／镜像、部署或真实交易。

第六十三批补齐独立查库回调：从 `purchase-readback.py` 加载 `PurchaseReadback(worker, resources.source, credentials)`，将该可调用对象传给 `worker.run_once(evidence, readback, credentials)` 或 `worker.recover(evidence, readback)`。reader 创建时不执行，调用时必须已有真实 worker.binding 且该安装进程已停止；resources.source 必须来自当前受控数据库卷接管，不得用未核对的容器资料代替。过期后的清理另须使用原 cleanup 边界，不会由 reader 延长窗口。不能使用旧 resources.readback 的 0138 账本结果代替本回调。完整现行服务停写／备份／切换入口仍待连接，详见[第六十三批](implementation-phase63.md)。

第六十四批增加 `PurchaseFlow`，接入顺序是先由当前版本的宿主关闭入口并完成停写，传入含原 stopIntentSha256 的六字段 scope 和预先审核的 Progress 基线，调用 `prepare(resources, backup_module, host_key)`，然后 `install(source_directory, verify_sources, credentials)`。prepare 绑定同一个 DatabaseTakeover 的 C、Progress 和 scope_sha；首次 ensure、冻结后仅 reopen，真实 BackupEngine/BackupEvidence 生产及复验备份。install 内部连好 PurchaseEvidence、PurchaseWorker 和 PurchaseReadback。

该类的 stopped(scope) 必须核验原停写记录、原维护窗口、实际生效 units、关闭的入口和所有写入者；environment(image, delivery, configuration) 必须验证实际文件／镜像／生效配置；previous_worker(scope) 必须排除未回收的旧执行进程，只能识别排他锁下确切绑定的当前执行进程。三个回调都没有生产默认实现，不能用 lambda true 作为现场接线。恢复模式不负责突破失效窗口或回收未停止的旧进程，须先经过独立受控清理。该组合没有服务切换／重开入口能力。详见[第六十四批](implementation-phase64.md)。

第七十一批已增加 `purchase-completion.py` 的 `complete(session, backup_module, host_key, attachment, credentials, ...)`，将原安装／退出与新服务切换串联。切换后恢复不再调用旧配置检查，原计划、备份和启动记录保持绑定；启动前数据卷释放与启动后数据库只读检查分阶段执行。宿主仍须接入 `authorize/environment/other_writers(action, plan, switch_record)` 的真实检查（select/start/stop），固定来源加载入口尚未完成；不能以常量 true 代替。63项本地流程测试通过，未现场实施，详见[第七十一批记录](implementation-phase71.md)。
