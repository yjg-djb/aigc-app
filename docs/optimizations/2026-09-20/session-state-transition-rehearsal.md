# 普通服务用户的运行状态向前迁移

新增 `ops/mobile-candidate/session-review-state-transition.py`，只负责状态文件从当前模板切换到固定候选模板，无CLI、服务控制、数据库操作或向后迁移。接收已验真的旧/新linux-state模块、外部观察到的状态及维护guard；必须由非root、真实UID与有效UID一致的用户执行。实际生产工厂仍需确认用户是ecs-user，不能将仅非root检查当作账户绑定。

获取对应运行状态Journal的owner.lock后，再核对快照与观察值一致。要求status=stopped、pending=null、container/network均为空、两个数据库卷名称精确匹配。只修改runtimeTemplateSha256与revision，使用新模块验证完整目标状态；不存在删除卷、清空业务数据或回退到旧模板的入口。

模板从 `ee439bbc2ec17aa0f39e1976fe04a53990172ae8c959f84ce7e940657de98473` 向前切换到 `fc57d69b9117afbd80619aa454311f470c9929302cec76158c0e63bd206ce484`。固定deploymentId及authority。两份已验真linux-state.py摘要相同：`bb88e338bcdb8682f3a312bd33384e004205929149c493fdf92a64a7f1f95a04`；旧/新linux-runtime.py摘要分别为 `7548b2e56772712edaeea6e357bd78834580891ac77328881d41476c3d1903fe`、`6adddfefe58d0fd75fe58533abaac837cbdab3bc16777e72df8210c3a6edb6e6`。

同目录独占临时文件以0600写入、fsync，重新核对维护guard与原文件身份后原子替换并fsync目录。持有同一owner.lock完成新格式读回验证，不在中间释放锁再重新获取。失败退出不自动重发；后续新进程根据实际状态判断。已是相同新模板且仍停稳时只核对，保持revision和inode不变。临时文件碰撞不会删除已有文件，只清理本次独占创建的名称；进程被SIGKILL可能遗留本次临时文件，需要后续归属核对，不以扫描删除处理。

## Linux隔离验证

`scripts/rehearse-session-state-transition.py` 共16项通过。使用上述原始状态/运行时模块及真实Journal、owner.lock、文件权限与原子替换；只把状态目录定位到隔离/work测试目录。合成初始状态，外层维护guard为测试替身。

覆盖：只改模板与revision、重复迁移不改写、新模板在核对期间被修改拒绝、临时文件碰撞保留、pending操作拒绝、未停稳拒绝、缺卷/错误卷拒绝、观察状态过时、替换前guard丢失、替换前文件变化、符号链接、错误权限、revision溢出、真实跨进程锁竞争、替换后SIGKILL且恢复不重复递增。

容器使用本地固定Python镜像 `sha256:782412e85d0f0984994c290652577d4018aff08145c85b262bb63dc0c7522254`，UID/GID 1000，无网络、无主机目录挂载、无Docker socket、只读根文件系统、cap-drop ALL、no-new-privileges、128MB内存、64进程；/work为32MB tmpfs，uid/gid1000、0700。通过标准输入传入新组件、演练脚本及old/new各两个已验真的模块，在/work/src运行 `python -I -B /work/src/rehearse-session-state-transition.py`。临时容器已按ID和标签核对后删除，标签查询无残留。

这证明隔离环境下普通用户的状态文件操作及进程中断处理，不证明磁盘掉电耐久性、真实服务已停止或线上维护锁仍有效。尤其root维护日志与ecs-user状态锁的跨用户协调，以及guard如何在状态子进程中验证授权/维护锁/select-intent/入口/服务停止/证明有效期，仍须生产适配器实现；不能用恒真guard执行线上迁移。

下一步接入上述跨用户协调与实际停止/启动，组合状态迁移、单元选择、切换日志做整套隔离演练。未部署、未停服、未调用审核、未构建安装包；登录30/90天未上线。
