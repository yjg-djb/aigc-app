# 当前宿主生命周期只读观测

本模块补充已完成的发布来源认证，用于准备正式DB-only维护阶段。它只读取固定13个systemd单元的明确字段、ecs-user所有的原supervisor state及root所有的deployment progress，不启动或停止服务、不创建/获取owner.lock、不调用Docker、不读取数据库。

CLI只接受Linux/root/固定ido-staging-app-01与collect动作，无任意路径/命令/单元参数。后续由封存组合命令调用；[经验教训与规则](../../docs/handoff/经验教训与规则.md)R3规定服务器命令仍由用户执行。本模块目前未在线执行。

## 范围与解释

- 单元是主/恢复/支付宝signer、当前review33与旧review32的retention、每日备份、nginx、certbot和Docker；timer不要求service独有进程字段。未加载的旧单元可以正常记为not-found，不伪造为运行。
- 请求字段不含Environment、ExecStart/ExecStop或LoadCredential正文；不读取密钥或凭据目录。FragmentPath/DropInPaths只记录路径，尚未认证磁盘片段和生效内容。未知额外字段拒绝，不将缺字段自动补成正确值。
- state使用真实ecs-user UID，逐级持有无链接目录句柄，最终私有目录0700、文件0600且单硬链接；文件和祖先身份读后核对。只输出已验证结构中的部署/资源身份，不输出任意JSON附加字段。progress仅公开revision/phase/manifest摘要。
- 末尾完整重读MAIN全部所选字段，以及state/progress原始摘要；配置或状态改变即拒绝。其他单元只有初次观测，因此recheckedUnits仅含MAIN；没有持续锁、没有遍历全部触发者，不能据此声称全部写入方已停止。
- 报告始终保留unitFilesAuthenticated、writerQuiescenceVerified、deploymentReady为false。state的authorityAuthenticated也为false，须由后续控制器结合已认证新旧runtime、现场资源和任务证据再验证。

首次独立审查发现只重读MAIN的PID等8个字段会漏Restart/NeedDaemonReload等配置变化，已改成完整投影一致，并加入对应回归。不是发生过服务器配置故障。

## 本地验证

test_host_lifecycle_observation.py：10项合成字段/状态回归，包括拒绝越界单元/字段、重复JSON键、伪造ready资源、读取期间loader与状态变化，以及秘密附加字段不输出。

test_host_lifecycle_filesystem.py：4组真实Linux文件系统回归，使用断网/只读根文件系统/私有tmpfs；覆盖真实UID1000与root文件、错误权限/属主/大小、软硬链接和FIFO，审计hook确认观测不写文件。仅测试容器为构造权限负例具备CHOWN/DAC_OVERRIDE/FOWNER；不挂载业务卷。

systemctl的实际服务器输出尚未独立取得；合成字段解析不等于宿主单元配置已通过。下次封存只读采集后，按真实返回进一步核对，不把观测器故障当成服务停机。
