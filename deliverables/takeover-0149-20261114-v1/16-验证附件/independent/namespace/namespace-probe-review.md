# 本机 systemd 私有根目录与凭据探针

最终执行为 `namespace-validation-86a385c0-746b-4d99-b1fe-6dab8183e571/proof.json`。本机 WSL Ubuntu 的真实 systemd 版本是 259.5-0ubuntu3。仅创建随机命名 transient service 和同名专属 `/run` 目录；完成后服务消失，逐项核对文件、链接、目录身份后删除本次目录。

unit 使用独占 `RootDirectory`，预建其中的 `/usr/bin/docker` 空目标，再将本次固定 marker 文件只读映射到该目标。marker 没有执行，未访问 Docker daemon。Python 解释器、`/usr/lib` 和 `/usr/lib64` 只读映射；状态输出仅写入私有根中的固定 `/var/lib/ido-mobile-candidate-v1`。宿主三个对应固定路径前后元数据相同，宿主 `/usr/bin/docker` 前后均不存在。

真实 `LoadCredential` 从本次随机生成的合成凭据输入得到 manager 物化文件。将 `/run/credentials/<随机 unit>` 只读映射到原 parser 固定目录 `/run/credentials/ido-mobile-candidate-v1.service`，并在服务内核对两处 runtime 文件的 device/inode 相同，再调用原 `linux-credentials.py` 的 `read_credentials()`。原源码未修改，未使用环境变量改写 parser 路径，未输出凭据或凭据摘要。这里没有验证 `LoadCredentialEncrypted` 或真实业务凭据恢复。

WSL 没有 UID 1000 账号。第一次固定 UID 1000 测试在 systemd USER 阶段以 217 拒绝，之后 DynamicUser 尝试也未通过，均保留原始失败报告。最终使用系统已存在的 nobody/nogroup，UID 65534，这是明确的测试身份替换；没有添加全局账号。原 parser 按实际 UID 验证凭据所有者和 ACL，因此该结果只证明当前测试身份下的真实 manager/parser 路径。

原 staged-runner 的 `Notifier` 在 unit 主进程内发送 WATCHDOG，systemd 的 MainPID 与探针 PID 一致，NotifyAccess=main，且 WatchdogTimestamp 在再次发送后递增。测试仅将运行内存中的 watchdog 时间替换为 2 秒；原源码字节与生产 300 秒常量未改变。没有 READY 通知，不把 Type=exec active 当作数据库或应用就绪。

第三轮功能探针已经通过，但 manager 自动创建的 `bin`、`root`、`sys` 路径超出当时清理清单，因此整轮仍记为失败。最终预建这些目标后完整通过。三个早期失败的临时服务均在各自运行内停止并清除；之后单独核对时三个 `/run` 目录已经不存在，记录为 `directoryAbsentAtCleanup`，没有声称由后一次调用删除。原始 stdout/stderr、pins、失败报告和该缺席核对记录均保留。

这是 namespace、凭据物化和 notifier 的实测，不是完整 staged owner 集成：没有真实数据库、root deployment lease、模板交接、原 owner Journal、真实生产 service 或跨命名空间 Docker 桥。`fullStagedSystemdIntegrationVerified=false`、`realDatabases=false`、`serverChanged=false`。

依据为实际运行证据。机制说明另参考 [systemd.exec 官方文档](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html)：RootDirectory 配合 NotifyAccess 自动映射通知 socket，LoadCredential 为服务提供独立只读凭据。链接文档当前为 262，不能替代本机 259.5 或服务器版本的实测。
