# A5：systemd 255 隔离实测

基线：`b947d158357d28325a2a6c7a7de0bbd057437550`。工作分支：`codex/parallel-a-round4-20260908`。

本轮目标是补齐实际 systemd 255 运行证据。API 源固定为 `5629a7f37413d1248fc9c884d69d00ea2dcd6250`，镜像固定为 `sha256:771ba7488c5533d63b9c8b5cfcd3cea3488bb2a6b3eda01c82cf49ca7f793c1b`，schema 为 `0102_ai_private_storage_identity_candidate`。未重建镜像，未改生产共享入口。

## 环境与边界

- 现有 WSL Ubuntu 为 26.04 / systemd 259，不能作为 255 的通过证据。
- 新建本次专用 rootfs：`/var/tmp/ido-a5-20260908-7748e62d/rootfs`，使用 Ubuntu 官方固定日期 `noble/20260826/noble-server-cloudimg-amd64-root.tar.xz`。由现有 Ubuntu cloudimage keyring 验证签名，SHA-256 为 `df1146e4f2bc372b193c966b709f1b5e22a5facb27721ad80c5bae254040c380`。
- 实际版本为 `systemd 255 (255.4-1ubuntu8.17)`。Docker 官方域名当前网络失败，改用 Ubuntu 官方签名归档中的固定包，只解压到新 rootfs，不运行包安装脚本。
- Docker `29.1.3-0ubuntu3~24.04.2`，包 SHA-256 `bd5c22d42d4ce3021958b7a8d627701597f61a1a9867ba83fe3c841f04991e3a`；containerd `2.2.1-0ubuntu1~24.04.3`，`459a0184cc631c17eb4a625392f749fa753627b4ddba196919e0666a6206d92a`；runc `1.3.4-0ubuntu1~24.04.1`，`6ddd64ed7ef1693dd95620a2b1148a4187ef4fe0819c3c3049fad9385ecfd5dc`。
- 随机、有时限的 transient unit 委派单独 cgroup，隔离 PID / mount / network / UTS / cgroup namespace。255 为实例 PID 1。Docker 使用独立 Unix socket、`/var/lib/a5-docker`、overlayfs 和 cgroup v2。没有挂载宿主 Docker socket。
- 挂载树先递归 private，并逐项断言无宿主 shared/master 关联，再仅为新 rootfs 建立实例内部 shared 传播。未改变宿主共享传播。
- 小探测先实际运行只读 UID 65534、cap-drop ALL、64 MiB、pids 32 容器并清理，成功后才一次导出、导入现有四镜像。四个导入后的 image ID 均保持原值。
- 合成 host key、TLS 与四个随机密码仅供本次隔离演练。未读取生产凭据、接触 ECS、nginx、provider 或支付服务。

## 实际发现与修复

1. systemd 255 的生成器沙箱要求 rootfs 是独立挂载点；夹具增加私有 self-bind。
2. cgroup v2 不能在有直属进程的节点开启子组控制器；将本次 launcher / console 进程放到专用子组，PID 1 移到委派根之后才创建 cgroup namespace。
3. 密文绑定机器身份；本次 rootfs 的 machine-id 在重启间保持固定。
4. 凭据挂载需要传播到 systemd 255 创建的服务沙箱。修正夹具内部传播后，现有 reader 在 UID 1001 下验证通过。实际为 root 所有的 `0440` 文件及仅服务用户可读的 ACL，没有放宽凭据权限。
5. Docker 29.1 把未设置的 IPAM `IPRange` 输出为 `""`；`linux-docker.py` 现在同时接受字段省略与空字符串，继续拒绝非空值、非字符串及其他未知字段。新增拒绝回归用例。
6. 仅 chroot 不足以支持本次嵌套 runc exec：只读探测发现 exec 看到了外层 WSL 文件系统，虽然 Docker cp 能读取正确镜像文件。夹具改为 `pivot_root`，卸载旧根引用后，exec 实际看到 Debian 13 容器、PostgreSQL 固定二进制和容器 PID 1。所有探测命令均为只读；确认该修复后才继续五服务。先前怀疑的健康检查 PATH 问题已排除，没有保留绝对路径改动。
7. 启动容器的瞬时网络检查会看到 `ep-<endpointId>`，尚未对应最终 container ID。监督器在 `created` 阶段复核已创建配置，等待运行身份确定后再检查所有实时网络成员；不采纳 `ep-*` 作为授权成员，也不降低外来成员拒绝策略。新增回归覆盖“未就绪不探测健康”和“运行后仍拒绝外来成员”。

## 实际候选配置

本轮没有沿用历史 DG 的 API pin。隔离生成器 `.tmp/a5/stage.py` 从旧公共模板派生以下明确配置：最终 API image/source/schema 三元组、显式 private-operations 入口、`local-acceptance-only` 合成范围、固定 fixture 摘要。生成模板 canonical SHA-256 为 `af926417ffca4caf76386f4c392e3bd587cb602d3bce1b47e033e49b0286c923`。

合成初始化在 API 启动夹具中按 A4 次序执行 101 → 26 条 legacy fixture → 102 → review sample，重启时仅核验／应用相同迁移。未改镜像内容。原 `linux-runtime-template.json` / runtime-kit-v2 仍是历史版本，不能作为本轮最终候选交付入口；本轮最终证据需同时绑定实际模板、启动夹具及同版 Linux 运行模块。

## 验证记录

- Linux Docker 资源及有界子进程测试：27 项通过；Windows 运行 20 项通过、7 项平台跳过。
- Linux 监督器测试：29 项通过；Windows 运行 25 项通过、4 项平台跳过。
- Linux runner 测试：22 项通过。三组 Linux 测试合计 78 项通过。
- 原始 50 个 WIP 文件的字节数、SHA-256、Git 状态保持一致；未暂存原始 WIP。
- 255 实际加密凭据 → 非 root 读取：通过。
- 五服务启动、重启与退出：**通过**。两轮 service 均达到 active / READY，实际 UID 1001、五个运行容器、API image 771。中间停止后容器及四个网络清空，保留两个已核验数据库卷供第二次启动。两轮均验证无关 UID 65533 不能读取明文凭据。
- 两轮正常停止后明文 credential view 消失。最终夹具销毁两个合成数据库卷，独立 daemon 停止，随机外层单元不存在，宿主看不到 rootfs 挂载；再删除本次合成 host key、密文和测试公钥。仅保留独立 rootfs 的固定依赖／镜像缓存及公共证据。

## 固定交付与复核

- [完整外层报告](A5-evidence/report.json)：SHA-256 `624e72c3e34a5bdd0b6f75cb09270c4e1ee2bddf39a75fccc1125745c3ce1f8c`。
- [两轮监督器成功事件](A5-evidence/successful-supervisor-cycles.json) 与 [最终清理记录](A5-evidence/cleanup.json)。内层库的 `systemdVerified=false` 保持原语义；外层实际 255 启动证据位于完整报告。
- [实际运行源码清单](A5-evidence/source-manifest.json)：SHA-256 `c085d3ac0796f9efdaa76e90afc9a15d77e4c661cb5fa777be87398e71e96375`，逐项固定 30 个文件的长度和 SHA-256。
- [实际公共运行源归档](A5-evidence/verified-public-runtime.zip)：78,783 字节，SHA-256 `fe7d59e8bed3b1aeb0e84f2d6839071f4a4b45b1aa969df5f55e178084a94c4b`。含同版 `runtime/`、本轮 `release/` 及审计用 `rehearsal/` 生成／执行源码，不含 host key、密文、TLS 私钥或实际密码。归档是在完整运行通过后收集的证据，不能替代目标主机验收。

复用时须整体核验上述清单，使用归档内模板及其对应的 `linux-runtime.py`，不能混用历史 runtime-kit-v2 / 0093 模板。`linux-runner.py` 的隔离副本仅增加既有公开监督器报告输出；源码按 UTF-8/LF 规范化归档，清单核验归档字节；功能版本与通过实例绑定。实际 systemd 单元的夹具差异（关闭默认启动依赖、公共日志输出、只读诊断前置程序）见归档 `rehearsal/full.py`；其他凭据、非 root、只读文件系统、恢复与重启配置沿用 `linux-service.py`。

本轮 `aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa` 为本地 fixture ID。协调任务后续指定的远端准备 ID 为 `34bcd68236c945dcaa6c181b1d505867`，对应 `config/mobile-staging-candidate.json` 的 prepared-not-deployed 配置；未来生成须重新绑定该 ID、公开 realm 与真实获批 TLS authority。不能直接复制归档中的 aaaa realm，也不能杜撰 CA 或代理地址。本轮没有验证该远端配置已部署。

本证据为本机 WSL 内的 Ubuntu 24.04 用户空间 / systemd 255 隔离运行，不等同于 ECS 实机验收；内核仍为 WSL2，Docker 版本与现有 Desktop 29.6.2 不同。`remoteExecuted=false`，`deploymentReady=false`。
