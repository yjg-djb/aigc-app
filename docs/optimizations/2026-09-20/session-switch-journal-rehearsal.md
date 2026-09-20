# 切换日志与既有部署锁接入

新增 `ops/mobile-candidate/session-review-switch-journal.py`。组件接收已验真的 deployment-common 及已获取的 Progress，复用现有 root-owned progress.json 和 flock，不另建独立维护锁。提供 read_entry/write_entry/assert_lease，可对接切换状态机；不负责获取维护授权、停止/启动服务或迁移运行状态文件。

固定原记录 revision=214、phase=opened、规范化摘要 `6e19a20f6518fdb89447d090740fa686d3dec6ad07c00106f39e1f1ba2fefe30`。新增 sessionReviewSwitch 字段，每次按顺序追加完整切换条目与revision，保留全部原有字段。每次检查将新字段去除、还原原phase/revision后核对原摘要，拒绝旧历史变化。最多64条事件，不允许无限增长或清空重来。

明确校验阶段转换、原入口状态、停止/启动尝试标志和固定计划。记录了 start-intent 后，不能回到 selected 或 select-intent 抹掉启动历史；完成或恢复原入口后不能继续本次切换。每次读写核对实际锁inode、权限、日志磁盘内容与内存一致性。

写入沿用实际 Progress.set 的临时文件、fsync、原子替换和目录fsync。写入失败或读回结果不确定后，当前句柄被标记不可再用；新进程重新获取锁、读取完整日志后判断下一步。不根据旧内存重写意图。

## Linux验证

`scripts/rehearse-session-switch-journal.py` 15项通过。实际使用当前已验真 deployment-common.py，SHA256 `4aebcbbdb1115a3f9cce3cc706c9dfe484897dd4ccfb644f833d9a5e9adb64d6`，以及本地切换状态机、新日志组件。真实文件权限、Progress读写、flock、并发子进程及SIGKILL；服务与原始历史数据是合成适配器，测试显式将基线摘要改为合成历史摘要，未以此声称线上基线已通过本组件验证。

覆盖：完整流程及完成后重入、跳阶段拒绝、不可抹除启动标志、计划变化拒绝、原入口关闭不能开放、停服前恢复成为终态、选配置后向前恢复、原入口不可变、原历史篡改、持锁时磁盘变化、事件revision错误、写入响应丢失后句柄失效及重新读取、锁inode替换、并发进程锁竞争、启动意图落盘后SIGKILL且恢复不重发启动。

在本地固定Python镜像 `sha256:782412e85d0f0984994c290652577d4018aff08145c85b262bb63dc0c7522254` 中运行，无网络、无宿主挂载、无Docker socket、只读根目录、cap-drop ALL、no-new-privileges、128MB内存、64进程、/work为32MB tmpfs。经标准输入传入4个公开源码至/work/src，再执行 `python -I -B /work/src/rehearse-session-switch-journal.py`。所有临时容器已按ID和标签核对删除，最终标签查询无残留。tmpfs演练不证明物理掉电耐久性。

## 后续集成限制

旧管理控制器的 assert_lease 会把历史字段和阶段绑定到原管理流程；新增日志后不能直接调用旧控制器的该校验或旧apply/recover入口。生产适配器须采用本组件维护新日志，同时独立绑定并验证当前/候选运行文件、有效服务配置和维护授权，不得为了兼容而弱化旧历史校验。

运行时 state.json 是 ecs-user 所有，与root维护日志属于两个不同文件和锁。当前组件没有修改它；下一步须接入持有运行状态锁的向前模板迁移，保证只在停止、无待处理资源操作时迁移，并保持数据库卷标识不变。实际停止/启动、停服期间审核有效期验证及完整控制链工厂函数仍未完成。线上未部署、未停服、未调用审核服务、未构建安装包；30/90天未上线。
