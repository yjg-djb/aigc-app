# 0138 停写、备份与迁移准备流程组合

后续进展：`prepare_with_engine` 已直接接入实际备份引擎，并完成 [同一 Linux 进程的真实双库备份与迁移组合](./designer-linux-composition.md)。以下受控夹具说明是本文件最初 7 项测试的边界；最新组合已使用实际数据库、备份和容器迁移，但服务/主机密钥仍受控。

主线位置：里程碑 1「完整升级与失败恢复演练」，目前完成准备阶段的统一流程接线，不代表上线或完整 App 验收。基线 `5e77251a6`，检查点 `checkpoint/designer-flow-before-20260921`。

`maintenance-flow.py` 组合现有 RuntimeStopGuard、入口关闭算法、BackupEvidence、MaintenanceJournal 和同一份真实 Progress。已核验宿主加载器必须提供固定上下文、预先核准的 Progress 基线摘要、交付/双库身份范围、授权检查和实际备份工厂；没有 CLI 或默认同意。授权检查仍负责实际操作授权、审核有效期、交付核验以及相应阶段的业务空闲条件。本模块的维护期限不替代这些条件，也不延长既有审核期限。

执行顺序：

1. `prepare` 要求原运行时 ready 和有效服务配置符合绑定，在关闭入口前写入不可变停写意图。意图绑定范围、Progress 基线、启动标识、单调时钟、墙钟与不超过 1800 秒的窗口。已有意图只能验证，不能覆盖或刷新；重启、时钟回拨/异常偏移和超期拒绝继续。
2. `stop` 复用已核验 admission 模块，只允许关闭旧/当前入口。独占创建并 fsync 本次停止派发记录，再调用固定的主服务及恢复服务 stop。派发记录已经存在时只观察结果，不再次执行 systemctl stop。必须用现有 RuntimeHealth 确认入口关闭、服务停止、无容器/网络残留后才继续。模糊失败保持记录与入口关闭。
3. `prepare_migration` 把实际停写意图摘要作为 backup scope 的 stopIntentSha256，交给 BackupEvidence。备份前后均复核相同范围、锁、期限和停写状态；未完成的备份不会静默重建。
4. 两库备份恢复核验通过后，持久化最终 plan（包含 backupSha256）及原 Progress 基线。使用该基线创建现有 MaintenanceJournal，返回 plan、journal 和维护证据读取函数，供已实现的容器监督器接入。证据中的成功字段来自本次实际检查，不能单独传入 True 绕过。
5. 重建流程对象时核验固定 plan、原基线和现有迁移日志，复用停止派发/备份/计划；不改历史 Progress 字段，不把当前随意读到的状态当作新基线。

验证命令：隔离 Linux 容器中运行 `python3 -B /work/tests/ops/test_designer_maintenance_flow.py -v`，7 项全部通过：正常流程及迁移意图后的恢复、停止派发回复不确定不重发、观察到已停止后恢复、备份期间窗口过期、重启/时钟/范围变化拒绝、授权撤销/服务绑定变化拒绝、固定计划篡改拒绝。

验证使用真实 root 文件权限、fsync、固定 deployment-common.Progress 的 flock/原子日志更新、入口文件删除算法、窗口计算、BackupEvidence 和 MaintenanceJournal。systemd/Docker 状态与备份生成/恢复证明是明确的受控夹具，未启动真实服务或调用生产备份引擎。因此尚未证明同一 Linux 入口完成真实停写、加密双库备份、容器迁移及配套服务启动恢复。这里返回的迁移接口还需由经过验证的宿主装配容器创建/绑定/凭据提供者；不能直接对线上调用测试工厂。

无服务器写入、无数据库升级、无手机安装包构建。源码回退使用审查后的 revert；Git 不能撤销数据库或线上服务状态。下一验收点是用实际宿主适配器替换受控输入，将现有备份引擎和容器监督器放进同一次 Linux 演练，并接上升级后的服务选择、启动和失败恢复。

## 切换期间复核原窗口和已有备份

基线 `4afb0e457`，检查点 `checkpoint/designer-selection-evidence-before-20260921`。公共的授权、范围、时钟和租约检查提取为内部 `_window`；原 `guard` 仍严格要求旧版生效配置，迁移前规则不放宽。

`prepare_selection` 只从现有固定计划重建选择器，要求同一个 Progress 和停写检查器，复核原停止派发摘要、原期限、相同计划及 migration-complete 日志。切换阶段的 old/new/部分切换配置由已有 UnitSelection 严格核验，避免旧版生效配置检查阻断合法的向前恢复。调用者提供已验证的双模板 TransitionStopGuard、数据库权威回读及交付校验；没有默认授权。

重新建立 BackupEvidence 时绑定原 stopIntentSha256 和两个数据库身份，只调用 verify_plan，不调用 ensure、导出或恢复生成。`select_with_engine` 使用实际 BackupEngine 重读密封文件、解密认证及恢复证明；源库提供者只为复用引擎接口保留，不因复核重新导出数据库。该方法返回已核验前置条件的选择器，调用 select/select_and_transition 才会替换文件。

`tests/ops/run_designer_selection_composition.ps1` 共 26 项通过：原 14 项切换组合加 12 项窗口/备份流程测试（含 7 项原流程回归）。覆盖部分切换后继续、期限边界和撤权拒绝、缺失/改动备份拒绝且不重建、迁移未完成及停止派发绑定漂移拒绝。窗口、备份、计划原始字节保持不变，Progress 不额外增加。

实际双库 Linux 演练也通过：在真实 0138 事务迁移后，通过此新入口两次重读实际 AES-GCM 备份及恢复证明，并执行真实数据库回读，未重新停止、备份或修改账本。宿主生效配置/交付、密钥封装仍是受控输入；该演练没有执行真实 systemd 文件选择。生产完整入口及启动失败恢复仍待装配。
