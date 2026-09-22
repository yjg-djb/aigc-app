# 持续推进：完成主线，到真机构建前等待明确指示

用户最新要求：把这一条主线完成，小步骤不再要求逐次回复“继续”；到真机验证前，等待其明确的安装包构建指示。不能把接续指令当作新的 APK/IPA/EAS 构建许可。沿用任务内自动接续 `ido-8`，每15分钟接续，已更新为“IDO主线持续推进至真机前”，到构建等待点或确实只剩用户输入时汇总并暂停。旧2026-09-21早8点安排已经结束，不重复执行。

## 当前真实位置

当前实际状态：**0138迁移、新版启动和业务入口开放均已完成；真实三端业务闭环尚未完成。** 主线进入线上账号开通：用户明确要求三端先用账号密码，发信服务延后，不再等待SMTP。账号创建逻辑和真实本地身份验证已通过，但线上新测试账号及用户持有的平台管理员尚未创建。下一项为适配当前0138的受控身份管理执行、账号及岗位/店铺绑定，然后让用户亲自设置平台密码、完成实际登录和订单验收。主UI未改，未获安装包构建许可。短信注册、邮件通知、邮箱验证、密码找回均保留在[延后接入清单](deferred-identity-services.md)，不得计为已验收。下文及文末的早期交付/等待记录保留为历史，以此状态和最新实查为准。

- 工作树：`C:/Users/pp/.codex/worktrees/ce29/app-ui-opt`；分支 `codex/mobile-ux-3-20260919`。
- 回退基线 `1e8f5f1fb`，标签 `checkpoint/designer-host-assembly-before-20260922`。
- `a285a9aaa`：固定后继库只读查询和127条账本摘要，真实Linux双库备份/迁移/App启动组合及实际SQL验证通过。
- `1e8f5f1fb`：`services_for_candidate` 串联现有真实 RuntimeHealth 与数据库回读；显式保留线上 `opened` 历史阶段，原锁/完整基线/停写检查不放宽。
- `dc4bb09d9`：修复候选 release reader 的旧目录分量，以及模板插入顺序 JSON 与运行时规范 JSON 摘要不一致的问题。v3/v4不得使用。
- `9a5bc9acf`：固定交付的原子暂存程序 `ops/designer-orders/stage-delivery.py`，拒绝异物/错误摘要/覆盖改动，候选入口保持关闭。
- 最新 `tests/ops/run_designer_selection_composition.ps1` **68项通过**，含实际发布读取器及Linux文件暂存。系统服务、HTTP传输与部分运行状态在这些测试中仍是明确夹具。
- `tests/ops/run_designer_linux_composition.ps1` 的真实双库备份、原子迁移、提交回复丢失恢复、App启动和固定后继库SQL验证通过。后续规范JSON修复只改变运行时交付，未改变数据库业务/镜像；不要无故重复全量测试。

## 服务器最新观察及已发生的修改

主机 `ecs-user@47.115.73.81` / `ido-staging-app-01`，执行ID `34bcd68236c945dcaa6c181b1d505867`。

线上仍是 `/srv/ido-mobile-candidate-v1/order-expiry-20260921-v1` 的0123服务：真实 RuntimeHealth 六容器、API/Agent、三个身份域及后台页面校验通过，旧入口开放；Progress **opened / revision 235**。完整canonical基线摘要为 `171687e20a3b3eaeb525580ccf75b33db4f0772db09d03208b0fdf2942e63b2a`。读取时 runtime revision 1883；使用前须重新核验，不把观察自动当作新基线。

已通过固定只读SQL观察两库身份（无业务行或秘密输出）：

- app-db：`60b57efc3fd8e3a448fed135e2084a81a03b3a0b428ea3423e7430de30fc3704`
- identity-db：`1bc44dd6d79ffe0738a1bbdb0be1bddfedfc68edd8eb3008f2ab19fc1a1b1b08`

本轮实际服务器修改仅为：

1. 新建独立用户暂存目录 `/home/ecs-user/designer-prestage-20260922-1e8f5f1fb` 并上传现有服务端镜像、旧v3归档及修正后的v5归档。旧v3只保留为未使用暂存，绝不能安装。
2. 两个使用中的归档经固定长度/摘要校验并改为只读。v5经已提交的stage程序校验、逐文件写入root只读目录后原子发布到 `/srv/ido-mobile-candidate-v1/designer-orders-0138-20260921-v1`；其admission目录为空且关闭。
3. 导入已有服务端镜像，不是新构建。没有改systemd配置、停止服务、写业务数据库、迁移、调用付费审核或构建手机安装包。

已在真实服务器逐一验证84个清单文件，并调用新候选实际 `linux-release.verify_release_inputs`：16个启动文件/realm材料通过。之后再次确认旧服务健康、旧配置仍生效、Progress235未变。

北京时间2026-09-22凌晨只读检查：业务空闲；原审核证明completed/allow，completedAt `1789956884.098185`，databaseNow `1790010069.569737`，年龄约53185秒。该证明当时有效，但不是无限期许可；下一轮停写前重新核验真实有效期与预留时间，不能刷新日期或复用已消耗的付费审核许可。

## 当前固定交付

- 本地：`.tmp/business-release/designer-runtime-20260922-v5`
- manifest：`0a6df9ccbefab4484a625eec3f3aa4986cc5235e6a5fd73cb2352d4c47603ab4`
- template：`05be9a3f7aee42183a4a681edbff2c349f0592cad97e5682f9126ee01eaad263`
- 公开归档：`.tmp/business-release/designer-runtime-20260922-v5.tar.gz`，3407222字节，SHA256 `c6efc24f9a9e0649b8e765fb58d154cb29da0d2b0c899b418d1dccca93da0cc3`
- 镜像：`sha256:9c96fb8fcf4925d03ea97d0005badb35c4231e0c514bb151b7e38c913e3b9d55`
- 镜像源码：`43664e10fa8759d9dc8fa114273475315a868858`
- 镜像归档：`.tmp/business-release/designer-image-43664e10fa87/api-image.tar.gz`，84392211字节，SHA256 `3c52c4ebc92fb3057b74ca2a8a249de234022457b66f9e594c094e41dbd66a9d`
- 暂存程序LF源码SHA256：`dca3d2885f3c501f5ca757cd3e367326525c0229d08abba827fffc44f64c43b9`

Git只能回退源码。已安装的非激活目录/镜像是独立服务器状态；不得声称revert会删除它们或恢复数据库。保留未激活候选不影响现有服务。

## 下一项必须收口的工作

优先完成**同一实际宿主执行入口**，不要再以增加一个独立适配器当作完成里程碑：

1. 通过固定摘要核验本次维护源码及既有0123上下文，复用同一真实Progress锁。`MaintenanceFlow` 实际线上构造必须显式传 `baseline_phase='opened'` 及上述核验过的基线。进度历史阶段不是实际入口状态；入口和写入者仍单独检查。
2. `MaintenanceFlow.prepare_with_takeover` 已接入真实两库创建/持久化绑定、原启动器私有stdin和 `BackupEngine`；宿主还须提供经过固定摘要验证的双模板observer、旧template/launcher/Attachment、systemd凭据provider及HostKey。不得把测试中的受控服务状态/密钥封装带到线上，也不能直接执行历史固定维护计划。
3. 同一入口完成关闭入口/停写、停写后新双库备份恢复核验、容器迁移/真实回读、`select_and_transition`、`DatabaseRetirement`、`services_for_candidate`。注意部分配置切换和退场后不能再连接已关闭维护库作为启动前置条件；服务失败清理不能擅自换回旧镜像接0138数据库。
4. 用实际Linux组合验收提交前失败、提交回复丢失、启动失败和恢复，再进入既定受控升级窗口；只在全部前置已完成且当前授权范围匹配时停写。不得先停服再现场补实现。
5. 里程碑2核实真正在线版本并验收定制订单、库存和30分钟未支付取消；随后里程碑3记录实际店铺/已付款定制单与真机待验收边界。用户曾说明没有登录，不得制造商户登录或支付通过。

在真机构建等待点暂停自动接续并汇总；没有本次明确许可绝不构建/重试安装包或上传构建源。不派生任务或代理，不重复创建自动化，不反复运行未变化测试。已授权工作连续推进，不要求用户逐小步回复。

## 2026-09-22 接管至后继数据卷的实际组合结果

本轮基线 `f7c481382fdfdc0a2efca2d8e81343f559d4fa00`，标签 `checkpoint/designer-database-takeover-before-20260922`。未操作服务器、未改变交付归档/镜像、未构建安装包。

- 在原 `maintenance-database.py` 中实现 `DatabaseTakeover`，由同一个 `MaintenanceFlow.prepare_with_takeover` 调用：停写 → 原卷两库接管 → 双库新备份/恢复核验 → 冻结迁移计划。创建规格先持久化，完整容器ID另行持久化；私有启动前先验证两库并记录一次启动派发，凭据仅在此时取得，使用后清零。外部回复不确定时不另起容器、不重启已启动库、不重发凭据。
- 原 `DatabaseContainment` 默认仍拒绝created/exited；接管显式允许created，退场显式允许正常exited，两个选项不能同时开启。真实Docker会重排Env，因此比较无重复键的完整键值映射，额外/错误/重复项仍拒绝。
- `prepare_with_takeover` 必须使用同一Progress的observer；线上应传 `TransitionStopGuard`。资源只读观察保留原期限/范围和真实停写检查，不在配置切换后错误要求旧配置仍生效；备份/迁移自己的旧配置检查未改变。
- 扩展现有 `run_designer_linux_composition.ps1` 的同一实际链路：原PG停止/释放两个持久卷 → 原启动器私有stdin接管 → 实际加密双备份/隔离恢复 → 提交前失败/提交回复丢失/迁移重入 → `DatabaseRetirement` 实际停库移除容器 → 两个后继PG挂载原卷 → 两库原身份和127条账本不变 → 实际App/Agent启动及失败清理 → 固定后继SQL验证。最终通过，53.711秒。
- 接管链路注入两个真实Docker边界故障：create完成但回复丢失；启动完成且SQL就绪但回复丢失。最终仍为原容器ID/StartedAt，两个库各一次凭据帧，原停写意图逐字不变；再次进入不取凭据、不附加启动流。维护库退场可重入，后继占卷后旧退场记录仍可读，但再次“空卷”检查拒绝。
- 容器归属/环境/生命周期回归20项通过；受影响的选择/启动组合68项通过。系统服务、双模板运行状态、HTTP传输和主机密钥封装仍有明确夹具，不能把上述结果算作实际宿主整链或已上线。

**继续方向：** 不再重新实现数据库接管。完成同一个固定源码宿主加载入口，把本次接管接到实际迁移worker创建/权威回读、双模板选择与转换、退场、`services_for_candidate`，并覆盖真实systemd阶段和失败恢复。只有此完整入口及当前审核有效期等前置通过后才允许停线上服务。当前仍在里程碑1，尚未到受控0138上线或真机构建等待点，自动接续保持有效。

## 2026-09-22 固定宿主入口：本地完成，上传等待明确授权

源码提交 `f27abc079231d3630112af3f3dda80e86ac9e903`；回退点 `checkpoint/designer-host-entry-before-20260922` 指向 `282a6ca2e31fb210ffdaec4900cc75e028bad6b8`。

新增 `maintenance-installation.py` 固定31个源码文件清单及Linux/root/hostname/文件所有权/单链接/0444/全部摘要验证，任何模块加载前验证完整清单；原子安装只向独立工具目录写公开源码，不操作服务或业务数据。新增 `maintenance-host-entry.py` 的 `check(verifier, manifestSha)`，加载既有固定0123上下文、持有同一Progress锁，核对opened235完整基线、旧服务健康/当前配置/业务空闲/真实原审核有效期、新交付关闭入口和双模板读取器。**尚未提供apply模式，不可当成完整维护执行器。**

`prepare-maintenance-tools.py` 仅允许从干净已提交源码生成公开运维归档，不是镜像或手机安装包构建。状态转换源现在位于工具包 `designer-orders/maintenance-state-transition.py`，通道位于 `mobile-candidate/session-review-transition-channel.py`，摘要算法未改变。7项真实Linux安装/篡改/中断恢复检查、68项相关切换启动组合通过；另4项使用真实Progress锁、明确外部观察夹具的预检顺序/过期证明/失败释放锁测试通过。

已生成、未上传的固定归档：

- 路径 `.tmp/business-release/designer-maintenance-tools-20260922-v1.tar.gz`
- 源码 `f27abc079231d3630112af3f3dda80e86ac9e903`，32个归档条目（31个源码+清单）
- 归档52310字节，SHA256 `d9c0c82069d6ac792ad9a94cc0c44d8f32a72a0bda3af004416bbb0c5342499e`
- 清单4332字节，SHA256 `0625005441b013b02f4537a86f2cb96fe773c2a1c9cee3502684d5f392f455d1`
- 安装校验器8176字节，SHA256 `ff8a4718e0b1a8368c9ebe3167b3fc6da3ea744868f03ea2a06a3749f4065787`
- 宿主入口4743字节，SHA256 `c27a77a0c01a81a20e5f49c7973ef6a14e3b1c5e7edcdb988e68cb6a386ad936`

**本轮SCP未执行。** 自动审批拒绝原因原文：“该 SCP 会把内部运维源码归档外传至未由可信用户内容明确授权的远程服务器；‘继续主线/允许上传’未具体授权此敏感载荷及目的地。”已经向用户提出一次具体问题：是否允许上述精确归档上传至 `ecs-user@47.115.73.81:/home/ecs-user/designer-prestage-20260922-1e8f5f1fb/`，安装到独立 `/srv/ido-mobile-candidate-v1/designer-maintenance-tools-20260921-v1` 并只读预检；不停止服务、不迁移库、不构建安装包。**未收到答复前不得重试SCP或改用SSH/浏览器等绕过上传。** 新目录尚未安装，本轮没有服务器修改。

后续先读取问题答复。具体上传权限未给出时继续本地维护执行入口组装，不重复同一外部失败，不把它误报成所有工作都被阻塞，不暂停还有本地工作可做的接续。若获授权，只使用上述已固定归档/摘要；安装前核验本机与服务器字节，独立校验安装器/入口源码再调用；执行真实只读预检并保存实际结果后继续。不能把一次只读预检视为之后停写的永久证明，不能沿用过期审核证明。

### 上传待批期间继续完成的实际维护库回读

在现有 `DatabaseTakeover` 中加入固定 `readback(expected_identity)`：同一锁/原期限/关闭入口/停写条件下，对已持久绑定的app-db执行固定只读事务、迁移咨询锁及有界账本查询；前后核对容器ID、镜像、StartedAt和RestartCount，不取得密码、不创建临时Node容器、不允许任意SQL。与后继库共用精确身份/账本分类：0123为123条及固定摘要，0138为127条及固定摘要，否则unknown；后继运行库仍只接受target，不放宽就绪条件。

同一Linux真实双库演练已使用该实际回读替换迁移恢复和选择/退场前的测试自建Node回调：真实source、错误身份拒绝、提交前失败、丢失提交回复后的target、退场和原卷后继启动均通过（54.230秒），相关68项组合回归通过。该回读要求尚未超出原维护窗口，**不是过期后的清理授权**；超期孤儿worker清理/回读仍须在统一执行器明确连接已有专用恢复边界。

这部分后续源码未重新打包，待批的v1归档及f27abc079摘要保持原样，不把新修改混入已经向用户列明的上传范围。下一本地实现应直接连接固定worker创建/持久绑定/派发与 `select_and_transition` → `DatabaseRetirement` → `services_for_candidate` 的阶段恢复，避免重做已完成的接管和回读。当前没有execute/apply入口，不得对服务器停写。

### 2026-09-22：迁移完成后的统一接续和故障恢复

本阶段基线 `13ff456fa`，回退标签 `checkpoint/designer-phase-finish-before-20260922`。`MaintenanceFlow.finish_candidate` 现在统一连接实际选择器、状态转换、维护库退场和后继服务控制：先验证原停写意图、完整迁移记录、双库绑定、备份及固定交付；退场记录出现后不再重做选择或查询可能已经退出的维护数据库。已有服务启动记录只允许核验或失败清理，不二次启动。

原期限届满后，已持久记录的数据库退场可以完成剩余停库和移除，但仍拒绝新服务启动。先前启动回复不确定且后继健康检查失败时，按既有启动归属清理，不能直接换旧镜像接新库。`DatabaseTakeover.reopen()` 只从原创建、绑定和启动记录重建观察对象，不创建容器、不索取凭据、不重启数据库，也不授予新维护时间。

验证：新增7项统一接续边界场景通过，纳入原Linux选择/启动组合后共75项通过（7.455秒）。真实双库备份、原子迁移、提交回复丢失恢复及原卷后继启动组合通过（53.155秒），新增实际退场后重开原绑定，并验证不会触发凭据、创建或启动入口。统一接续测试中的systemd、容器观察与部分归档验证仍使用明确夹具；不能算作真实服务器整链验收。

本阶段未修改服务器、归档或镜像，未构建安装包；待批v1归档保持原字节与摘要，上传问题仍待用户明确答复。当前主线仍在里程碑1。下一项直接补齐固定迁移worker的创建、持久绑定、一次派发及超时/崩溃恢复，再将 `prepare_with_takeover`、迁移和 `finish_candidate` 接到同一个经验证的宿主执行入口。不要重做已完成的退场/启动子链，也不能先停线上服务再补实现。

### 2026-09-22：实际迁移进程创建、一次派发与完成记录中断恢复

基线 `5f953d995`，标签 `checkpoint/designer-worker-before-20260922`。原 `maintenance-worker.py` 新增 `OwnedWorker`，由同一 `MaintenanceFlow.migrate_with_worker` 调用：沿用原停止、双备份、冻结计划和Progress锁边界，固定候选镜像/Node入口/维护库网络/只读源码挂载；创建规格、完整容器绑定、一次启动派发先后持久化。创建回复丢失只恢复原未启动容器，已有启动记录不允许重新启动或重新取得凭据。

明确恢复模式复用原 `recover_verified_container`，确认进程已停止后保存真实数据库分类。只有原维护期限仍有效、精确身份和127条目标账本回读通过，且原journal已是migration-intent，才补写migration-complete；source/unknown不允许补写或自动重试。已完成重入只核验原退出容器和当前目标数据库，不再派发。此方法仍不是过期后的清理授权；宿主须单独接好原有cleanup边界，不能为了清理放宽迁移期限。

已把真实双库演练的正常接续与重入替换为本次生产路径，并实际注入Docker创建成功但回复丢失、迁移进程提交后完成记录被中断。结果：原容器ID不变、凭据provider只打开/关闭一次、拒绝普通重试、显式恢复后记录完整、后续重入StartedAt不变；后续双库退场和原卷后继启动继续通过。整链64.806秒通过，相关75项选择/启动回归7.391秒通过。服务观察、部署授权与测试密钥仍为明确夹具，未等同真实宿主整链。

本次未操作服务器、未重新打包待批归档、未构建镜像或手机安装包。下一项从 `maintenance-host-entry.py` 的固定上下文加载继续：接好同一Progress下的原期限/权限、真实源码验证、HostKey、原DB启动器与凭据、迁移进程和 `finish_candidate`，并按已有阶段决定接管或只重开记录；额外接好超期孤儿进程清理及权威回读，覆盖同一宿主apply/recover入口。当前仍无可执行完整宿主apply，不得停线上服务。上传问题仍待明确答复，自动接续继续本地工作。

### 2026-09-22：超期迁移进程只清理、不续期的真实回读

基线 `2c8163589`，标签 `checkpoint/designer-expired-cleanup-before-20260922`。同一Flow新增 `cleanup_worker`：独立要求原scope的cleanup授权、同一Progress、原停写意图/派发、冻结计划、旧服务仍选中且停写、入口关闭及原双库归属。`OwnedWorker.stop_only` 只读取原创建/绑定/启动记录，不调用ensure、不创建容器、不取得凭据、不写migration-complete；原有容器停止监督器确认进程停止后保存固定数据库分类。原迁移/启动窗口约束不变。

`DatabaseTakeover.readback_for_cleanup` 与正常回读共用固定只读SQL、前后容器身份/重启检查和精确账本分类，但必须显式传入上述cleanup边界，重核原不可变数据库记录和实际归属。它没有维护库创建/启动或业务写权限。普通 `readback` 仍拒绝原期限届满。

在独立的真实双库演练中，数据库已提交、完成记录尚缺时将测试时钟单向推进至原期限之后：普通恢复和普通回读均拒绝；cleanup成功读取target，重复cleanup结果一致，Progress文件/原意图逐字不变、journal仍为migration-intent、无新凭据、无服务启动。撤销cleanup授权即拒绝。该场景原worker已经退出，实际运行中孤儿的kill由既有停止监督器处理；本轮不宣称额外验证了运行中kill。另一路原正常双库备份/迁移/退场/后继启动也通过，两路共98.390秒；75项边界回归6.352秒通过。

下一项仍是把现有已验证组件接到固定宿主 `maintenance-host-entry.py` 的单一apply/resume/cleanup调度，包含原审核证明的不可变保存与逐阶段剩余时间核验，以及实际HostKey/旧启动器/凭据/源码校验加载。不要重做worker或cleanup子链。服务器未修改、待批v1归档未变、安装包未构建；主线仍在里程碑1，自动接续保持有效。

### 2026-09-22：统一宿主调度代码及不可刷新审核证明

基线 `2b970e79a`，标签 `checkpoint/designer-host-dispatch-before-20260922`。固定 `maintenance-host-entry.py` 新增 `execute(verifier, expected_sha, mode=apply/resume/cleanup, authorize=...)`，无CLI、无默认授权。它复用已验证0123上下文和同一Progress锁，固定opened235基线及两库身份，验证候选关闭入口、旧启动器/启动模块摘要、HostKey和工具源码，然后按原阶段调度接管、迁移、选择转换、退场及服务启动/失败清理。已完成迁移或cleanup只重开原资源记录，不重新ensure维护库。

首次执行把原真实审核查询结果保存为不可变 `designer-review-clock.json`；接续只读取同一证明，继续使用原24小时期限、维护期限和每阶段预留时间。第一次停服派发尚未发生时，resume也必须重新检查现有服务健康和业务空闲，不能把原预检当作当前空闲证明。清理模式不捕获新证明、不派发迁移；worker只清理，若已有数据库退场记录则完成原退场或停止已派发的后继服务。`finish_candidate(cleanup_only=True)` 即使窗口仍有效也不会启动服务。

85项本地Linux边界组合通过（6.547秒），包括固定入口拒绝未授权/过期证明、证明不可重采与过期拒绝、resume停服前重新检查空闲，以及退场清理不启动和已有启动超期停止。**这些入口测试尚未成功执行完整execute链；它们使用真实Progress和明确外部观察夹具。** 既有真实双库/worker/过期清理整链结果仍为上轮98.390秒，不重复跑没有变化的数据库步骤来替代入口验收。

下一项必须针对这个实际execute入口完成成功apply、跨阶段resume、部分退场与cleanup的整体组合演练，核实真实固定模块/路径/授权回调/原证明连接，修复发现的问题后才准备新版可审交付。不得把本次新增入口或85项测试当作里程碑1完成，**在整体入口验收前禁止对线上停写**。本次未修改服务器、未刷新审核证明或调用审核服务、未打包/上传新归档、未构建安装包。此前v1归档上传的具体问题仍未答复，不能将这次新入口混入待批归档。自动接续保持有效。

### 2026-09-22：实际execute入口的调度组合结果

基线 `f042b3114`。新增 `test_designer_host_dispatch.py`，实际调用同一 `execute`，复用真实Linux Progress、原证明保存、MaintenanceFlow停写/原意图、BackupEvidence和迁移journal。执行首次apply、migration-intent中断后的resume、完成后的resume跳过迁移、退场前/后的cleanup和超期cleanup后拒绝resume；证明仅查询一次，原意图不变，停服仅一次，完成记录从opened235递增至237，每次调用结束释放锁，资源关闭顺序正确。原入口与边界回归共89项通过（6.800秒）。首次失败来自新测试夹具漏配backup模块，补齐夹具后通过，未因此修改生产约束。

**本次只验收宿主调度层。** 新组合的数据库接管执行、迁移执行及finish执行均为明确的测试替身，返回值使用fixture字段，不能当成真实迁移或服务就绪。真实双库迁移/清理演练仍是独立的已有链路，未与此次execute合为一次运行。没有实际服务器预检或写入，不声称完整宿主整链完成。

下一项直接将 `tests/ops/test_designer_linux_composition.py` 的真实双库、旧私有启动器、备份和OwnedWorker接入同一execute调用，先保留明确的systemd/审核查询/候选发布观察夹具，验证实际接管到迁移及接续；随后合入选择转换/退场/后继服务并明确尚需真实宿主的部分。不再新增同类调度替身用例或重复已通过的无变化检查充当主线推进。本轮无生产源码改动、服务器操作、归档重打包、上传或安装包构建；上传具体授权仍待用户答复，自动接续继续。

### 2026-09-22：同一次宿主execute已贯通真实双库至迁移恢复

基线 `fc1318dca`。新增真实Linux场景 `LinuxCompositionTests.test_actual_host_entry_runs_real_takeover_backup_migration_and_resume`：实际调用原execute，真实停止/释放两个旧测试PG卷，原私有启动器接管两库，真实加密双备份及隔离恢复，原OwnedWorker执行实际Node迁移和权威回读，入口结束关闭资源连接及Progress。首次正常apply和完成后resume通过（42.905秒）；随后改为在同一路径注入数据库提交后的完成记录中断，apply失败、首次resume真实恢复为opened237、再次resume不重启worker，最终61.393秒通过。

该场景确认：旧服务停写派发仅一次；原审核查询一次；原证明与停写意图字节不变；凭据provider恰好两次（双库接管一次、迁移worker一次），均已关闭，resume未额外获取；worker完整ID/StartedAt不变；两个库来自原持久卷且最终精确目标账本回读通过。它不是上一轮的迁移执行替身。

边界仍需明确：systemd观察、提供方审核查询、发布观察与主机密钥封装为本地显式夹具；finish方法只检查真实迁移结果并返回 `test-host-migration-verified-finish-not-executed`，**还没有在这一execute场景执行选择转换/维护库退场/后继服务**。旧启动器的Docker宿主路径与Python测试容器路径需映射；首次失败由测试侧兄弟模块路径不存在导致，修正映射后通过。生产旧运行时路径仅提升为固定OLD_RUNTIME常量，值不变，无配置放宽。runner新增限定格式的单用例参数，以便不重复无变化的其他演练。

下一项直接扩展这个实际入口场景的finish段，复用现有选择/退场/后继库代码和真实原卷，清楚保留systemd/状态转换尚需实际宿主验收的范围；不要再做一套迁移入口。当前主线仍在里程碑1，尚不能受控上线0138。本轮未访问服务器、未上传/重打包待批归档、未构建任何镜像或手机安装包，原具体上传授权仍待答复。

### 2026-09-22：同一execute的迁移到后继库、失败清理已贯通

基线 `25b61ccae`，标签 `checkpoint/designer-host-finish-composition-20260922`。原实际宿主入口演练已移除finish替身，调用生产 `MaintenanceFlow.finish_candidate`：原双库接管/备份恢复/Node迁移 → 提交后完成记录中断 → resume权威恢复 → 真实Linux unit文件选择 → 状态转换观察夹具 → 实际DatabaseRetirement停库并移除两维护容器 → 实际后继PG接管原两个卷 → 固定SQL/精确身份账本回读 → 再次resume → 注入健康失败并实际停止移除后继PG → cleanup重入。最终128.378秒通过。

本次验证原服务停写一次、后继服务派发仅start/stop各一次，完成后重入未查询已移除维护库、未重启worker、未额外获取凭据，证明和停写意图不变，journal仍为opened237。首次失败因测试夹具误把恢复unit也报为active，生产检查拒绝并真实清理成功；修正夹具的主/恢复unit区分后通过，没有放宽检查。

**本地宿主维护算法整链已连接，但真实服务器验收仍未完成。** systemd通信、运行状态转换、审核查询、完整六服务健康与HostKey封装为明确夹具；后继库回读使用生产固定SQL及分类器配合测试库名，正式SuccessorDatabase固定库名绑定另有先前演练。此链没有真实店铺登录、支付或手机真机结果，也不等于线上0138就绪。原App/Agent启动探针属于先前独立双库演练，本次不能把它描述为同一execute中六服务均真实启动。

后续从当前已提交源码准备新版公开运维归档和精确摘要，不混入旧v1待批范围；在得到该新版具体上传授权后才独立安装和执行真实只读预检。必须重新核对线上opened235基线、旧服务健康、业务空闲及原审核有效期，未通过不得停写。代码阶段不再用重复演练代替缺失的服务器证据。当前仍在里程碑1真实宿主验收前；服务器未修改，未构建安装包。

### 2026-09-22：v2已获具体授权，上传被网络连接阻断

运维源码固定于 `779c0d636c50d6f01a9f957d8cb6f14ac3286db4`。新版 `designer-maintenance-tools-20260922-v2.tar.gz` 为58,611字节，SHA256 `06d45d7cb4ad5634b11fc2e7d7ea7d7221e31c8741302b8c0091f73109d0a787`；manifest SHA256 `e9af57d0636a0678fc48891642047a11d1c9d2deb4c87190dc5656a31a4b0f8f`。安装校验器SHA256 `ff8a4718e0b1a8368c9ebe3167b3fc6da3ea744868f03ea2a06a3749f4065787`，宿主入口SHA256 `651c0e53c202243b9aa19fb61f343718d023f01764a52256d0113c6778d9dbc5`。本地32项归档内容已逐项核对；v1被本版本替代。

用户已明确允许这一精确v2归档上传至 `ecs-user@47.115.73.81:/home/ecs-user/designer-prestage-20260922-1e8f5f1fb/`，独立安装至 `/srv/ido-mobile-candidate-v1/designer-maintenance-tools-20260921-v1`，并执行只读预检。该授权不包括停服、数据库迁移、付费审核或安装包构建；同一授权范围内无需再次询问上传许可。

实际SCP一次尝试在连接47.115.73.81:22时超时，未进入认证或文件传输；本次没有远端安装或预检结果。这次不是自动审批拒绝。随后HTTPS出口查询返回 `20.89.48.152`，但这只证明HTTPS查询出口，不足以断言SSH一定使用相同出口，也不足以断言安全组是唯一故障原因。未重复重试相同失败，未改动安全组或SSH配置。需要核对该出口的22端口准入及服务器当前可达性，再执行已授权的原字节上传/独立安装/check；禁止直接execute。

当前仍是里程碑1“真实宿主只读预检之前”，不能沿用旧0123健康或审核时间作为当前证据。受控迁移、线上下单/库存/30分钟未支付取消及真机验收均未因此完成。自动化ido-8核实为PAUSED，保持暂停等待网络条件变化；源码与许可继续有效，实际审核证明仍须重新只读核验。

用户随后提供截图确认已加入20.89.48.152/32的TCP22规则并要求继续。核对本地归档SHA256未变、工作树干净后，重试一次原SCP仍在连接阶段超时，未传输。进一步用curl显式绕过HTTP代理查询公网出口，TLS连接被重置，未取得可用于SSH的出口证据。不能继续认定HTTPS出口就是SSH出口，也不能把该超时归因为authorized_keys认证限制；需要通过服务器有界SYN报文观察与配对连接尝试区分请求是否到达。没有安装、预检、停服或迁移；不再无变化重试或让用户猜测添加新IP。

### 2026-09-22：v2真实安装完成，预检因审核剩余时间不足拒绝

后续国内直连出口查询得到113.110.147.17，用户添加该/32安全组规则后连接进入公钥认证；真实sshd日志确认密钥正确、来源限制拒绝。用户备份并追加该地址到authorized_keys后，原精确v2归档SCP成功。远端按58,611字节、归档SHA及独立安装器SHA验证，通过固定安装器原子安装31份源码到已授权独立目录，返回maintenance-tools-installed。未替换旧服务目录。

随后核验安装清单及宿主入口摘要，仅调用check。真实opened235基线、旧服务配置/健康、数据库schema/业务空闲检查已通过；在window.capture的prepare时间预留检查处报SESSION_REVIEW_TIME_WINDOW_REFUSED，完整预检未通过，后续候选交付/关闭入口检查未执行。没有调用execute，没有停服、迁移、新容器或付费审核，没有安装包构建。

单独只读查询原审核记录确认completed/probe/allow，completedAt=1789956884.098185，databaseNow=1790042005.641288，年龄85121.543秒，距24小时截止仅1278.457秒（约21分18秒）。当次不是已经超过24小时，而是无法满足prepare要求的1800秒维护预留及额外300秒安全余量；不得缩短预留、改日期或刷新旧证明让检查通过。该证据会继续自然过期，后续不可作为当前有效证明。

当前里程碑1已完成固定新版工具的真实非激活交付，卡在受控维护所需的新有效审核证据。需先准备可审的新审核执行和证据绑定方案；此前一次付费审核授权已消耗，本轮明确授权也不包括付费调用、停服或迁移。保留自动化暂停，不能称0138上线或整体App跑通。Git只恢复源码；本次远端新增独立工具目录/用户归档、用户添加安全组和密钥白名单须另行管理，不能通过源码回退自动撤销。

用户继续后完成新审核依赖审查及真实预算只读查询：18上限、13占用、2未决，旧证明newFresh=false。自拟只读SQL先被原白名单拒绝，未修改边界；改用已安装renewal.snapshot原固定查询成功。发现现有候选启动器和宿主window/PLAN都固定旧证明，旧renew执行器还固定revision214，不能直接重跑。详细材料、历史摘要范围及执行先后见[新审核证明方案](designer-review-renewal-plan.md)。下一项先完成新审核执行器和候选/宿主共同证据绑定的源码与完整本地验证，固定交付之后才申请付费调用；当前不能称仅差用户审核授权，尚有实质源码准备工作。没有新增付费请求、停服、迁移或构建。

### 新审核绑定源码与当前基线续验执行器

用户明确继续业务闭环并保留主页面布局。阶段基线ba8e407c6，检查点checkpoint/designer-review-binding-before-20260922。新增review-binding.mjs，固定本次probeId=69717a06-9661-4654-84f0-3d023aa994cd、原scope、18上限/13已有/2未决和同一图片；deriveReviewedLauncher显式派生新0138启动器，不改变原deriveLauncher或已批准v5字节。由精确摘要验真的旧审核请求源码派生renew-review.mjs，使用同一新probeId且额外核对固定scope/acceptanceId，仍至多一次POST、不自动重试。新请求源码SHA256=bda8690f8f5d2b22e5e17c5eb203ff6b7e767bfee295ae308a0e333007c34b5b。

新增renew-review.py绑定opened235完整摘要、当前order-expiry目录/模板/镜像、独立/var/lib/ido-designer-review-20260922-v1意图与回执。沿用已验证续验算法，预算只允许13至14、旧13条记录和2条未决保留；check/renew/reconcile分离，意图在凭据之前落盘，响应不明只回读，显式授权在宿主创建前和凭据读取前检查。它没有CLI或默认宿主工厂，尚不能直接对服务器执行。

本轮18项Python故障场景和12项Node绑定/启动器/配置测试通过；实际执行新启动器绑定函数验证probe变化，旧派生结果保持一致，所保存的请求源码逐字等于生成结果且通过语法检查。故障场景的宿主、数据库和供应商为明确测试替身，没有真实审核调用。尚未完成新宿主工厂/固定查询装配、维护窗口与候选新manifest共同绑定、独立交付生成及完整Linux链；不能把这30项检查当作上线就绪。下一项直接接这些实际衔接，不再重做已完成的编号与请求派生。未改UI、线上文件或数据库，未构建安装包。

同轮接续新增renew-review-host.py：复用验真旧上下文、同一Progress锁、实际RuntimeStopGuard及固定数据库适配器，在读取新审核预算前核对opened235完整基线、旧服务健康、开放入口、schema和空闲。只将验真renewal.snapshot生成的两条固定SQL及固定账本包装查询加入本实例白名单，不接受任意SQL；不关闭入口或操作服务。3项装配边界检查通过（外部观察/数据库为替身），最初测试Mock未声明assert_lease导致失败，修正测试声明后通过，生产约束未放宽。此源码尚未加入独立验真安装清单、未做真实宿主check，也未完成候选新manifest/维护窗口的共同绑定；继续这些实质工作，无需用户逐步确认。此前33项结果不能称整链升级验收完成。

### 新证明候选v6已通过实际Linux发布材料校验

新增prepare-reviewed-runtime.mjs，从精确v5清单逐文件校验派生独立候选目录/srv/ido-mobile-candidate-v1/designer-orders-0138-review-20260922-v1，只迁移目录引用和API审核编号，重算启动器、模板及清单。原服务镜像、schema、环境配置、其他服务和UI材料保持；确定性比较及篡改拒绝两项通过。新候选本地.tmp/business-release/designer-runtime-20260922-v6为85文件，未打归档、未上传或安装。

v6 manifest SHA256=44364a0d941142a455d5ad9170d1a88b6d976d11365e667fea5f58b411fa71bd；template=2f10cc8d26e25def6d89d9a39abdb1460e82e64f8c260e54a400a0571ec38886；runtime=964a0b4ae6b5a621f39549998d2c0c5148f45c60525fd2e58bbe5d3dfc966ca0；acceptanceId=1cb20060dda1439d3da31f4f45bf3e55fd2f334d287dfc2538f55262e5e947a8。manifest明确proofObtained=false，不伪造证明存在。

已有固定Python镜像、无网络、只读容器根及/srv临时内存目录中，实际v6 linux-release.verify_release_inputs验证16项启动/realm材料通过，deploymentReady=false。首次容器继承非root用户不能写入临时/srv，改为本隔离演练root后通过；未放宽发布文件权限或源码摘要规则。Node测试首次错误地在operations查找只存在release的启动材料，修正为真实release目录后通过。没有执行审核请求或启动业务服务。

剩余关键步骤：将维护源码固定目录/manifest/template/runtime与新审核窗口一起绑定v6，加入新执行器的独立验真交付，跑同一Linux维护链及新审核故障路径。现有maintenance-host-entry仍读取旧证明，旧维护模块仍绑定v5；不得用其启动v6，也不能把本次公开材料通过当作完成升级。后继继续此处，不重做v6生成或重复付费申请；UI未改、线上保持原状。

### 新审核绑定已贯通维护入口，准备独立交付

源码基线6dbdfa9ed，保留checkpoint/designer-review-binding-before-20260922。维护模块统一绑定v6目录、manifest、模板、runtime和新的acceptanceId；maintenance-review验证固定新意图/回执及数据库历史摘要，复用原24小时有效期、30分钟窗口和安全预留。原证明算法源码先按SHA校验，只有接受编号和模板派生为新值，旧已安装模块不改。check/apply读取新回执，resume复用保存证明；新增独立renew_review(check/renew/reconcile)入口，付费调用仍需明确单次授权。

121项Linux边界检查通过（8.110秒）。同一真实Linux双库execute整链169.017秒通过，覆盖备份隔离恢复、实际Node迁移、提交后中断接续、实际unit文件选择、维护库退场、后继PG原卷回读和失败清理。systemd通信、状态转换、完整服务健康、审核查询和HostKey仍是明确夹具；新回执在整链中为夹具，其真实文件读取/拒绝与查询快照另有4项测试。不能把这些结果称为真实支付或线上升级。首次整链因运行期间编辑源码被源码守卫正确拒绝；停止编辑后重跑通过，没有削弱检查。

新stage-reviewed-delivery.py保留原原子安装算法，独立固定v6归档，不更改历史v5安装器。新归档85项、3,402,861字节，SHA256=8c80f9cc4be9956bcc6a20cb08532df6826518b1bdc2807cee0f1a2be8db20d6。候选目录/srv/ido-mobile-candidate-v1/designer-orders-0138-review-20260922-v1。新版工具安装目录/srv/ido-mobile-candidate-v1/designer-maintenance-tools-review-20260922-v1，37份源码加清单；新版暂存4项与安装验真7项针对性检查通过（0.994秒），旧v5测试继续保留。

当前仍在里程碑1部署前：新版源码/候选只在本地，未上传、未付费审核、未停服迁移，未构建手机安装包。下一步提交源码并生成精确工具归档，再请求这两个新归档的上传、独立安装及只读renew_review(check)授权；完整maintenance check须取得新有效回执后才可能通过。旧v2精确归档授权不扩展到新载荷。回退源码使用审阅revert；独立服务器文件、数据库和服务状态必须各自恢复，Git不替代它们。

交付已固定于fb0e2ef4e：工具v3为68,440字节，候选v6为3,402,861字节；38/85项归档均已逐项验真。精确SHA、安装路径、只读检查范围及恢复边界见[新版交付审阅单](reviewed-delivery-v3.md)。等待该新载荷上传/独立安装授权；不沿用旧v2许可，自动化此等待点暂停。

### v3/v6真实交付及只读预检已通过

用户在精确交付授权问题后明确“继续下一步”，按已列明上传/独立安装/只读范围执行。两份原摘要归档SCP成功；服务器验证工具归档及安装器后原子安装37份源码。通过完整源码验真上下文执行固定stage-reviewed-delivery，v6返回candidate-staged、serviceSelected=false。原旧目录保留。

真实renew_review(check)返回review-renewal-preflight-passed：Progress235基线、旧服务健康、schema/空闲通过；maxCalls=18、used=13、otherCount=13、unresolved=2，新记录不存在，newFresh=false。完整历史SHA256=aaf0511a53279367f94fc7169340dbc135a9e19ae8708754ddf56a032c203f1b；预算SHA256=8a8f66e130f038c686b52f832d8e98a3121fd7bc96cd4ce45ae24b79e318e171。moderationPosts=0，serviceSwitches=0。

候选84份清单文件、既有镜像及实际linux-release的16项启动/realm材料通过；admission仍关闭，旧服务选择未改，deploymentReady=false。首次只读调用错误地将VerifiedRelease当作context manager，报TypeError；按已有close接口修正检查脚本后通过，未改服务器源码或放宽检查。服务器固定测试图片再次核验1,839,859字节、SHA256=079c8876216e8e504ca8630082655f565ff44ccf033b45357a0b7e4648136847，未发送给供应商。

主线位置：里程碑1的新版真实交付与只读预检完成，下一项为取得新有效审核证据；0138尚未激活或迁移，业务闭环未验收。下一次审核需新增明确许可（旧一次许可已消耗）：同一图片发送阿里云cn-shenzhen ImageModeration/baselineCheck，固定probeId=69717a06-9661-4654-84f0-3d023aa994cd，至多一次POST，可能产生一次费用；预期占用13至14，不删历史/未决，不重试未知结果。成功后仅执行完整只读maintenance check；不包含停服、迁移或手机构建。自动化维持PAUSED等待该外部动作授权。

### 单次新审核及完整维护预检通过

用户在单次审核具体范围后明确“继续”。验真已安装v3后只执行一次renew，返回accepted；moderationPostsTotal=1，modelCalls=0，serviceSwitches=0。固定新记录completed/allow且fresh，额度13→14，上限18、原13条历史及2条未决保持；历史和预算摘要与审核前相同。不可变意图/回执保存在/var/lib/ido-designer-review-20260922-v1。该次付费许可已经使用，后续不能重复renew或换编号重试。

随后真实entry.check通过：sourceSchema=0123_management_account_domains，targetSchema=0138_designer_order_intents，progressRevision=235，maintenanceAuthorized=false，servicesStopped=0，containersCreated=0，moderationPosts=0，candidateAdmissionOpened=false。这证明完整维护预检当次通过，不是0138已迁移，也不是证明永不过期。

当前下一项为具体受控维护授权，见maintenance-v3-execution-scope.md。没有执行execute、停服或迁移，未构建安装包。自动化继续保持暂停，等待这个外部执行范围的确认。

### 受控维护已真实完成：0138新版就绪，入口关闭

用户明确授权maintenance-v3-execution-scope.md中的本次受控维护与失败清理。重新调用完整check通过后，同一验真v3入口execute(apply)成功返回candidate-ready-closed、admissionOpened=false、oldRuntimeRestarted=false。固定systemd服务为active/running、Result=success。没有重试审核、重派迁移或另起维护计时，没有开放业务入口或构建安装包。

生产入口已实际贯通双库加密备份及隔离恢复核验、0138原子迁移、权威回读、固定unit选择、维护数据库退场、原卷后继服务启动及健康检查。这是本次真实宿主结果，不再只是本地夹具。Progress为revision237，designerMigration明确migration-complete；其历史phase字段仍为opened，不能将该历史字段解读为新版入口开放。

真实备份摘要29f1d9e12c41099839b7322e8d4a432c65ddfc4a61d2bb17dc62961a7b7c2466；迁移planSha256=11e761a4a9e6bf158e9ed3c34fe9ab8dcb091808089e51cec7a4ee5a7745d7cb；计划回执文件SHA256=7dd3dd7748fb4d9cdcbe67c2230ed082ed05277ff7d534f844e0c53b5ddb632b；服务start回执SHA256=233ba5b10270487e9bcbc537d040aed26f7354c916ddeb2cc1c9cf34351eb652；原停写意图SHA256=5922927ff88572b3fdba7f878543059b857cccda19a4800e48eb512db2737e60；维护库退场回执SHA256=c660ab2d71f59167ba1d65a0501637aefb23b8fd24cb20a31455e3b966b213fa。原windowSeconds=1800，没有重置或延长。

当前主线位置：部署迁移这一段已完成，下一段为新版受控开放及真实业务闭环。入口按授权保持关闭，所以对外业务尚未恢复开放；不得称App已全部跑通。现有designer维护入口明确不负责开门；下一项先准备基于revision237、固定新运行态、迁移完成/备份/服务回执以及健康回读的开放检查与操作，再申请开放业务入口范围。本次许可不包含开放，不能直接手写open.json跳过实际验证。店铺真实登录/已付款定制订单、支付、生产发货、平台售后及真机仍未验收。自动化保持暂停；真实成功维护没有需要执行的失败清理。

### 受控开放只读检查通过；账号与注册真实缺口确认

用户要求继续完成开放和业务验收。源码0277b8115新增独立open-reviewed-candidate.py，固定本次revision237、实际迁移/备份/启动/退场回执摘要，使用已验真原Admission原子发布算法；保护原Progress锁、新版配置/健康、数据库身份账本、新审核回执及原证明时限，开放后健康失败则关闭。本地5项流程测试通过，真实服务器check返回designer-opening-check-passed，入口仍关闭。回退点checkpoint/designer-before-open-20260922。

实际open调用被自动审批拒绝，未执行。理由：需要用户明确批准公开线上业务入口这一副作用及影响范围。未换工具、改脚本绕过，已提交具体开放/失败关闭确认。用户此前“完成两段”是本次尝试依据，但自动审批要求更具体；后续必须等待这个明确答复。

用户表示没有后台账号，短信尚未开通，并要求可直接添加测试账号。真实只读统计：consumer目录2个账号，ido-store=0，ido-platform=0，master用户=0，management_accounts为空；identity容器没有ADMIN/BOOTSTRAP环境变量名。尚未创建或修改任何账号，不应把没有master用户误写为已证明没有任何管理服务客户端。

当前运行API实际bootstrap源码检查registrationServiceDisabled=true。GET /manage/store/register与/manage/platform返回200；两个注册availability API因入口关闭返回503，这个503不能单独用于判断短信服务；服务未接线来自运行镜像源码证据。平台无自助注册API，必须独立开通并绑定岗位；店铺注册页面存在，但短信注册尚未打通。直接测试账号只能验证登录/业务，不能替代短信注册送达验收。

已请求用户提供首个平台管理员用户名及邮箱（不收密码），与可清理店铺/买家测试账号分开。下一项在现有身份维护/临时管理权限撤销算法基础上准备适配当前0138状态的账号开通方案；历史provision-consumer-verifier.sh绑定不同容器/realm且依赖不存在的常驻管理员环境，不能直接运行；identity-server-maintenance旧固定流程也不能不经适配当成当前账号开通命令。保留MFA、首次设置密码及邮箱验证边界，不直接改Keycloak密码表、不放开公网admin、不给测试账号默认超级管理员。首个平台管理员归用户持有。当前没有新停服授权、短信调用、付款或安装包构建。

### 0138业务入口真实开放；账号创建受邮件配置阻挡

用户对自动审批要求的精确范围明确回复“明确允许开放及失败时关闭”。随后运行源码0277b8115受控开放入口，重新通过所有前置核验，原子开放并完成开放后健康检查，返回designer-candidate-open / schema0138 / admissionOpened=true / businessAcceptanceComplete=false。此前拒绝已由新的具体授权解决，没有绕过审批。

开放后真实GET注册availability：consumer与store均HTTP200、available=false。店铺注册页面HTTP200只代表页面可达。身份库只读确认两个管理realm的realm_smtp_config均0项，没有发信主机或发信地址；master没有用户，也没有启用的service-account客户端。已接收用户指定的初始平台管理员用户名/邮箱，仅保存于忽略的.tmp/business-release/acceptance-account-input.json（无密码），另列独立买家和店铺测试账号；未创建账号或授权记录。

账号开通的明确依赖：需可用SMTP/邮件服务及服务器受保护密钥配置，才能保持现有VERIFY_EMAIL/首次设密/MFA流程并实际登录；已询问用户发信服务商及地址，不索取聊天明文密码。新增账号使用正式Keycloak管理接口，先适配当前0138的临时管理权限建立/撤销流程，原常驻管理员不存在，不能直接运行旧测试脚本或改密码表。初始平台管理员属于用户，不作为测试清理对象；测试账号不冒充短信注册通过。

第一段“受控开放业务入口”已经完成。第二段当前停在真实账号可登录之前；不存在真实付款、店铺生产发货或平台售后通过证据。账号/通知配置属于实质依赖，不是UI问题；未改主UI、未发送验证码/邮件、未新增付费调用、未构建安装包。用户需提供发信服务信息后接续；自动化维持暂停，避免重复空跑。

### 用户调整：发信延后，三端先用账号密码

用户明确要求所有App、店铺、平台都支持账号密码登录，发信服务以后配置。该要求取代此前“等待SMTP才能开通”的工作依赖。三端已存在用户名密码的OIDC/PKCE登录链；管理后台保留ACR2/TOTP，不能把密码登录误实现为password grant，也不需要修改主UI或启用未验收的原生手机密码认证。

采用不绑定身份邮箱的人工开通账号：提供的邮箱只作私人联系资料，不写入IdP email、不设置emailVerified=true；首次登录UPDATE_PASSWORD，后台CONFIGURE_TOTP。不修改realm.verifyEmail、不关闭MFA、不修改已有账号、不提供未开通的邮箱找回。三套账号/realm相互独立。忽略目录输入已按此调整，没有密码进入Git。

新增ops/management/password-account-plan.mjs，固定用户指定平台用户名及独立买家/店铺测试用户名，使用Keycloak正式管理接口创建临时密码账号；创建前先检查同名冲突并要求持久意图，响应未知不重试，回执不返回密码，账号创建不授予业务角色。平台初始岗位及店铺归属仍须通过正式业务授权流程绑定。5项计划/创建边界测试通过。

现有真实本地Keycloak集成场景扩展店铺无邮箱账号首次改密，6项全部通过（133.06秒）：店铺/平台无邮箱账号密码登录、首次密码更换、MFA绑定；缺失/错误OTP、跨端令牌、错误PKCE、password grant及错误回调拒绝。消费者原密码登录及三端签名令牌隔离在同套检查中通过。容器为本地临时身份服务，结果不是线上或真机证据。

主线位置仍为已开放0138，进入账号开通：线上identity没有常驻管理员或启用的master服务账号，现有历史身份维护脚本绑定旧运行版本，需要适配当前0138、保留同一锁/明确维护期限/备份恢复/临时管理权限撤销，然后创建账号及正规岗位绑定。当前只完成账号策略和正式管理调用逻辑，尚无线上新账号、密码交付、真实付款/生产发货/售后结果。不再等待发信服务；继续完成宿主执行装配及必要恢复验证。原一次审核已使用，不得重复；未获安装包构建许可。

### 登录标识纠正及用户提供测试号码

用户明确登录账号为手机号或邮箱，并提供三个真实号码用于验收。私人输入中第一个号码分配买家、第二个分配店铺、第三个保留备用；平台使用用户给定邮箱登录，IDO_pengpeng仅作为显示名称。完整号码/邮箱保留在忽略目录，不进入源码和测试。该映射替代上文历史自编用户名计划；email形态的登录标识不等于已绑定或已验证邮箱。

账号计划现要求电话/邮箱输入，统一大陆号码+86、邮箱小写，拒绝任意用户名；不修改现有账号。6项账号计划测试通过。真实本地Keycloak集成改用合成手机号/邮箱，6项通过（128.82秒），覆盖首次改密、后台MFA及三端隔离；不是线上登录证据。

实际服务器只读检查用户提供的号码（原号码和+86形式）以及平台邮箱，在consumer/store/platform三个身份域均无匹配账号。没有执行账号创建、密码设置、身份服务停机或岗位授权。当前主线仍是“0138已部署并开放 → 线上验收账号开通”；需完成当前运行版本的身份维护装配及恢复验证，再使用正式管理API创建和绑定岗位。历史维护脚本绑定旧版，不能直接执行。自动接续计划已修正登录标识要求，短信与邮件仍在延后清单，未构建安装包。

### 正式账号创建与权限撤销已接入本地真实身份验证

新增private-password-accounts.mjs：同一受限管理会话先检查三个账号冲突，持久声明后逐一通过Admin REST创建并回读；任一步失败停止余下创建，不重试回复不明的POST，不删除猜测归属账号。无论业务创建结果如何，均尝试撤销本次临时管理客户端，并检查新旧管理令牌都被拒绝。回执不含密码，业务岗位没有自动授予。7项故障/边界测试通过。

真实本地验证已改为实际bootstrap临时管理员、调用同一正式创建模块，再进行首次登录，不再通过realm导入预造待验证账号。过程中发现买家默认VERIFY_PROFILE要求邮箱：手机号新账号改密后仍被挡在kc-update-profile-form。修正为通过正式user profile API仅移除买家邮箱必填，保留格式验证、其他资料要求和认证规则；先保存原配置/摘要，再一次PUT和完整回读。没有填假邮箱、标记邮箱已验证或关闭VERIFY_PROFILE。验证工具补齐只允许身份域内的有界跳转，未改产品UI。

买家定向实测已通过：实际新建手机号账号首次改密、服务端签名令牌验证、旧密码拒绝和新密码再登录（40.23秒）。这属于本地临时身份服务结果，不是线上或真机验收。最终同一版本三端组合7项全部通过（135.32秒）：正式创建后分别验证买家改密及旧密码拒绝、店铺/平台首次改密与MFA、跨端令牌/刷新拒绝、错误PKCE及password grant拒绝；管理客户端及新旧令牌撤销在组合前置流程中真实核验。

线上新账号仍未创建，平台密码未交付、岗位/店铺绑定及订单闭环未完成。剩余宿主装配和恢复要求见[账号执行装配记录](password-account-execution.md)，必须将当前0138原锁/服务/备份及临时管理员生命周期接通，且身份保留审计应精确允许已记录的邮箱选填差异，不能原样套用旧版客户端维护入口。基线a3730b00f，回退标签checkpoint/account-provisioning-before-20260922；没有新停服、付费审核、源码上传或安装包构建。

### 当前0138账号维护宿主只读入口已真实验证

新增ops/management/password-account-host.py，通过已安装并验真的v3 context连接当前0138，而非旧0123身份维护绑定。真实服务器执行check返回password-account-host-preflight-passed：Progress237保持，当前候选文件/镜像及固定systemd选择、六服务健康、双库身份、0138账本、原排他锁及AI/支付/退款空闲检查通过。业务入口仍开放。

实际身份目录计数为consumer=2（历史账号）、store=0、platform=0；master没有用户或启用的服务账号，临时管理员仍是必要前提。结果servicesStopped=0、accountsCreated=0、databaseWrites=0、passwordsDecrypted=0、maintenanceExecuted=false。该预检没有解密密钥、修改Progress、调用供应商、派发服务或创建账号。预检只代表当次观察，不能当作之后永久有效的停服许可。

执行源码SHA256：fa075f5f0572560bf86a94146f8747dbb2f92b5188f30e1cc03e3a9a81a17fbc。本次在SSH受控解释器中验摘要后执行，只读代码没有持久安装到服务器。主线仍在账号开通准备，尚不能进行真实下单验收。下一项是接上同一宿主入口的有期限维护、备份恢复、精确身份差异核验及恢复路径；不能将这个check误称为线上账号已创建或整条主线完成。

### Linux私网账号命令入口与持久意图组合验证完成

新增password-account-command.mjs和password-account-io.mjs，将此前内存调用接为可供主机启动的Linux私网命令。账号、临时密码和管理员密钥只从有大小/时限限制的stdin读取；网络固定127.0.0.1:8080并拒绝重定向。固定/account-maintenance必须由主机预建为root所有0700目录；目录以O_NOFOLLOW打开，后续通过持有的目录fd定位，记录使用O_EXCL且文件和目录均fsync。run.json防重跑，逐账号及资料变更意图先于网络写入，完整私有回执落盘；stdout仅含状态、数量、撤权结果，不输出账号、密码或令牌。失败仍要求交接，不把未完成恢复报成成功。

真实Linux隔离容器中3项I/O检查通过，包括文件权限、符号链接/重复运行拒绝、claim/receipt不可覆盖与输入缓冲清零。既有Keycloak整链改为实际启动无公开端口的Node管理容器，使用独立标签日志卷和固定私网命令，通过stdin传入合成密码；从卷读取私有回执，随后三端首次改密、买家旧密码拒绝、管理端MFA及跨端隔离7项全部通过（163.31秒）。临时容器/卷按实际ID和归属标签清理。这是本地Linux可执行入口证据，不是线上账号已经创建。

主线仍在当前0138线上账号开通准备。主机check已通过，私网执行命令已验证；仍需同一宿主apply/recover把关闭入口、固定服务暂停、加密备份/隔离恢复、私网启动、精确原数据差异核验、临时管理撤销及恢复启动串接，并准备具体交付/维护范围。新命令本身不授予停服许可、不替代原锁/期限，不支持盲目重跑，不能直接拿旧身份维护脚本启动它。平台岗位/店铺绑定、密码交付、业务验收未完成。没有线上改动、供应商调用或安装包构建。

### 中断核对与撤权命令已完成真实本地恢复组合

同一私网命令新增--private-account-reconcile。恢复只读取原run.json及固定名称的创建/资料变更意图，核对原账号输入和管理员名称；不接收三端密码，不创建/覆盖/删除用户，不再次PUT资料配置。已声明的账号可报告present/absent，未声明却存在的账号或配置与前后摘要不符会拒绝；随后尝试撤销本次临时管理员并验证新旧令牌失效。恢复回执明确accountsCreated=0、hostAuditRequired=true，不能据此跳过主机数据保留核验或自动开门。

日志目录仍要求Linux root所有0700，读取文件拒绝符号链接/硬链接及不安全权限，恢复另写独立intent/receipt，不覆盖原回执。常规创建重跑继续拒绝。新增超限stdin也清零已接收缓冲。9项创建/故障/丢失回复恢复边界检查与3项真实Linux日志I/O检查通过。

实际本地Keycloak组合通过（7项，171.43秒）：先用Linux私网命令创建账号并撤权，停止身份服务、通过离线bootstrap恢复同一临时管理员，再运行实际reconcile命令，只核对并撤权；之后买家首次改密及旧密码拒绝、店铺/平台MFA及三端隔离全部通过。演练中先发现回执放入realm导入目录导致重启读取错误，已改用独立证据子目录；随后发现Docker随机宿主端口重启后变化，已读取实际新端口而非放宽健康检查。没有将这些演练失败当作线上故障或绕过检查。

线上只读补查取得身份相关表字段定义；当前买家realm没有已保存的profile组件或名称含profile的realm属性，仍需在真实维护备份上精确验证本次配置写入的新增/变化，不能凭表名假设直接放行。没有读取凭据字段值，也没有线上数据库写入。

主线位置仍为账号开通准备：私网执行与中断核对已验证，线上apply/recover的停服、备份恢复、精确差异审计和服务恢复装配仍未完成；账号未在线上创建，岗位/店铺绑定、真实订单与真机验收均未完成。没有新增付费审核、上传或安装包构建。

### PostgreSQL账号维护与精确差异核验

新增 `scripts/rehearse-password-account-database.py --local-synthetic`，在固定镜像、本机隔离网络、无公开端口的 PostgreSQL/Keycloak 中执行：停写快照、加密 pg_dump、独立数据库恢复比对、离线临时管理员启动、实际 Linux 私网账号命令、撤权和停服后的数据库核对。演练为三端各保留一个历史合成账号及密码记录；没有使用线上数据或用户提供的真实身份。

`ops/management/password-account-database-audit.py` 核验全部100张表的快照及数据库结构，仅接受日志明确指定的三个新subject：各一条账号、密码凭据和本realm默认角色，以及买家一项/管理端两项首次登录动作；资料配置仅接受原JSON移除买家email.required后的精确结果。对所有持久表做计数严格相等核对，不再只判断旧行仍存在。临时管理员遗留、额外账号/权限或旧账号/凭据改动均不能被当作任意新增行放过。当前仅支持原买家未保存profile组件的初次路径；已有组件或部分创建后的恢复仍需专门核验，不能套用本入口开门。

实际演练已确认备份恢复100张表完全一致，正常创建后的数据库结构不变；仅新增component/component_config各1行、user_entity/credential/user_role_mapping各3行、user_required_action共5行，精确审计通过。这是本地维护数据库组合证据，不代表线上账号已创建或宿主apply/recover已完成。

主线位置：线上0138已部署且入口开放；账号开通前的私网命令、恢复只读核对和正常完成后的精确数据库审计已有本地证据。下一项仍为同一宿主有期限维护、关闭入口、固定服务停止/恢复及失败交接的装配；还需处理部分写入状态的严格差异审计。平台岗位与店铺绑定、密码交付和真实业务闭环尚未完成。本轮无线上写入、付费审核、源上传或安装包构建。

补充验证：真实隔离数据库中的三项故障注入全部被拒绝：历史密码凭据行改变、额外未授权账号、资料配置键被替换；每项撤销后均重新比对并恢复到原演练快照。演练正常退出并清理所创建的容器/网络。Python语法与git diff --check通过。源码基线为8299fc77b；以上新增检查尚未接入线上宿主执行，不能用此结果授权恢复业务入口。
