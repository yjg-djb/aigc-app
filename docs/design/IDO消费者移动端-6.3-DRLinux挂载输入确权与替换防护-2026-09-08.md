# 6.3-DR Linux挂载输入确权与替换防护

日期：2026-09-08，北京时间。开始监督器执行层，先完成执行前的四个公开挂载文件验证。**本批没有实现或验收完整Docker监督启动；19项实际Linux文件测试通过，容器归属、启动/健康与systemd重启继续待完成。**

## 代码行为

新增 `ops/mobile-candidate/linux-release.py`，从DQ已固化摘要的运行模板重新取得本次执行ID对应的四个文件规范：新remote-edge、API启动器、PG/Keycloak启动器及该执行ID的公开Realm文件。文件名、大小和摘要来自模板及确定性Realm生成，不接受任意路径或调用者指定文件清单。

只沿 `/srv/ido/mobile-candidate-v1/release/<执行ID>`逐层打开目录。Linux使用dir_fd、O_NOFOLLOW、O_DIRECTORY及O_CLOEXEC；每层必须是root或当前有效用户所有，禁止组/其他用户写入。文件必须为单硬链接的普通文件，禁止组/其他用户写，先验大小不超过32KiB，再在读取中限制大小并核对SHA256；O_NONBLOCK避免FIFO等特殊文件等待。

同一个验证对象保留从根目录开始的目录句柄及四文件句柄。初次读取前后核对设备/inode、所有者、权限、链接数、大小、mtime/ctime和当前目录条目；`recheck()`供启动流程再次检查目录/文件是否被替换或修改。关闭后不能再使用，报告返回独立副本。成功/失败及重复关闭均有实际句柄释放测试。

该模块只确认四个宿主公开挂载输入，没有读凭据、其他同目录文件或Docker。它不是整个准备包验证器，也不能证明Docker最后实际挂载的是这些字节。后续执行层仍须把文件复核与实际容器Mounts、镜像、命令/环境和启动绑定，并核对容器内文件；同账号及root/Docker管理员仍在信任边界内，不声称消除所有跨进程路径竞态。底层文件系统元数据I/O仍受宿主状态影响。

默认CLI无访问预览。`--check <执行ID> <代理IPv4> <CA摘要>`在模板和`/srv`读取之前，先检查参数及Linux真实主机`ido-staging-app-01`、实际用户`ecs-user`。仅输出公开文件名/大小/摘要和状态；未知错误使用固定错误码，所有报告保持`deploymentReady=false`、`dockerMountedFilesVerified=false`。

## 实际验证

Windows4项调用合同通过，15项Linux文件测试明确跳过。已有Ubuntu实际执行全部19项、无跳过：

- 默认预览不访问、调用/参数提前拒绝、本机真实CLI目标拒绝、非Linux库调用拒绝。
- 四个实际文件成功核验与重复复核、错误内容/长度/缺失文件拒绝。
- 软链接、硬链接、FIFO、文件/父目录可写、错误所有者拒绝。
- 读取中的替换、验证后的同字节换文件、换目录、权限变更及同inode重写拒绝。
- 额外文件不读取、报告修改不影响内部证据、成功/失败无文件句柄泄漏、关闭后拒绝复用。

Linux测试只在新的挂载和网络命名空间中运行，把子进程`/srv`挂载为8MiB私有tmpfs，然后从DQ公开准备包复制合成测试文件。UID变更、权限、链接和替换都仅发生在此测试挂载；宿主`/srv`没有改动，命名空间退出释放整个挂载。脚本在执行前检查不同mount namespace和实际tmpfs，避免在普通主机目录执行破坏性负例。

最终证据在 `.tmp/verification-6.3-DR/verification.json`及Windows/Linux stdout/stderr日志，隔离执行辅助脚本为 `.tmp/handoff-6.3-receive/verify-dr-release-wsl.sh`。没有安装依赖、启动Docker资源或重新执行此前根/移动/PG全量测试；本批Python测试单独记录。

## 本机Linux/Docker条件

只读检查确认现有Ubuntu为Python3.14.4、主机`LAPTOP-5PVMRFQJ`；该发行版没有PATH中的Docker客户端，`/var/run/docker.sock`及检查的Docker Desktop共享socket均不存在。Windows Docker Desktop仍可供既有本地容器验收使用，不能把Ubuntu缺少集成解释为云服务器Docker故障。

第一次只读检查的自动审批审核超时，命令未执行；按工具允许重试一次后成功。没有尚未处理的审批拒绝，也没有更改Docker Desktop/WSL集成、安装客户端、创建socket转发或重试已失败的云端浏览器连接。完整Linux监督器与Docker联测需要可用的Linux引擎连接，后续代码/合同开发继续进行；[Docker官方WSL集成说明](https://docs.docker.com/desktop/features/wsl/)给出了该本机条件。

## 进度与下一项

| 执行准备部分 | 当前状态 |
| --- | --- |
| 启动密码、TLS校验 | DN/DO已本地Linux验证 |
| 固定域名代理 | DP实际本机HTTPS与原真实身份/双库兼容通过 |
| 固定运行计划与公开准备包 | DQ已完成；计划自身不授予部署，代理实际IP仍需确权 |
| 公开挂载文件 | DR完成目录/文件权限、摘要及替换复核；实际Docker挂载尚未验收 |
| Docker执行层 | 接下来验证精确资源归属、命令/环境/网络/卷，再接启动次序、stdin、健康等待与失败关闭 |
| systemd、nginx、实际远端 | 解密及故障/服务/主机重启、精确站点配置/信任、远端导入/部署仍待完成 |

原50WIP、固定分支、DF源码、DL镜像、DO/DP/DQ已验收代码及DJ/DQ公开制品保持原样。主App双平台Build ID/设备、真实AI/收款/退款、原生和发布门禁仍未通过。大规划继续处于工程候选准备；按照最新指示自动接续至今天北京时间8:00，汇总后暂停等待指示。
