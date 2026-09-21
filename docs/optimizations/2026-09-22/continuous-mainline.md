# 持续推进：完成主线，到真机构建前等待明确指示

用户最新要求：把这一条主线完成，小步骤不再要求逐次回复“继续”；到真机验证前，等待其明确的安装包构建指示。不能把接续指令当作新的 APK/IPA/EAS 构建许可。沿用任务内自动接续 `ido-8`，每15分钟接续，已更新为“IDO主线持续推进至真机前”，到构建等待点或确实只剩用户输入时汇总并暂停。旧2026-09-21早8点安排已经结束，不重复执行。

## 当前真实位置

仍在里程碑1“完整升级与失败恢复演练”，**不是主线已完成，也不是0138已上线**。最新完成的是启动健康/数据库绑定、实际线上基线纠偏、修复交付启动阻塞，以及固定候选在真实服务器的非激活安装。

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
