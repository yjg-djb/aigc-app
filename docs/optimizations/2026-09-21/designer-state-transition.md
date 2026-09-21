# 0138 停止状态的模板转换

主线位置：生产服务切换接线中的 state.json 转换。基线 `8465650ce`，检查点 `checkpoint/designer-state-transition-before-20260921`。

`maintenance-state-transition.py` 从摘要为 f98725023f5d7287d2f99460f0adbb1eba95e6cfb4d3922450f36662e1581a85 的既有 order-expiry 状态转换算法派生，算法不变，仅把旧/新模板固定为本次 0123→0138。新文件摘要为 0a814245714c1308785d4803a6f5c44ac07260320fbc5b8b4f7f45c45ad3c523。

转换要求实际非 root 服务账号执行，取得原 owner.lock；状态必须已停止、无 pending、无容器/网络、且两个数据卷名称完全匹配。只修改 runtimeTemplateSha256 与 revision，临时文件 fsync 后原子替换，再在同一锁内用新验证器回读。已经是目标模板且停止时不重写、不增加 revision；没有反向转换入口。

`maintenance-transition-worker.py` 复用已核验的内存加载/降权工作进程算法，固定旧/新 runtime、state、转换及管道源码的六个摘要。先验证完整源码包，再执行；子进程的状态模块绑定到核验过的内存 runtime，不从任意路径加载代码。工具目录绑定为待安装的 designer-maintenance-tools-20260921-v1，当前未安装到服务器。

6 项隔离 Linux 测试通过：

- 真实 1000:1000 账号、0700 tmpfs 状态目录、真实 Journal/flock/权限检查及文件替换；首次转换资源不变，重放 inode 和 revision 不变。
- 原锁被占用时拒绝第二个写入者。
- 子进程在 replace 前 os._exit(31)、replace 后 os._exit(32)，实际进程退出后重新取得锁，分别读取旧/新状态，继续后都仅推进一次。不是断电或物理存储持久性测试。
- 不同检查点撤销 guard 均不报告成功，重新观察后可继续。
- 未停止、陌生模板和陈旧快照拒绝写入。
- 六份来源中任意一份摘要变化均在加载前拒绝。

测试命令为私有 tmpfs 容器中运行 `python3 -B /work/tests/ops/test_designer_state_transition.py -v`，旧夹具来自 `.tmp/business-release/expiry-runtime-20260921-v1/runtime/runtime`，新夹具来自 `.tmp/business-release/designer-runtime-20260921-v3/runtime`。首次挂载旧夹具层级错误已修正，未放宽摘要验证。

边界：本轮直接调用转换算法与已固定的源码加载器；没有演练完整 root 宿主→ecs-user 工作进程通道，没有把维护窗口、迁移完成、备份及混合 unit 状态的真实检查接到同一个宿主加载器。guard 仍是受控测试输入。后续必须组合既有服务配置选择、双模板状态读取与实际启动/失败恢复，不能凭本测试启动生产服务。没有线上状态写入、数据库变更或安装包构建。
