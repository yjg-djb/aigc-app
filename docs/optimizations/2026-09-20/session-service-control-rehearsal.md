# 有限服务控制及一次派发记录

新增 `ops/mobile-candidate/session-review-service-control.py`。固定操作 ido-mobile-candidate-v1.service 与 ido-mobile-candidate-v1-recovery.service；停止二者，只启动主服务。通过已验真的common.command调用绝对路径/usr/bin/systemctl，不使用shell，不提供CLI或任意服务名入口。

每次操作要求root、既有部署锁、精确stop-intent/start-intent条目和外层guard。guard须验证维护授权、实际生效服务单元、入口关闭、运行版本和审核时效等；当前生产guard尚未实现。服务检查严格解析LoadState/ActiveState/Result，未加载或过渡中的服务拒绝操作。reset-failed只针对failed/start-limit-hit，再核对inactive/success；不忽略命令错误。

stop/start命令派发前，在同一root维护目录分别以O_EXCL写入0400的session-review-stop-dispatch.json、session-review-start-dispatch.json，包含动作与完整切换条目，文件及目录fsync后才可继续。任何已有记录都拒绝再次派发，即使内容相同。写入失败、响应丢失、reset-failed失败或进程中断均保留记录；不可删除记录重新启动。该策略可能在真正派发前中断时要求人工处理，宁可保留未知状态也不自动重发。

沿用既有控制方法的超时范围：stop 520秒、start 630秒，普通查询30秒。停止命令后核对两个服务inactive/failed；调用方还必须检查运行状态和容器/网络清理。启动后核对主服务active/success、恢复服务inactive/success；这不等于应用健康，仍须由切换流程完成业务就绪检查后恢复入口。

## 本地Linux验证

`scripts/rehearse-session-service-control.py` 共12项通过，真实使用既有Progress、flock、新切换日志及独占派发记录；systemctl和外层guard为测试替身。覆盖状态机组合成功路径、没有启动意图拒绝、guard拒绝、启动超时后新实例拒绝重发、启动成功但响应丢失、只重置失败单元、reset失败保留记录、停止后仍运行拒绝、未知停止不重发、缺少服务拒绝、派发记录后guard失效、派发记录fsync后SIGKILL且恢复不派发。

隔离容器为固定本地Python镜像sha256:782412e85d0f0984994c290652577d4018aff08145c85b262bb63dc0c7522254，无网络、无宿主挂载、无Docker socket、只读根、cap-drop ALL、no-new-privileges、128MB内存、64进程、/work为32MB tmpfs。将deployment-common.py、切换流程、切换日志、日志演练脚本、服务组件、服务演练脚本共6个公开文件通过标准输入放入/work/src，运行python -I -B /work/src/rehearse-session-service-control.py。容器已核对ID/标签后清理。tmpfs演练不证明物理掉电耐久性。

## 尚未完成

组件已通过合成systemctl接入流程和真实日志，尚未形成生产可执行入口。完整控制链与生效单元验真、root维护锁和ecs-user迁移子进程协调、停服时不依赖已停止数据库的证明时效检查、整套真实服务隔离演练仍待完成。不能将测试guard或合成服务状态作为上线依据。线上没有部署、停止/启动、审核调用或安装包构建；30/90天未应用。
