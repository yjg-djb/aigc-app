# 0138配套配置准备

服务选择与状态转换组合入口为 `maintenance-selection.py` 的 `select_and_transition`，配套固定 `maintenance-transition-worker.py`。Linux 组合验证见 [验证记录](../../docs/optimizations/2026-09-21/designer-selection-composition.md)，执行 `tests/ops/run_designer_selection_composition.ps1`。这一步保持服务停止，尚不构成生产宿主升级入口。

切换期间使用 `maintenance-transition-worker.py` 的固定双模板 `state_reader` 及 `maintenance-stop-guard.py` 的 `TransitionStopGuard`；原 `RuntimeStopGuard` 保留迁移前仅接受旧模板的约束。外层仍须验证模块/候选入口模块及安装环境，传入已有 Progress，不得用切换检查替代迁移前检查。

维护窗口及备份接线使用 `MaintenanceFlow.select_with_engine`：只核验原期限/停止派发/固定计划/已完成迁移及已有密封备份，返回 UnitSelection，不刷新期限、不重新导出。调用者仍提供验证过的 TransitionStopGuard、基线 unit 字节、真实数据库回读和交付检查；不构成可直接上线的 CLI。

`maintenance-service-control.py` 提供固定新版本的一次性启动与失败停止恢复，绑定同一完成迁移日志。调用者必须提供阶段区分的实际授权/期限/备份/目标配置/入口检查及 ready/stopped 观察；不能直接使用启动后仍要求 stopped 的选择器 guard。失败恢复不切换旧镜像、不打开入口、不删除派发记录以重试。当前仅完成隔离控制测试，完整宿主装配仍待验收。

服务控制器还要求 `released=DatabaseHandoff.verify_released`（`maintenance-database.py`）：启动派发前确认两份固定卷均无任何容器挂载，包括已停止容器。正式服务开始持卷后不再使用空卷检查判定就绪。该检查器只读，不授权停止/删除维护容器或删除卷；实际固定 ID 退场调度仍需宿主接线。

固定维护容器退场使用同文件的 `DatabaseRetirement.retire`。先绑定已完成迁移、权威 target 回读及两库配置，再持久化意图，按固定 ID 停止并移除正常退出容器（不删卷、不强制移除）。恢复重读实际容器及卷，保留原意图；缺少首次意图不能把已经消失的维护库当作成功。宿主仍须提供实际 guard/journal/readback，并在正式服务就绪后重新核验真实数据库状态。

退场后的启动装配使用 `MaintenanceFlow.services_with_engine`，传入同一 Progress 的 observer/retirement、实际备份引擎、目标生效配置 selected 检查、应用 ready 检查及后继数据库 readback。启动前只复核绑定记录和密封备份；就绪后才查后继数据库。不要让 readback 仍指向已退场维护库，也不要把只读退场 receipt 验证当成卷释放证明。实际宿主加载/模块校验及完整入口验收仍待完成。

已提供 `maintenance-runtime-binding.py` 的固定 RuntimeBinding：核对目标 84 文件、镜像与实际 systemctl 生效配置。`MaintenanceFlow.services_with_binding` 直接使用该 binding 的 selected/delivery 检查，仍需外层核验模块、ready 和后继库 readback。固定历史审核字段只是交付来源信息，不能作为新的启动或外部调用授权。

`maintenance-state-transition.py` 与 `maintenance-transition-worker.py` 固定本次旧/新运行时模板及源码包；真实非 root 状态文件、锁和进程退出恢复共 6 项测试通过。宿主控制尚未统一装配，见 [状态转换](../../docs/optimizations/2026-09-21/designer-state-transition.md)。

`maintenance-selection.py` 提供固定 0123→0138 的服务 drop-in 选择；同计划迁移完成、新鲜 target 回读及维护前提通过后才允许写入。6 项 Linux 文件/日志测试通过，生产宿主与运行时状态转换仍未装配，见 [服务配置选择](../../docs/optimizations/2026-09-21/designer-unit-selection.md)。

最新验收：[真实 Linux 备份与迁移组合](../../docs/optimizations/2026-09-21/designer-linux-composition.md) 已跑通同一 Progress 下的双库导出/加密/隔离恢复、实际容器迁移、提交前回滚、提交回复丢失恢复和重放。生产服务/主机凭据及升级后启动恢复仍待接入，线上尚未升级。

`maintenance-flow.py` 已将本次停写意图和不可刷新期限、一次停止派发、双库备份凭证、固定迁移计划与同一 Progress 日志组合成准备流程。7 项 Linux 组合测试通过；真实宿主备份/容器执行/启动恢复仍待统一装配，见 [维护准备流程](../../docs/optimizations/2026-09-21/designer-maintenance-flow.md)。

**当前推进以 [主线收敛审查](../../docs/optimizations/2026-09-21/designer-mainline-convergence.md) 为准。** 以下分项记录是历史证据，不等于整链或上线完成。本轮修正维护数据库只支持业务库、且备份前依赖最终计划摘要的衔接问题；两库共 16 项隔离 Docker 测试通过。下一验收目标是完整升级与失败恢复演练，不继续以增加单独工具作为主线完成标准。

`maintenance-worker.py` 新增容器级执行管理，已跑通真实 Node 协调器、PostgreSQL 迁移、提交回复丢失恢复和重放；超时或 Docker 连接退出均确认容器停止后再回读。现已接入 `maintenance-entry.ts` 与私有 stdin 凭据输入，错误密码及错误数据库身份均在迁移前拒绝，真实组合共 7 个场景通过，见 [容器迁移组合验证](../../docs/optimizations/2026-09-21/designer-container-migration.md)。这仍是合成数据库与受控宿主证据的组合，完整 Linux 停写/备份/持久日志/启动恢复入口尚未验收。

`maintenance-stop-guard.py` 已接入固定 0123 安装上下文的真实状态读取、入口检查和 RuntimeHealth.verify_all_stopped。服务器只读验证确认运行中的业务会被拒绝，6 项隔离状态测试通过，见 [真实停写检查接入](../../docs/optimizations/2026-09-21/designer-maintenance-stop-guard.md)。本模块不关闭入口或停止服务，仍须编排持久化停写意图、期限、新备份和后续迁移。

`maintenance-host-key.py` 已在目标服务器内存中使用固定 common 和真实 systemd-creds 完成随机数据加解密、篡改拒绝，未写测试文件或读取业务数据。备份执行器现要求显式注入该适配器，见 [主机密钥接入](../../docs/optimizations/2026-09-21/designer-maintenance-host-key.md)。单项宿主验证已完成，整套 Linux 备份与停写组合仍待验收。

`maintenance-backup-engine.py` 已将真实 pg_dump、AES-GCM、隔离恢复和指纹校验接到 BackupEvidence，5 项 Docker 双库备份测试通过，见 [实际备份执行器](../../docs/optimizations/2026-09-21/designer-maintenance-backup-engine.md)。服务器 systemd-creds 主机密钥、Linux 执行环境及真实停写来源尚待组合验收，没有生成线上新备份。

`maintenance-backup.py` 将备份尝试与本次停写边界、两个数据库身份、交付和镜像绑定，验证完成后才提供最终计划的 backupSha256。7 项受控备份结果、真实 Linux 文件持久化测试通过，见 [停写后备份证明](../../docs/optimizations/2026-09-21/designer-maintenance-backup.md)。实际加密备份/恢复执行器和真实停写回调仍待接入，未生成线上新备份。

`maintenance-database.py` 对预先固定的维护 PostgreSQL 做只读隔离检查，要求数据卷无其他容器占用，镜像/标签/环境/启动文件一致且无外部网络入口。6 项隔离 Docker 验证通过，见 [维护数据库隔离](../../docs/optimizations/2026-09-21/designer-maintenance-containment.md)。真实业务停写检查由外层提供，未接入线上或新备份流程。

`maintenance-readback.ts` 提供只读数据库身份与精确迁移账本回读，先等待迁移事务锁，再区分 source/target/unknown。5 项真实 PostgreSQL 验证通过，见 [数据库权威回读](../../docs/optimizations/2026-09-21/designer-maintenance-readback.md)。身份需预先固定，不能在恢复时自动接受；尚未接入线上宿主 reconcile 回调。

`maintenance-worker.py` 为已核验的直接迁移子进程提供降权启动、整体超时、退出回收及持锁核对接口。进程与协议正常结束、完成日志和权威回读均满足才返回完成，见 [迁移进程管理](../../docs/optimizations/2026-09-21/designer-maintenance-worker.md)。真实数据库回读和停写/备份证据尚未接入；不是线上升级入口。

`maintenance-channel.ts` 实现迁移协调器的 MigrationHost 管道客户端；`maintenance-channel.py` 将同一通道连接到已持锁的日志对象与显式证据检查函数。真实 Python/Node 管道、真实 Progress 和异常回复测试通过，见 [跨进程维护通道](../../docs/optimizations/2026-09-21/designer-maintenance-channel.md)。尚未提供线上进程监督入口或真实停写/备份证据检查函数，不能据此启动线上迁移。

`maintenance-common.py` 按固定摘要加载现有 deployment-common，拒绝被改动或权限不安全的文件。已用该真实 Progress 在隔离 Linux 中验证正常持久化及替换日志前后 SIGKILL 恢复，见 [真实 Progress 验收](../../docs/optimizations/2026-09-21/designer-real-progress.md)。加载器不授权宿主、不创建 Progress、不读取凭据；线上入口及跨语言桥接仍待完成。

`maintenance-migration.ts` 已将原子迁移接入维护证据与意图日志接口，覆盖提交前检查和提交状态不确定时的恢复，见 [维护门禁验收](../../docs/optimizations/2026-09-21/designer-maintenance-gates.md)。`maintenance-journal.py` 新增复用现有 Progress 锁与文件的落盘适配，已完成隔离 Linux 文件系统验证，见 [日志与维护锁验收](../../docs/optimizations/2026-09-21/designer-maintenance-journal.md)。真实宿主停写/备份证据、已核验 Progress 加载及 Python 与 TypeScript 桥接仍待完成；不得用测试适配器执行线上迁移。

维护迁移核心：`atomic-migration.ts` 只接受调用方已验证的Database，四步迁移同一事务提交，提供rehearse与幂等apply；它没有CLI，也不证明写入者已停。宿主维护锁/停写/备份适配尚待接入，详见 [原子迁移与恢复顺序](../../docs/optimizations/2026-09-21/designer-atomic-maintenance.md)。禁止直接把它作为线上升级命令使用。

独立 `staging-edge-0138` 服务端部署模式绑定root只读合同及源码/范围摘要，见 [部署模式验收](../../docs/optimizations/2026-09-21/designer-deployment-profile.md)。组装器现已接入新镜像收据与合同只读挂载，见 [新镜像与交付验收](../../docs/optimizations/2026-09-21/designer-image-delivery.md)。它只准备文件，不安装、不启用线上服务；仍须完成0138迁移维护流程。

默认本地模式要求设计师API/worker分别显式启用、回环监听并拒绝支付；隔离支付模式和独立部署模式各有额外严格条件。现网0123模板不能直接叠加overlay运行0138。`check-startup.mjs` 调用两个实际入口的配置检查；`prepare-runtime.mjs` 在创建输出目录前，用公开配置、合成凭据和相同合同字节执行检查，失败不生成交付。检查通过不代表目标私有资源和维护流程已经验收，不可跳过检查或移除支付配置宣称具备部署能力。

隔离支付共存验证增加显式 `CANDIDATE_DESIGNER_ORDER_PAYMENT_PROFILE=alipay-loopback-acceptance`：必须同时启用设计师 API/worker 和 Agent，提供绝对路径的支付宝公开配置，且保持回环监听。默认配置仍拒绝支付，Stripe仍拒绝，启动前后profile漂移仍拒绝。实际 bootstrap 继续校验公开密钥和独立签名 socket，不接受私钥回退。此入口用于先验证同进程兼容性，未加入部署overlay，也不授权公网发布；签名服务缺失时不得宣称整体ready。

runtime-overlay.json 是统一 API/Agent 候选配置的增量清单，不是完整启动模板，也不是迁移或发布命令。仅准备深圳 OSS 路线；真实 bucket、owner、路由及权限尚未核验。

fixedEnvironment 为可审的非秘密值。requiredPrivateEnvironment 只列变量名，实际值由服务器密封配置提供，不写入仓库或日志。数据库必须与统一 API 使用同一个已核验的0138数据库；消费者身份必须绑定真实消费者issuer/audience，不得复用店铺或平台身份。两个 STORAGE_IDENTITY 必须由实际存储参数通过现有 ossPrivateStorageIdentity 算法计算并相等，不手写虚构摘要。

在完整宿主配置副本中应用这些字段；保留原来已验证的 API/Agent、支付签名和身份配置。PAYMENT_QUERY_INLINE_WORKER=false 与 REFUND_COMMAND_INLINE_WORKER=false 关闭的是旧worker，不是独立支付宝候选调度器。server/bootstrap.mjs 通过 maintenance: commerceRepository 为 createAlipayServerRuntime 注入到期处理；后续组合演练必须检查其 workerReady 和真实数据库到期结果，不能仅凭配置清单证明调度器已启动。

密封输入准备好后，沿用现有入口：

1. `node scripts/check-designer-order-configuration.mjs --check-env`：离线字段/profile检查。
2. 在隔离迁移副本上运行 `node scripts/check-designer-order-resources.mjs --probe-resources`：数据库/JWKS/存储策略检查；不是登录或实际生产图读取验收。
3. 同一隔离环境启动统一API与Agent，验证普通订单、定制下单、未支付取消、库存只释放一次和商家权限；保留0123→0138前后完整账本及备份恢复证据。

正式升级前仍需固定完整运行配置与镜像、共享数据库进程清单、停写后新备份及维护恢复方案。原订单到期上线备份不能覆盖随后产生的新数据。不要给旧0123服务直接设置这份overlay，也不要绕过 local-acceptance-only 或真实AI流量关闭限制。

测试：`node --test tests/unit/designer-runtime-overlay.test.mjs`。测试使用不存在的合成端点及内存配置，不访问网络，不启动服务，不接触真实凭据。

`bind-resources.mjs` 提供显式内存绑定：可信启动器完成原密封帧校验和注入后，将同一数据库、已验证消费者身份及OSS资料映射到 DESIGNER_ORDERS_*。调用前必须已经选择0138完整profile并验证目标身份；函数不推断身份信任、不解密、不修改process.env或文件，不接管服务。已有目标字段与来源冲突时拒绝，不覆盖秘密。它尚未接入已安装启动器；当前0123启动器不能直接调用后用于0138启动，需另行准备精确版本绑定并重新冻结运行时清单。

`startup-0123.mjs` 是与当前线上清单摘要一致的公开启动器快照，保留原样。`prepare-launcher.mjs` 只接受该精确摘要，生成0138启动器和同目录资源绑定模块；原帧格式、角色/执行编号校验、审核范围和启动入口不变。新启动器先在副本中完成全部资源校验，再注入环境，拒绝时不留下部分修改。Git固定这些mjs使用LF，避免Windows换行改变固定摘要。

本地准备命令：`node ops/designer-orders/prepare-launcher.mjs .tmp/business-release/<新目录名>`。只允许仓库忽略输出目录下的新子目录，不覆盖已有交付。生成清单明确deploymentReady=false；两个脚本需作为独立只读文件挂载到同一启动目录，配套镜像必须包含 `/app/server/candidates/designer-order-offline-check.ts` 及依赖。当前已安装运行时清单和挂载均未改变，禁止只替换单个启动文件。

完整公开运行时准备：`node ops/designer-orders/prepare-runtime.mjs <固定0123运行时目录> .tmp/business-release/<新目录名> <新镜像image-receipt.json>`。先验证父清单及80个原文件、新镜像归档与源码清单摘要，再派生配置、两个启动文件、部署合同及只读挂载。输出84个清单内文件和清单/拒绝部署入口，共86个文件。API镜像、源码提交和合同同步绑定；OSS超时继承原值，其他服务及历史审核字段不变。合同必须由安装者创建为root:root、0444；本地预检使用相同合同字节的临时只读文件，不代表目标挂载已安装。输出deploy.py仍拒绝执行，0138升级需要专用迁移维护流程。

新服务端镜像上下文由 `node scripts/prepare-designer-api-image.mjs` 从干净已提交源码生成；固定旧基础镜像，禁网构建后再运行镜像内验证器。手机安装包构建仍需单独明确许可。归档与收据仅在本地准备，不自动上传或部署。

### 2026-09-22：启动后的固定数据库回读

`services_with_successor` 已把固定只读适配器接入启动流程：从目标运行状态绑定 app-db 的完整容器 ID、镜像和角色，通过容器内 Unix socket 查询预先固定的数据库身份，以及目标 127 条迁移记录的精确摘要；查询前后复核运行状态和容器启动时间/重启次数。不接收任意 SQL，不需要传入密码，不执行写入。

统一 Linux runner 60 项通过。真实 Linux 双库备份/迁移/启动演练通过，并在隔离 PostgreSQL 副本上实际执行新增查询：正确身份和完整账本通过，错误身份和被篡改账本拒绝，原演练库账本不变。副本的角色标签和运行状态来自明确测试夹具，不能视为线上运行时整体绑定验证。线上只读复核仍为 Progress revision 235，0138 候选目录未安装；完整宿主入口和受控升级尚未完成，主线仍在里程碑 1。

### 2026-09-22：已完成真实服务器的非激活交付

修正后的v5已在服务器独立目录安装，现有镜像已导入；真实主机对84个清单文件和16个启动/realm材料验证通过。候选入口关闭，旧0123服务真实健康，Progress仍为opened/revision235；没有停写、业务迁移或服务切换。原用户暂存中的v3不可用。最新组合检查68项通过。完整摘要、服务器修改边界、真实基线和下一执行入口工作见 [持续推进记录](../../docs/optimizations/2026-09-22/continuous-mainline.md)。仍在里程碑1，不能声称整体App已跑通。
