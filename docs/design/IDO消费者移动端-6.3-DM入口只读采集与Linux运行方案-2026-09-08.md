# 6.3-DM 入口只读采集与 Linux 运行方案

日期：2026-09-08，北京时间。承接 [DL 镜像交付](./IDO消费者移动端-6.3-DL固定镜像离线交付与接收校验-2026-09-07.md)。

**已收到用户在目标主机执行的入口/存储元数据回执，采集无错误；实际虚拟主机路由、镜像导入和部署仍待验收。** 下方保留准备阶段记录，最新结果见本节。

## 00:25 实际回执

用户截图中的最终 JSON 为 `metadata-collected-review-required`、`collectionErrors=[]`，起止时间为北京时间2026-09-08 00:25:17.777780至00:25:17.938032。上方 `collection-failed` 字样属于终端回显的脚本文本，不是本次最终结果。原图及人工逐字段转录在 `.tmp/verification-6.3-DM-receipt/`；截图 SHA256 为 `5fe6c80b90590d3deeb20cdbdf2058e4eb0ffb01720008a916ab410c64caeb60`。证据来自用户实际执行，不冒充代理成功接入SSH。

| 核对项目 | 实际结果与下一步 |
| --- | --- |
| 目标 | `ido-staging-app-01` / `ecs-user` 匹配 |
| 监听 | IPv4/IPv6的80、443已监听；18443未出现。进程归属均 unavailable，不能只据服务active断言443所有者 |
| Docker | 29.1.3，overlayfs，报告 `io.containerd.snapshotter.v1`；未发现采集范围内的相关运行中入口容器。镜像尚未导入 |
| 服务管理 | PID 1为systemd，版本255（255.4-1ubuntu8.17）；nginx/docker/containerd均loaded、active、running |
| nginx配置位置 | `conf.d`为空；`sites-enabled/default`和`sites-enabled/ido-staging`分别指向同名`sites-available`文件。下一次仅针对这些已定位文件核对域名、include/匹配顺序、候选路由和证书配置 |
| 续期 | certbot.timer为loaded、active、waiting；不能据此证明该域名最近续期成功或相关hook正确 |
| 文件系统 | `/srv/ido`、`/var/lib/docker`及探测的`/var/lib/containerd`均device64771，约剩67.73 GiB；只计算一份容量，实际containerd数据根仍未确认 |
| 候选目录 | `/srv/ido/mobile-candidate-v1`不存在 |

这份回执补齐元数据阶段，不再索要同一采集结果。当前主App和远端部署门禁不变；后续Linux启动工作见[DN凭据输入边界](./IDO消费者移动端-6.3-DNLinux启动凭据输入与文件边界-2026-09-08.md)。

## 当前结果与自动接续

用户已进一步指定截止为2026-09-08北京时间8:00。调度器每个任务仅允许一个启用的heartbeat，因此最终合并为 `ido-8`“IDO持续开发至早8点汇总”：每小时整点/半点接续，8:00的调度汇总小阶段/大规划、验证、剩余事项与协助清单，暂停自身并等待指示。旧`ido`保持暂停，不能再同时启用。旧9:00/17:30截止不适用。电脑与应用须保持运行才能访问本地项目；错过时在首次补跑汇总，不冒充准时执行。[官方调度说明](https://learn.chatgpt.com/docs/automations?surface=app)。

本次重试：用户当前 Workbench 标签页属于另一任务；独立创建了本任务标签页，但读取仍超时。没有抢占原标签页，没有成功向终端发送命令。新页可能仍显示“欢迎 - Aliyun Workbench”，不能计为已登录 SSH。

| 远端准备小阶段 | 本次进展 | 尚缺的实际证据 |
| --- | --- | --- |
| 服务器规格/基础负载 | DK 已初评；沿用用户截图与 23:09 快照 | 部署前新鲜快照、向前采集的持续内存/磁盘占用 |
| 四镜像二进制交付 | DL 已完成本地制品/接收；本次保持原样 | 远端归档核验、实际导入与四原始 ID/平台核对 |
| 现有入口与存储 | DM采集器12项测试通过；用户00:25实际元数据回执无错误 | 实际虚拟主机配置/监听归属、containerd数据根和远端镜像接收 |
| Linux 密钥与重启 | 明确凭据来源、启动责任、失败行为与验收顺序 | 监督器实现、目标 systemd 能力及真实重启/恢复验证 |
| 独立远端运行 | 等待入口、密钥、备份、容量与具体操作范围收口 | 当前未创建环境 |
| 当前主 App 双平台 | 尚无当前包的 Build ID/设备通过记录 | 原生准入、构建/安装/业务流程 |

## 只读采集包

源文件：`ops/mobile-candidate/inspect-ingress.py`，仅 Python 标准库。默认预览，显式 `--collect` 才采集；必须先匹配 Linux、主机 `ido-staging-app-01`、有效用户 `ecs-user`，root 或其他用户不绕过检查。

可直接粘贴的命令：`.tmp/verification-6.3-DM/remote-ingress-readonly.txt`。把文件全文一次粘贴到该实例已有的 `ecs-user` Workbench 终端执行，返回最后一行 JSON 文本即可。通过 Python stdin 执行，不需要上传脚本、安装插件、sudo 或写服务器文件。输出包含内部端口及配置位置，仅用于本任务，不贴到公共问题单。

采集范围：

- `ss` 只读 80/443/18443 TCP 监听及可见进程名/PID；无权限看归属时明确 `unavailable`。
- Docker 固定本机 Unix socket，仅投影存储驱动/根路径/版本、运行中容器端口与网络模式；仅对相关发布端口或 host 网络容器读取挂载位置，不读 Env/Cmd/标签或文件内容。host 网络表示待核对，不能据此确定它拥有 443。
- systemd 版本、PID 1 名称，以及固定 nginx/caddy/haproxy/docker/containerd/certbot.timer 的装载/活动状态和 unit 路径。服务 active 不证明域名由它承接；无 certbot.timer 不证明不存在其他续期方式。
- nginx/Caddy/Haproxy 常用配置位置及候选目录的存在性、权限和所有者。nginx 配置目录最多浅列 32 项；符号链接只记目标、不跟随读取。不运行 `nginx -T`，不读配置正文、证书或私钥。
- `/srv/ido`、Docker 报告根路径、默认 `/var/lib/containerd` 的余量和设备号。后者只是默认位置探测，`actualContainerdRootVerified=false`；真实 containerd 数据根仍须确认，同设备号空间不重复相加。

每条子命令最多 8 秒，子命令序列共享 75 秒截止；stdout 读取中限制 64 KiB，最多 64 个运行中容器。文件系统元数据访问仍受主机 I/O 状态影响。错误只记录字段名，对应值为 null，不打印原始 stderr。返回 0 为元数据取得、1 为部分采集、2 为目标/调用不匹配；所有结果均保持部署门禁关闭。

Docker 字段依据官方 [info 与存储驱动说明](https://docs.docker.com/reference/cli/docker/system/info/)。`driver-type=io.containerd.snapshotter.v1` 仅记录实现信号，不替代目标引擎实际导入。传统存储若不能保留原始索引/平台 ID，先做兼容验证，不改成 tag 或更改四固定摘要绕过。

收到回执后依据实际进程/unit/挂载定位 `staging.fcztcx.com` 配置，再限范围核对 `server_name`、`listen`、include 顺序、upstream、候选路径、证书路径及续期归属。之后给出 `/mobile-candidate/app-api` 和 `/mobile-candidate/auth` 的精确差异，当前不生成覆盖原站点的配置。

## 已继续推进的 Linux 凭据与重启设计

已检查 `service-start.sh`：PG/Keycloak 启动必须从 stdin 接收固定格式凭据。Docker 自动重启不会重新提供输入，DJ 的 Windows CurrentUser DPAPI 也不能直接搬到 Linux。因此需要持续运行的监督器重新注入和检查健康，再恢复候选访问。

拟使用目标已有的 systemd credential 能力，实际版本由采集确认。服务激活时获取凭据，监督器从系统管理的受限目录限量读取，再经 stdin 分发；明文不写入 unit、Compose、命令参数或 Docker Config.Env。[systemd 凭据机制](https://systemd.io/CREDENTIALS/)支持服务启动时解密并将凭据作为受限文件提供。该方案尚未在目标验证。

| 对象/行为 | 拟定方案与验收条件 |
| --- | --- |
| 服务归属 | 单一 `ido-mobile-candidate-v1.service` 监督器，以已授权且有 Docker 访问的账号运行；只管理本项目的精确名称/标签/ID，不擅自加组或增加 sudo 权限 |
| 启动凭据 | 候选 `LoadCredentialEncrypted=runtime:/etc/ido-mobile-candidate-v1/runtime.cred`，当前未创建。先验证目标能力、输入 schema/尺寸、双库身份及 TLS，再创建/启动；失败不生成替代密码 |
| 容器重启 | 不依赖无输入的 Docker restart；监督器检测退出，关闭候选访问，重新附加 stdin 启动并等权威 readiness。实际验证服务、Docker 和主机重启，原双库数据保留，不接管不匹配容器 |
| 入口与 TLS | 仅 `127.0.0.1:18443` 接现有 443；宿主代理验证后端证书/名称/信任链，不关闭证书校验；实际公有证书及续期责任明确 |
| 密钥缺失/损坏 | 启动失败、候选入口不可用、有限错误码；不重建数据库或重置密码。错误/缺失/截断输入负例与恢复步骤须通过 |
| 主机损毁恢复 | 本机 credential 所依赖的 host key 不是独立异地恢复方案；独立保存恢复资料并与双库加密备份分离，明确位置/责任人/保留/费用，再到另一环境取回恢复 |

这是实现约束和可审提案，未安装 unit、未验证重启。下一项可独立开发监督器的凭据输入与生命周期合同；回执到达后再绑定实际入口、存储和系统能力。创建前汇总目录、服务、网络、双库、密钥、备份及费用的最终范围。

## 本次验证与保护

12 项 Python 测试通过：先验主机/实际用户拒绝、预览无访问、监听未知/IPv6、端口筛选和 host 网络待核对、字段过滤、配置不读取、符号链接不跟随、部分失败/null、错误不泄漏、完整元数据仍关闭门禁、超时前拒绝启动。Windows 实际 CLI 预览和 `--collect` 主机拒绝通过，不能作为 Linux 远端证据。

本机 Docker 29.6.2 的存储格式及 4 个既有容器端口/挂载投影通过。没有运行中容器，因此用已停止容器验证模板，没有创建/启动/清理资源。Linux 的 `ss`、systemd 和选择器读取子进程 stdout 仍待目标验证。

证据位于 `.tmp/verification-6.3-DM/`：测试日志、CLI 预览/拒绝、本地 Docker 投影、采集命令与 SHA 清单。主程序、依赖、移动配置和 DL 镜像包不变；提交前后复核原 50 WIP 字节/Git 状态、固定分支及 DF 干净副本。本次不重复记入根/移动测试总数，未重跑此前全量检查。

大规划仍在工程候选准备：9/12 可行性检查、9/18 工程候选及 9/21–25 风险窗口是条件目标。原生复核最早 9/8 18:09；当前主 App 构建/设备、真实 AI/交易和发布仍未通过，不改变旧 staging/CB03。
