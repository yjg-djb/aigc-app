# 0149维护双库备份接线

`maintenance_backup.backup_databases`复用已审查的daily backup加载器及原Snapshot/AESGCM/隔离restore算法。它接受持有原owner锁的db-ready owner、已认证backup engine、真实journal读取及key封存/读回函数；没有宿主CLI或JSON授权开关。

开始前读取实际两库cluster/OID/其他客户端；逐项绑定当前容器ID、镜像、用户名和数据库。每份显式只读导出快照核对coverage时间，记录快照ID、source角色、所有非系统schema数据指纹及明文dump摘要。密文AAD同时绑定operation、数据库身份、coverage/checkpoint及快照；密文、AAD和密钥包落盘后读回，隔离恢复先建源角色再核指纹。源库不写、不停、不挂到辅助容器；恢复夹具沿用原network=none/tmpfs方案。

前后及每个备份引擎命令边界复核owner、两库ID、状态摘要和journal/checkpoint；不允许已有输出目录、覆盖文件、软链接或多硬链接。失败保留intent及已有证据，没完成全部核验就不写成功回执，不自动重做。过程中如guard失效导致隔离恢复容器无法确认清理，按原intent独立核对处理，不能把备份当成成功或移除未知资源。

本机[验证](maintenance-backup-validation.json)包含6项Linux边界测试及2场真实双PG/真实journal/实际dump与恢复组合案例。初次测试超时参数不符合原Docker上限，修正夹具后通过，失败输出和清理记录一并保留。数据是合成夹具，密钥封装是测试AESGCM，未验证systemd-creds或离机取回；这些范围均明确记录。测试运行时增加的加密依赖仅在本机测试镜像，不是APP依赖变更。

返回`backupBinding`兼容实际`assertDeletionBackupCoverage`，使用两份明文dump摘要；密文摘要另列。`snapshotCoverageBound=true`只描述本次快照与基准绑定。跨库快照非原子、单个PG观察不证明持续排除写入；`writerQuiescenceVerified`、`independentRecoveryCustodyVerified`、`migrationAuthorized`、`deploymentReady`均false。外层还须连续控制真实写入方、独立认证engine/钥匙保管并持久确认迁移前置条件。

本段没有执行0149迁移、政策发布、服务提升或开放入口。完整C执行包与D整包演练未完成。继续按[原计划](../../deliverables/takeover-0149-20261114-v1/00-已确认推进计划.md)与[经验教训与规则](../../docs/handoff/经验教训与规则.md)R3/R6/R7推进；服务器命令仍由用户执行。
