# 0149 旧运行包认证与真实资源停机核对

本轮接上原维护流程的两个实际边界：由固定历史发布源认证旧运行包，以及在旧服务停止前后核对真实 Docker 资源。应用候选仍为 5b8f22741c25ff07b4ed0a75aa5667d47695ba01；服务器、数据库业务数据和 APP 安装包未变。C 完整执行包及 D 同入口整包演练仍未完成。

## 代码接线

新增 old_runtime_resources.py。生产构造入口 from_host 要求仍持有原维护记录/部署锁，并调用 authenticated_runtime：固定 Linux root 主机名、固定 host-baseline.py 源码摘要，复用原发布者、历史回执及派生链认证。Reader 包装器取得原认证器实际推导的 110 份文件字节，再与 RuntimeInputs 加载的完整文件集合逐字节比较，绑定维护计划的原 manifest/template。它不接受用户提供的“已认证”JSON或自算 pins，也不读取密钥、不修改历史运行目录。

生产状态读取使用实际 ecs-user UID，逐级核对目录、state.json 属主、权限、单链接和读取前后身份，然后调用原状态校验器。原 owner 正运行时不抢占它的 owner.lock。模板交接时仍必须由原服务账号取得该锁，不能把这次 root 只读核对替代交接授权。

maintenance_flow.py 增加可选 capture_resources 接线。顺序为：现有预检 → 捕获原资源基线 → 复核状态未变 → 关入口 → 持久任务控制 → 原服务停止 → 实际资源核对。捕获失败时不关闭入口；停止后未确认时保留原父 attempt/unknown，不继续迁移、不重派。

资源捕获核对完整状态中的六个容器、五个网络和两份卷：实际 ID、名称、镜像、部署标签、运行状态、网络定义/成员及卷定义；同时保存 Docker engine ID 和卷元数据。在停止后两轮读取中，要求原容器/网络 ID 消失，同部署标签或名称范围内没有额外资源，原卷定义/元数据不变，Docker 卷筛选不再报告占用容器。重建的同名容器不能被当作“原资源已经消失”而放行。

资源核对器的命令接口只允许 info、ls、inspect。实际停止、删除容器/网络和状态更新仍由旧运行包原 linux-recovery.py 完成；本轮没有另写一套恢复删除逻辑，也没有让检查器获得启动、迁移或删除数据卷的权限。

**卷元数据一致不是物理介质身份或数据内容校验。** 回执明确保持 physicalVolumeIdentityVerified=false、dataContentsVerified=false、continuouslyProtected=false。此边界只证明所观察的 Docker 对象状态，不能单独证明宿主所有写入者已排除；后续真实数据库 systemIdentifier、全局写入方控制、备份与隔离恢复仍须执行。

## 验证与证据范围

1. 实际固定发布源加载器通过原 Linux 来源审计：110 文件正向认证、38 个 Linux 反例、10 项纯输入校验。篡改/缺失的发布入口、绑定、回执、运行文件、权限、属主、目录、链接和额外文件均被拒绝。认证阶段的审计钩子确认没有修改文件或执行 Docker。使用真实历史封存发布代码；镜像/现场回执为明确的合成夹具，不是新的服务器观察。
2. 真实 systemd + Docker 的三条连续维护路径通过。每条创建独占的六个容器、五个网络和两份卷；执行原 stop-only Recovery，实际核对资源消失和卷保留。正常路径确认 stop-old-owner；恢复后重新创建同名容器、恢复后出现额外卷占用容器，两条路径均拒绝且不重放。故意加入的占用容器仅创建、未启动，没有挂业务源卷启动辅助数据库。
3. 原维护流程受影响的四场回归通过。原来源/托管组件未修改，没有扩大重复执行旧 81 项托管测试。

业务进程是明确的睡眠夹具，原状态初始化为隔离测试记录；恢复和资源 ID/元数据读取是真实代码及真实 Docker 行为。测试 owner 使用隔离 root 状态目录，不冒充生产 ecs-user 整链验收；入口、完整 unit 来源授权和 signer 无数据库写入性质仍是夹具。本轮不是实际六个业务进程或 PG 数据验收，也没有完成模板交接。

首轮 Journal 调用方式错误与次轮占位进程未处理 SIGTERM 导致的超时均保留。最终夹具按原 Journal 显式 close，容器显式处理停止信号，服务等待时间覆盖原恢复预算；没有修改正式恢复超时或放松停止判定。最终资源及四场回归中的随机 unit、容器、网络、测试卷和临时目录均核实清理。证据、当前源码摘要及初期失败见 [验证清单](old-runtime-resources-validation.json)。

本机复现入口为：
- test_resource_source.py --module-directory ops/launch-release-20261112 --artifacts .tmp
- test_old_runtime_resources.py --module-directory ops/launch-release-20261112 --artifacts .tmp

两者通过 Windows Python -B 执行，要求本机 Ubuntu WSL/systemd、固定 desktop-linux npipe、已缓存 Python 镜像及既有 110 文件封存基线。仅创建随机测试资源，不是服务器执行命令。

## 下一段只接剩余主线

生产旧运行包认证及资源观察已有明确构造接口，但完整 unit/drop-in/触发方来源契约仍须装配。下一段接原服务账号的停止状态模板交接、受控解除旧主服务的单独启动阻断、同一新 owner 的双库启动；然后将已实现的备份/独立取回、宿主构建、0149、六服务、daily30/HTTP、长期交接贯通同一封存入口，执行 D 整包。不能删共享 marker 或直接启动旧版本来绕过这段。

遵守 [已确认计划](../../deliverables/takeover-0149-20261114-v1/00-已确认推进计划.md)和 [经验教训与规则](../../docs/handoff/经验教训与规则.md)。R3 仍要求服务器命令由用户执行；本轮没有需要用户额外确认的事项。源码回退参照本轮前检查点 1eb46ef96af52e6c0ac49f078c2ab3b7b16cdb38 审阅 revert；Git 不能恢复线上数据库或服务状态。
