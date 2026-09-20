# 固定源码 worker 与维护入口接线

2026-09-20：新增 `session-review-transition-worker.py`，并为 `SwitchOperator` 增加显式 `transition_worker` 注入。10 项新 Linux 测试及原 10 项维护入口回归测试通过。

## 实现范围

StateTransitionWorker 从固定的旧/新 runtime 路径和预留工具目录 `/srv/ido-mobile-candidate-v1/session-review-tools-20260920-v1` 读取六份公开源码，完整核对固定 SHA256 后才执行任何模块。工具目录尚未安装到服务器，不能据此声称部署完成。

旧/新 state 模块中已固定摘要的三行 runtime 文件导入，被严格匹配后替换为已核验的内存 runtime 模块；仅改变内存加载方式，不改动原 runtime 文件。父进程和子进程执行同一份内存加载器。子进程通过固定 `/usr/bin/python3 -I -B -c` 启动，程序携带压缩编码后的公开源码，子进程再次校验六个摘要。没有重新从磁盘导入这些业务模块，环境与附加组沿用既有管道组件的限制。

服务用户由 `pwd.getpwnam('ecs-user')` 解析，拒绝 root UID/GID 和非预期 home；每次 guard 再核对账户记录没有变化。维护锁 FD 与独立 state 读取器仍由经过验证的外层调用者提供。迁移结果必须等于从原快照推导的精确后继状态，并由父进程独立读回确认。

维护入口显式传入 worker 时，状态迁移完成且通过 Host 状态验证后才选择服务单元；失败会阻断后续单元选择。未传入时保留既有 Host.transition_candidate 接口，用于已有适配器及演练兼容；这不是可直接运行的生产入口或完整 Host 工厂。

## 验证证据

新增测试 `scripts/rehearse-session-transition-worker.py` 共 10 项：

- 实际 root→UID1000 内存 worker、真实固定路径 state/owner.lock 迁移和再次执行不重复增加 revision。
- 六份源码逐一变化、缺失源码、root 账户、错误 home、首次 guard 拒绝、派发前账户变化均拒绝。
- 父进程读回不符时失败，但不倒退已写入状态。
- SwitchOperator 选择方法接入真实 worker，成功后才选单元；源码错误时绝不选单元。

测试使用无网络、无宿主挂载的本地已有固定镜像，根文件系统只读，`/work` 和固定状态目录为临时 tmpfs。真实执行锁、文件、进程权限切换；账户数据库解析和 common.read 为测试映射，外层 guard 为合成回调。测试容器 Python 位于 `/usr/local/bin`，仅测试中替换解释器路径，先断言产品命令仍固定 `/usr/bin/python3`。生产源码路径在容器中不存在，成功路径验证子进程不依赖这些文件重新导入模块。

另回归原 `rehearse-session-switch-operator.py` 10 项，原有流程全部通过；这组仍使用合成 Host/systemctl/服务用户迁移。两组不等于一次完整真实主机流程。测试容器均已核对归属并清理。

## 下一步与边界

还需整合生产 Host 工厂、根维护模块及工具目录的安装/摘要验证、实际账户与解释器权限校验、维护锁和独立状态读取器接线、健康/入口/审核证据全链路组合。实际停服/启动与真实审核仍未执行。

本次只修改源码并本地验证，未部署、未停服、未调用审核/支付/AI、未构建安装包。30/90 天登录时效仍未上线。
