# 服务单元选择组件与 Linux 隔离验证

实际当前部署的 deploy.py 生成两个 90-ido-ai-experience.conf：主服务与恢复服务。切换必须同时更新二者，并确认 daemon-reload 完成；中途断开可能留下混合配置。旧管理 apply/recover 包含历史数据库迁移/回退路径，本次没有调用或复用这些入口。

新增 `ops/mobile-candidate/session-review-unit-switch.py`，提供 `UnitSelection.select_candidate()`，只负责服务单元配置文件的选择。不包含启动、停止、迁移或 CLI。固定 deploymentId、authority、旧目录与新目录；生成字节已与摘要验证后的候选 deploy.py 原始 dropins 函数逐字节比对。

每次写入前核对两个单元的基准文件、80-theme 文件、目录成员和90文件字节；90文件只接受固定旧值或固定新值。必须调用外层 guard 验证既有维护锁、select-intent、入口关闭、运行时已停、候选状态绑定和有效启动前提，并检查两个服务均 inactive/failed。写入使用同目录独占临时文件、fsync、相对目录 fd 的原子替换及目录 fsync。替换前再次确认 guard 和原内容。全部完成后 daemon-reload，并核对有效 FragmentPath、DropInPaths 和 NeedDaemonReload=no。

组件接收由已验真控制链提供的 common 文件工具、systemctl、guard 和原始 unit/theme 字节；这些输入并非自行发现或认证。还没有完整的生产工厂函数把它接入状态机，因此不能独立拿它执行线上维护。

## 本地隔离结果

`scripts/rehearse-session-unit-selection.py` 共14项通过。真实执行 Linux 文件权限/O_NOFOLLOW 读取、文件 fsync/replace、子进程 SIGKILL；common 源码摘要固定为 `4aebcbbdb1115a3f9cce3cc706c9dfe484897dd4ccfb644f833d9a5e9adb64d6`。候选 deploy.py 摘要为 `342b183fcfd0b47b4d8a7fbdd8513bc8a1ed191e95df8979a47b17ed5b179d66`，仅提取 dropins 函数作比对，未导入部署入口。

覆盖：与原生成函数一致、成功及重复选择、服务运行拒绝、guard拒绝、替换前丢锁、孤立临时文件、另一单元篡改、额外drop-in、符号链接、错误权限、基准单元变化、reload响应丢失后恢复、有效配置未刷新拒绝、替换第一个文件后SIGKILL并由新进程完成另一文件。

测试容器使用本地固定镜像 `sha256:782412e85d0f0984994c290652577d4018aff08145c85b262bb63dc0c7522254`，无网络、只读根目录、cap-drop ALL、no-new-privileges、128MB内存、64进程限制、/work为32MB tmpfs，无主机挂载和Docker socket。通过标准输入写入4个公开文件至 `/work/src`：部署 common、本组件、候选 deploy.py（重命名 candidate-deploy.py）、演练脚本；运行 `python -I -B /work/src/rehearse-session-unit-selection.py`。最终容器已按ID与标签核对后删除，标签查询无残留。

systemctl、外层 guard、原始unit/theme基准均为合成适配器/数据；没有操作真实systemd、停止应用、读取凭据或调用审核服务。tmpfs不能证明掉电耐久性。进程若在原子替换前死亡留下临时文件，组件拒绝继续并保留现场，不自动删除未知文件；需在持锁核对归属后人工处理。

## 尚未完成

生产适配器仍须绑定完整控制链、持久切换日志、入口和运行时状态迁移，并验证停服期间的审核有效期与恢复余量（不能依赖已经停止的应用库在线查询）。真实服务的停止/启动及故障恢复尚未隔离演练。本轮仅将服务单元文件操作这一段落实；登录30/90天未上线，没有安装包构建。
