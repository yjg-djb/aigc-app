# 真实 systemd 与双数据库 owner 的本地组合验证

这组文件是 Windows 本机测试入口，不是服务器部署工具。它将原 stopped-template handoff、原 staged runner/owner、真实 Linux Journal/flock、systemd 主进程与通知、原凭据解析、Docker Desktop 上的两个实际 PostgreSQL 服务串在同一次运行中。既有产品运行库不做替身或放宽校验。

本轮只验证两条路径：两库健康后向主服务发送 SIGTERM，以及两库健康后终止主进程，由真实 systemd 运行 ExecStopPost 和 OnFailure 的 stop-only 恢复。没有 promotion、迁移或入口开放；Type=exec 的 active 在 DB-ready 之前出现，不能代表数据库或应用就绪。

## 文件与入口

| 文件 | 用途 |
| --- | --- |
| `test_staged_systemd_db.py` | Windows 控制器；检查既有来源、生成独占夹具、固定本地 Docker context、执行 WSL 测试并保留证据。 |
| `staged-systemd-controller.py` | WSL root 测试主控；只建立 UUID transient units 和独占 RootDirectory，核对实际主 PID、健康后通知、停止及清理。 |
| `staged-systemd-entry.py` | 独占 unit 内运行的测试入口；实际调用原 handoff/Journal/runner/owner，不替换数据库或健康检查。 |
| `docker-stdio-bridge.py` | 仅测试用透明 Unix socket ↔ Docker `system dial-stdio` 字节通道；不解析或改写 API 响应，不记录正文，不开放 TCP。 |

正式路径可执行：

```powershell
python -B ops/launch-release-20261112/test_staged_systemd_db.py --prepare-only
python -B ops/launch-release-20261112/test_staged_systemd_db.py --local
```

`--prepare-only` 认证本地封存的 110 文件基线、真实导出迁移账本并生成 112→116 派生集合，不调用 Docker、不写工件。它依赖同目录已提交的 staged helper/derive/core/handoff、Node 和既有 `.tmp/creation-display-release-20261111-v1/runtime`；历史封存目录缺失时前置拒绝，不声称 fresh clone 即可复跑。

`--local` 只接受 Windows、本机 `desktop-linux` 固定 npipe、已有缓存镜像、已运行的 Ubuntu WSL systemd。默认证据写到仓库 `.tmp/systemd-db-<case>-<uuid>`。预提交工作副本可用 `IDO_SYSTEMD_DB_TEST_MODULES` 选择实际 ops 目录，用 `IDO_SYSTEMD_DB_TEST_ARTIFACTS` 选择指定工作区的 `.tmp`；正式路径复跑应清除这两个变量。正式代码不消费这些测试变量。

## 一条实际运行链

1. 按固定历史 pins 验证 110 树，通过正式 derive 链生成 116 树。之后显式映射为随机测试 ID、authority、路径和测试镜像，重新计算测试 manifest/template 与 staged plan 的基线引用。这些是测试摘要，不能替代服务器认证 pins。
2. 在 Docker daemon 本身的 root 下独占创建随机运行目录。先核对 dockerd PID、启动时间、mount namespace 和其 `/opt` 的 dev/inode/uid/mode；创建与删除前后再次核对。只用 `/proc/<已核对PID>/root/opt/<随机名称>`，不创建缺失父目录、不挂载整个 `/opt` 或 root。
3. WSL 中建立独占 RootDirectory。实际 unit 内与 daemon 的运行目录使用相同绝对路径和相同字节；这是两个命名空间中的显式副本，不冒称共享文件系统。原 RuntimeInputs 的完整文件集合、root 权限和摘要校验，以及原 Docker mount.Source、container-copy 摘要校验保持原样。
4. 用现成 nobody/nogroup 执行 nonroot unit。测试 UID 为 65534，未创建账号；不能据此宣称服务器 ecs-user/UID 1000 已完成验收。固定 `/usr/bin/docker`、原 state 路径、凭据目录只在独占根中存在。标准 `/var/run→/run`、1777 临时目录、私有 dev/proc 挂载均由夹具显式提供，不更改全局路径。
5. 在交接之前用原 `bounded_command` 查询真实 Docker info，对比 Windows 端固定 context 的 daemon ID。错误仅记录类型、errno 和白名单系统路径标签，不打印未知异常正文。通过后才用旧 110 的原 Journal 初始化合成 stopped 记录，并调用原 13 handoff 直接转换为新 116 模板，revision 加一。
6. 真实 systemd 使用 `LoadCredential` 物化受保护的合成 runtime/tls/ai 凭据。原解析器只读取 runtime。未测试 `LoadCredentialEncrypted` 的宿主解密链，也不生成或替换 WSL 全局 credential host key。真实 runner 主 PID 向真实 manager 通知 socket 发送 WATCHDOG，必须先完成两库健康检查；没有 READY。
7. 正常场由 manager 发送 SIGTERM；故障场向主 PID 发送 SIGKILL。原 stop-only recovery 重新取得原 Journal 锁，按照原 phase/容器身份停止两库并保留两卷；OnFailure 再次进入只停止，不重发启动或凭据。Restart=no，主入口只能运行一次。

## 精确清理与保留证据

每场保留来源摘要、实际 stdout/stderr、proof 和 cleanup-confirmed。完整代码来源在执行前后按字节复核。独占 WSL root 按已创建文件/目录/链接清单及元数据核对；代码再次核摘要，合成凭据仅检查创建时元数据，不读取或输出其正文。只删除已知成员，额外对象导致保留和报告。

SIGKILL 会使原 Attachment 的两个空临时 Docker 配置目录来不及由 Python finally 删除。测试在健康时记录这两个目录的精确名称、inode、UID、mode 和空目录事实；所有 unit 停止后，仅允许同一对象仍为空时 rmdir。未记录的目录、替换对象或非空目录不能通过这个规则清理，不使用泛化递归删除。

Docker 测试容器、网络、两个新卷按随机 ID 与部署标签核对；运行树按独占 marker、完整文件集合及逐项摘要清理，最后精确 rmdir 已空的 daemon 目录。原业务卷不挂载、不读取、不删除；没有 prune。桥关闭全部已接受连接和对应进程，记录开启、关闭、剩余连接数。运行首尾同时核对 kernel boot ID 和 PID 1 启动身份，避免把 WSL 重启导致的 `/run` 消失当成测试完成清理。

前期失败证据不被后续成功覆盖：

- Docker Desktop distro 的 `/opt` 与 daemon root 不同，精确 bind 在创建数据库前拒绝；该次空目录通过精确 rmdir 删除。
- 初版隔离环境不完整，真实 manager 已完成 handoff，但未能访问 Docker。该版 proof 的 `realDatabaseServices=2` 是错误的意图计数；旁证更正为实际健康数 0。原 proof 保留，后续代码只按实际健康 ID 计数。
- 首次前置探针缺少 errno 与目录权限事实，因此不把缺失临时目录或 `/dev/null` 推断成已单独证明的根因。之后显式补齐标准隔离环境，并以原 Docker info 和 daemon ID 的实际通过为准。
- 后续 crash 业务路径已完成，严格清理检查拒绝两个遗留空 Attachment 目录。健康时记录精确对象后才补充清理规则。

失败的 `/run` 目录若在后续 WSL 调用中已经缺席，只记 observedAbsent、清理归属 unknown；不补写“由助手清理”。

## 本轮未证明的内容

旧 110 全栈没有运行，旧 stopped 是用真实原 Journal 建立的合成前置状态；数据库卷是本次随机新卷。根维护租约与完整 writer 静止 guard 在组合夹具中仍是明确的合成授权接口。真实生产 unit 字节、当前所有 timer/service、原全栈受控停止、跨进程维护 intent、业务历史数据保持与加密凭据链均未据此通过。

因此这里只能称“本地真实 manager 与双 DB 组合路径通过”。`writerQuiescenceVerified`、`productionUnitAuthentication`、`realRootDeploymentLease`、`fullProductionSystemdIntegrationVerified`、`deploymentReady` 保持 false；不将之前局部 manager 或 DB 测试与此混加为服务器验收。

同工作目录的 `unit-control.py` 是未完成实测的 A 草稿，只通过独立 token 控制流检查，不在本轮正式复制清单中。runtime mask 的同 boot 有效性、`/etc` 本地 unit 优先级、实际关联 writer 的抑制策略及恢复仍需后续设计与认证；本轮不安装该草稿。

设计参考：[systemd RootDirectory/BindPaths/凭据与私有挂载](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html)、[Docker 官方 dial-stdio 实现](https://github.com/docker/cli/blob/v29.1.3/cli/command/system/dial_stdio.go)。当前官方文档版本与实测 WSL systemd 259.5 分开记录，不以文档代替实测。

遵守 [经验教训与规则 R3](../../docs/handoff/经验教训与规则.md)：服务器命令由用户执行。此测试没有服务器连接或激活命令，也没有 APP 构建。
