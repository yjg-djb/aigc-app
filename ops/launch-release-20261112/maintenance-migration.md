# 0149备份后迁移接线（2026-11-15）

`maintenance_migration.migrate`连接同一维护owner的coverage双库备份与真实0149迁移。先核对备份格式、密文/AAD摘要、两库容器/cluster/OID、原状态与journal/checkpoint，再要求受信控制器实时认证全部写入方、制品来源和独立保管；普通JSON/布尔字段不能替代该函数。生产认证适配尚未接通，无服务器CLI。

原owner锁目录中按operation固定名称独占创建迁移记录，目录0700、不可覆盖文件0400。先写intent、只读生成plan并写盘，再写dispatch并fsync，才派发apply。相同operation已有目录即拒绝；计划清理失败或授权撤销不派发。apply回包、只读回读和结果分别保留。结果未知、验证失败或记录持久化失败均不自动重跑；异常的`failureRecordConfirmed`明确区分失败记录是否成功保存。即使盘上出现verified文件，调用中的fsync异常仍不能被文件存在自动覆盖成成功。

`migration-control.mjs`通过固定API镜像中已有的真实plan/apply模块执行。数据库密码只走原credential读取和stdin，不放命令参数、环境或日志。辅助Node进程仅共享现有app-db网络命名空间，连接127.0.0.1，不挂业务数据卷，也不注册第二个数据库所有者。源镜像、控制器代码及前置适配器仍须由外层完整执行包认证。异常时容器响应不明须按固定operation名称/标签/镜像只读核对，不能盲重发run或启动旧版。

成功必须取得`migration0149-applied`并只读检查完整137项账本、准入守卫和已安装政策/runtime。历史reconciled或只有进程退出0不算本操作成功；不重写余额、不重置使用量、不发布daily30，不开放入口。回读不能证明哪个operation提交了事务，保留原`operationOwnershipProven=false`。

[最终源码验证](maintenance-migration-validation.json)含13项Linux边界测试和两场真实双库连续演练：真实0148结构→coverage→双库加密备份→隔离恢复→0149→137项回读；另一次真实提交后注入回包丢失，仍保持unknown，后续只读确认0149但拒绝再次派发。两场均保留两库ID，业务库恢复指纹覆盖190张表及真实`ido_display_source_eraser_v1`角色。数据为本地合成，身份库只有隔离测试结构；未声称完整线上业务数据或真实Keycloak验收。

测试运行：`python -B ops/launch-release-20261112/test_staged_owner_linux.py --backup-migration-local <本地测试依赖receipt路径> success`，异常场景末参数`lost-ack`。限定Windows本地Docker Desktop、随机容器/网络/卷，不访问服务器；两场精确资源清理已确认。测试依赖镜像沿用上一阶段固定回执。

C完整执行包/D整包演练仍未完成。下一段是迁移证据到真实服务提升、政策回读和开放后验证；宿主构建/触发者适配、独立密钥及journal取回也仍须完成。必须遵守[原计划](../../deliverables/takeover-0149-20261114-v1/00-已确认推进计划.md)及[经验教训与规则](../../docs/handoff/经验教训与规则.md)R3/R6/R7，服务器命令由用户执行，本文不是上线命令。
