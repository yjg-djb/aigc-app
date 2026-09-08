# A 服务器候选交付

2026-09-08，北京时间。A 线两项有界开发完成：EA 密文接收/无覆盖安装，以及隔离 Linux 中真实 systemd 加密激活和非 root 交接。所有材料均为现场生成的合成材料；未访问目标服务器、旧 staging、真实密钥、AI、支付或 Docker。

## 基线、提交与文件

- 基线：`7a21b06e24d26fb61262aaaec666c3410d1ad8fa`；本线分支 `codex/parallel-a-20260908`。
- 第一阶段：`6d897cb`，新增 `ops/mobile-candidate/linux-receive.py`、`tests/ops/test_mobile_candidate_linux_receive.py`、`tests/ops/run_mobile_candidate_receive_tests.py`。总控已将该阶段集成为 `37ab81bda87f1a0317c12153fbc3acb2925cb7ae`，不要重复合并。
- 第二阶段：`76b09bb`，新增 `ops/mobile-candidate/linux-activation.py`、`tests/ops/test_mobile_candidate_linux_activation.py`、`tests/ops/verify_mobile_candidate_encrypted_activation.py`；补第一阶段的完整外层 CLI 和安装写入故障验证。
- 最后为本文件的独立文档提交。总控应依次接收 `76b09bb` 和文档提交；不重写既有提交、不合并其他开发线。

读取了总计划、AGENTS、四份移动架构/原生治理文件、EA 文档、ops README 及相关既有运行模块。未修改既有 EA、DN/DO、runtime、unit 渲染器、DW/DL 归档、runtime-public、公共 contracts/config/依赖锁。

初始化首轮因 Git worktree 元数据权限失败，获沙箱提升后切分支成功；随后遇到 core.autocrlf 原字节断言失败，未复制任何 WIP。总控修复 bootstrap 后按原命令续接成功，未 reset/清理或改 Git 配置。50 项历史 WIP 的字节数、SHA256 和原有 18 modified＋32 untracked 状态再次核对一致，未暂存或提交。测试来源仍是有冻结 WIP 的工作树，不是新的干净发布包。

## 第一阶段行为与接口

`linux-receive.py` 默认预览无输入、无系统写入。明确 `--install <executionId> <independentAuthorityPin> <independentBundleSha256>`，通过非 TTY stdin 接收原始 EA JSON，最大 65535 字节，15 秒内要求 EOF。摘要须来自独立可信交接回执，对**原始输入全部字节（含末尾换行）**计算，不能现场信任包内自报值。该新增独立参数不改 EA 原输出格式。

目标仍为 Linux/root/`ido-staging-app-01`。父进程进入私有 mount/net 子进程，沿用 EA 只读 host-key 挂载、逐级 fd guard、固定命令、内存输入输出、超时/进程组清理与进程保护。既有 host key 不读取到 Python、不生成、不替换、不删除。

接收首先严格检查 schema、重复/额外字段、执行 ID、独立 pin/原包摘要、两份 canonical Base64 和大小、单 CA 的 DER 摘要及 EA 状态字段。随后**实际按 runtime/tls 名称认证回解**，调用原 DN/DO 验证器检查内层执行 ID、四密码独立性、TLS key/chain/精确 SAN/有效期和 CA。解密后的公开 CA 必须与包外声明逐字节一致，原 tlsReport 的稳定字段必须与新实际握手报告一致；原验证时间必须有时区且在证书生效后、不在未来。原报告的布尔声明不作为目标已验收证据；未验证源主机转储/交换策略。

固定安装映射与既有 unit/nginx 草案一致：

| 文件 | 归属与权限 |
| --- | --- |
| `/etc/ido-mobile-candidate-v1/runtime.cred` | root:root、0400、单链接；目录0700 |
| `/etc/ido-mobile-candidate-v1/tls.cred` | root:root、0400、单链接 |
| `/etc/ido-mobile-candidate-v1/receipt.json` | root:root、0400；仅 ID/pin/原包摘要和未部署状态 |
| `/etc/nginx/ido-mobile-candidate/authority.pem` | root:root、0444；目录0755 |

两处父目录须已存在、逐级 root:root 且无 group/other 写权限，不跟随链接；任何已有最终目录（含空目录、链接或旧中断残留）拒绝。新随机目录内 O_EXCL 创建、fsync 文件和目录后，用 `renameat2(RENAME_NOREPLACE)` 先发布公开 CA，最后发布包含完整两份密文与回执的凭据目录，再 fsync 父目录。不安装或启动任何 unit，不修改 nginx 配置。

### 中断及失败残留的处置

跨 `/etc` 和 `/etc/nginx` 没有全局原子事务。**完整凭据目录的发布是提交点**：

- 提交前可控失败：通过保留目录 fd、inode 和文件集合检查，只回收本次新建内容；绝不删除或覆盖原有最终目录。遭遇外部替换则拒绝回收，不猜测归属。
- 硬杀/断电可能留下 `.ido-receive-*` 暂存目录，或只剩已发布的公开 CA；此时没有可供 unit 使用的半份凭据目录，也没有服务启动。下次安装会拒绝已有 CA，**不能自动重试覆盖或删除目录**。
- 凭据目录已发布后发生 fsync/后置检查失败：保留完整 CA＋两份密文＋回执，返回失败，绝不把未确认持久化称为成功。CLI 父子输出链路失败也不能推断安装未发生。
- 残留必须由总控/目标操作者先只读核对执行 ID、独立原包 SHA/CA pin、两处文件字节、root 权限和服务状态，明确归属及恢复动作后再处理；本模块不提供自动清理/接管/覆盖恢复命令。真实断电持久性、跨文件系统恢复和旧凭据轮换仍未验。

## 第二阶段行为与实际证据

`linux-activation.py --render <executionId> <pin>` 只输出有界诊断 unit，使用随机执行 ID 对应的独立服务名及既有两条 `LoadCredentialEncrypted` 固定路径。没有自动安装/启用入口。`--probe` 必须由 systemd 以非 root `ecs-user` 在目标 hostname 下运行，要求精确 `CREDENTIALS_DIRECTORY`，通过独立加载的原 DN/DO 模块校验真实 credential 文件，确认不可写、不能打开 host key，输出公开元数据，READY 后最多等待45秒。unit 无重启循环、无 Docker、无公网请求。

非 root 进程必须先写入并核对自身 `coredump_filter=0`，再关闭 dumpable；反序会失去 proc 文件访问权限。该差异已在本轮实际服务中发现并修正，仅在新 probe 内实现，不修改 EA root 加密工具。LimitCORE=0、dumpable关闭、filter=0 均保留；仍不保证对抗特权宿主、寄存器转储或交换区取证。

`tests/ops/verify_mobile_candidate_encrypted_activation.py --run <本工作树/.tmp/全新绝对目录>` 在已有 WSL Ubuntu/systemd 下执行。唯一随机 transient delegated cgroup 是宿主上的唯一临时服务；嵌套 PID1 使用私有 mount/PID/net/UTS/cgroup、tmpfs `/etc`/`run`/`var`/`tmp`、只绑定本次 cgroup、禁止运行宿主 generators，只装载本次最小 units。合成 key 只在 tmpfs 创建并只读绑定，现有宿主 key 仅核对前后 metadata。实际接收器安装后，嵌套 systemd 用两条原始加密指令激活诊断服务；fixture 仅替换运行模块路径、默认依赖和公开输出路径。

最终 systemd **259.5-0ubuntu3** 完成七组实际检查：

1. 两份 `LoadCredentialEncrypted` 成功，UID65534 的合成 ecs-user 使用原 DN/DO 验证器读取；实际文件 root:root 0440，以精确服务用户 ACL 授权。
2. 在服务 mount namespace 中实际切换到无关 UID65533，两份读取均 PermissionError。
3. 停止服务后明文 credential 视图移除。
4. 再次启动重新解密和校验，并正常停止。
5. 错误密文名称使 systemd 以 **243/EXIT_CREDENTIALS** 失败，在 ExecStart 前拒绝。
6. 缺少第二份密文同样以243拒绝启动。
7. 私有合成 host-key 只读且 metadata 不变；真实宿主 key metadata 也未变。

最终报告：本线 `.tmp/a-activation-4/report.json`，SHA256 `0e66168cec5f9f7f2b94231e85902e43fc6167c84eaff1e1b8ea95e2859215d6`。包含实际运行源码 SHA256、公开非 root/权限/进程保护字段、outerExitCode=0、cleanupVerified=true、target255Verified=false、remoteExecuted=false、deploymentReady=false。临时外层服务 `ido-a-activation-22ff6bb3cf53f8d2c87eb105b9aa634c.service` 已移除。最终 stdout/stderr 捕获均为空，无秘密输出。

首轮 `.tmp/a-activation-1` 为 WSL 新 cgroup2 挂载不支持的失败；第二轮 `.tmp/a-activation-2` 为非 root proc 保护顺序失败（当时嵌套退出路径也需修正，已只停止本轮唯一外层服务）；第三轮 `.tmp/a-activation-3` 为七组初次通过；第四轮加入源码摘要、退出码和243证据后通过。各轮报告保留，不把失败覆盖为成功。

补充验证：接收专项最终 **16项通过、0跳过**，包含完整 `--install` 父进程→unshare→私有子进程→实际回解→安装→公开回执链路；故障注入明确作用于安装 authority.pem 的实际 write，而不是提前在加解密 memfd 失败。activation CLI 三项边界测试通过。明确文件 diff 检查和50项冻结 WIP SHA/状态核对通过。未重复全量根套件，交总控集成后统一回归。

## 待验与集成影响

目标 **systemd255** 无访问权限，未执行；259证明现有本机版本的真实行为，不推出255已通过。诊断 unit 不是完整五服务监督器验收；目标默认 Linux Docker socket、nginx 接入、实际 CA/材料提供与轮换、host-key 独立恢复、机器重启、异地恢复、持久化断电和真实主 App 双平台设备验收仍待完成。

当前 DW 固定包没有本轮新模块，禁止手改旧包或 runtime-public。总控后续应另组装并审定新包及源码摘要，审查目标执行 ID、独立 CA/原包摘要来源和真实主机执行前置，再决定接收/诊断 unit 的目标安装。公共运行模块、API/schema、依赖与移动端接口没有变更提案。

systemd 的加密交接概念参照[官方凭据文档](https://systemd.io/CREDENTIALS/)；本页通过结论以实际259报告为准，不用当前文档代替目标255验证。

## 总控复审补修：内部入口隔离守卫

总控指出原测试 runner 的 `--controller` 依赖正常 `--run` 调用链：root 误直接调用内部入口，可能在宿主执行 systemctl，包括 finally 中的 manager 退出。此项已单独修复，不改生产模块或已有服务。

`controller_guard()` 现在位于任何 fixture/service 装载及 try/finally **之前**，并在 controller 的每个外部命令（包括 finally 的退出命令）前再次执行。守卫要求：本轮格式正确且与标记相同的 label/output；沿 fd/nofollow 打开的 root:root、0400、单链接、有界只读 `/run/ido-a-activation-owner.json`；当前进程和 PID1 的 pid/mnt/net/uts/cgroup 身份等于本轮预先记录且逐项不同于宿主；PID1 的启动时间与 executable 精确匹配；PID1/当前进程处于指定 init.scope/controller cgroup；四个明确 tmpfs 挂载身份以及本轮 delegated cgroup 的挂载、device/inode 精确匹配；公开 fixture 原字节摘要匹配。标记只在新私有 tmpfs 中 O_EXCL 创建，记录实际本轮 namespace 与 cgroup 身份，不能通过传入旧输出目录或复制宿主 namespace 信息取得调用资格。`--inside` 也改用不可被 `python -O` 移除的前置守卫，直接宿主调用在任何命令前拒绝。

新增 `tests/ops/test_mobile_candidate_activation_isolation.py`：**5项实际 Linux root 负测通过、无跳过**。覆盖非隔离 controller、直接 inside、无效 label、其他轮 label、复制宿主 namespace 的假标记；每项都确认 command 零调用，controller 负测还确认服务模块未加载。

修复后的七组隔离 systemd259 检查全部复验通过。最新有效报告为本线 `.tmp/a-activation-6/report.json`，SHA256 **`78698bd644095e07416fe586cf23c9512a9d9bfbb2811bb6e7aa4b2ec2d20f71`**；runner 实际源码 SHA256 `4673831923c62324566ad52bd2a2db11635ab6b99529219ab5bd0f2e50c6d091`。outerExitCode=0、cleanupVerified=true、hostKeyUnchanged=true；本轮唯一临时单元 `ido-a-activation-93efddcbef42463cd4da9dd46f474f85.service` 已清理。第五轮为首次带controller守卫的通过报告，第六轮补 inside 前置守卫后通过；此前所有报告继续保留，前文第四轮报告作为修复前历史证据。目标255和真实部署未验边界不变。
