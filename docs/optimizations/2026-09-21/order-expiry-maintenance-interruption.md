# 订单取消维护中断：备份已恢复核验，投影版本不符

> 最新状态：本次中断已恢复，revision235、入口开放、新版本 ready，订单到期主线上线验收完成。见[实际恢复与上线证据](./order-expiry-live-acceptance.md)。以下保留中断时的历史事实，不代表当前停服。

服务器已安装 0fd4950e 修正版，旧 f6aca495 工具保留在 order-expiry-tools-previous-f6aca495。候选 admission 目录已建立且为空。修正版只读 check 和真实 Host 工厂/原服务 readiness 均通过，随后按用户明确维护授权执行 apply。

进度进入 229、orderExpirySwitch=stop-intent。旧运行时已停止，pending=null，容器/网络均为 0，两个原数据卷保留，入口关闭。新版本未启动。最终备份意图已存在，不可删除或重置以再次 apply。

备份目录 /var/lib/ido-order-expiry-backup-v1/0ea8617785d04ef4a68248599e0a4886，包含 key.credential、app.dump.aesgcm、identity.dump.aesgcm 及原隔离恢复意图。缺少最终 receipt、columns 和 order-expiry-backup-complete.json，故流程正确拒绝继续。

已按必要恢复授权重新验证已有密文，未重做 pg_dump。持有原锁并保持业务停止，临时启动归属明确的维护数据库，解封原密钥，将原密文恢复到新的隔离容器，全表摘要匹配：

- app：178 表、785 行，472c922c349f3c069dcbd0b2a8dc4319149cef728e017e6d33ebbabf993ab93a。
- identity：100 表、3102 行，ecc7db2c267951e6941c5248fcd851130324d58465f9abab471e307fc509c390。

维护数据库及隔离恢复容器已通过 finally 清理。恢复意图保存在该备份目录新 recovery 子目录。业务入口没有开放。

根因定位：沿用的 rehearse-restored-upgrade.old_columns 固定要求 175 个非迁移表，而当前 178 表除迁移账本后为 177，包含后续安装的 agent_runtime_tasks 和 agent_runtime_task_traces。新增 order-expiry-projection.py 使用同一清单验证的原算法、精确 177 数量并强制两张 Agent 表存在，不减少全表数据备份比较。4 项本地检查通过（正常177、少表、多表、缺Agent表）。

必要恢复修正版为 32 文件清单 e48cd57c2fe9927e6b67eacb148c8e3e5179a22a896abb37edad45d641077163；归档 .tmp/business-release/expiry-maintenance-e48cd57c.tar.gz，48518 字节，SHA256 132a3e95db67c7e89b0d4d475083586521b21b76c2b7fd29efa8ff055d4a45ef。拟上传目的地 ecs-user@47.115.73.81:/home/ecs-user/order-expiry-delivery-20260921-v1/。

自动审批拒绝修正版上传及此前复合命令，认为需要针对该新归档及摘要重新授权；该上传和复合命令中的提交均未执行。不可通过内存执行等替代路径绕过。已单独保存本地源码与记录。当前处于维护中断，必须明确告知用户业务暂不可用；不能宣称已上线或正常服务。恢复前须复核原维护窗口，不能改时间或自动续审核。

下一步：获准后安装修正版，核验已有备份边界与密文，明确恢复未完成的 receipt/columns/completion（保留原意图），再由既有 recover/finish 流程推进。若时效不足须停止并取得适用的后续维护授权，不重置旧时钟或收费审核记录。

## 后续实际结果

用户再次明确允许上述具体归档上传。e48cd57c 已上传并在持有原 Progress 锁时安装，旧 0fd4950e 工具保留在 /srv/ido-mobile-candidate-v1/order-expiry-tools-previous-0fd4950e。新 32 文件清单验证通过。

恢复在检查原备份 boundary 时被原维护时间预留规则拒绝，尚未执行本轮补齐凭证或再次恢复临时库。随后只读检查：原窗口剩余 1136 秒，select 阶段要求至少 1200 秒；运行状态 stopped，backupCompletionPresent=false。这不是原30分钟已经全部过去，而是剩余时间不足原先规定的后续操作预留。未改旧时钟、未降低预留、未新增审核。当前入口关闭、旧服务停止、新服务未启动，需明确新的恢复维护窗口和相应审计流程后再继续，不得将安装成功当作恢复成功。
