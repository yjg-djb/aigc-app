# 6.3-DV 常驻Linux入口与systemd生命周期

2026-09-08，北京时间。承接[DU归属记录与进程退出恢复](./IDO消费者移动端-6.3-DULinux归属记录与进程退出恢复-2026-09-08.md)，本批把凭据、持锁恢复、五服务监督、健康巡检和退出信号装配为常驻入口，并提供两份可审查的systemd配置。

## 运行行为

`linux-runner.py`默认只预览。显式运行前校验Linux、目标主机`ido-staging-app-01`、真实用户`ecs-user`、执行ID和CA摘要。运行库先持有DU唯一锁，处理遗留资源，再读取密码、TLS和公开挂载输入；拿不到锁或恢复未确认时不会启动，也不会宣称资源已停止。

五服务就绪后才发送`READY=1`。每10秒调用实际健康检查，通过后发送`WATCHDOG=1`；健康失败进入入口优先的停止流程。SIGTERM/SIGINT设定退出标志，启动过程在已有检查点取消，最终发送`STOPPING=1`并清理服务、私有材料和锁。真实故障与同时到来的退出信号不会被合并成成功；只接受监督器明确记录的取消结果。

Docker健康检查调用共享45秒预算；每次停止或跨进程恢复共享180秒预算，耗尽后不再发起新Docker调用。超时、命令失败和未确认归属保留失败状态。文件系统调用仍受宿主内核行为影响，进程级最终边界由systemd超时和强杀提供，不能把每个文件操作都声明为硬实时。

`linux-service.py`只渲染，不安装、启用或启动服务：

- 主单元`ido-mobile-candidate-v1.service`使用非root用户、notify、加密凭据固定路径和有次数限制的失败重启；无进程内自动重试。
- 独立恢复单元不加载任何凭据，在主服务前及失败后核对遗留资源；主服务另有`ExecStopPost`恢复。恢复单元不自动重启，每次操作有锁和总预算，并关闭默认启动频率限制，防止它先于主服务的重试上限拒绝必要清理。
- 主进程启动超时600秒、停止240秒、watchdog300秒；恢复启动240秒。运行目录、日志、权限及地址族限制写入配置。
- 固定状态目录须单独提供为运行账号拥有的0700目录。配置不使用`StateDirectory=`自动修复所有者，以免覆盖DU应当拒绝的权限异常。

systemd会在应用执行前设置凭据；因此凭据装载失败时，应用本身无法承担清理。上述独立恢复单元解决这一入口缺口。[systemd凭据说明](https://systemd.io/CREDENTIALS/)及[v255执行顺序源码](https://raw.githubusercontent.com/systemd/systemd/v255/src/core/exec-invoke.c)支持该设计。`StateDirectory=`对既有目录所有者的处理见[v255配置文档](https://raw.githubusercontent.com/systemd/systemd/v255/man/systemd.exec.xml)。

## 实际验证暴露并修复的问题

本机systemd向非root进程提供的凭据实际由root拥有，权限显示0440；它通过ACL只向指定用户授予读取权限。旧读取器仅接受0400/0600，实际启动因此在runtime-input阶段失败。

本批增加严格ACL校验：仅接受root所有、0440、单普通文件，以及五个精确ACL条目——root只读、当前运行用户只读、所属组无权限、mask只读、其他用户无权限。没有ACL的普通组可读文件、额外用户、错误用户、组可读、可写或损坏结构均拒绝；仍通过已打开的文件描述符读取并复核身份/ctime，未扩大到任意0440文件。[systemd v255凭据ACL实现](https://raw.githubusercontent.com/systemd/systemd/v255/src/core/exec-credential.c) · [Linux ACL二进制格式](https://raw.githubusercontent.com/torvalds/linux/master/include/uapi/linux/posix_acl_xattr.h)。

缺少凭据的实际失败测试还发现：恢复单元默认启动频率限制可能先耗尽，导致主服务停留在等待重启队列。修正后，恢复继续执行，主服务在自己的三次启动限制处结束，未启动新的业务进程。

## 本次证据

| 范围 | 最终结果 |
| --- | --- |
| Linux完整运维回归 | 187项通过，无跳过；本批新增25项，既有162项重新验证 |
| Windows入口与凭据两套专项 | 共43项，30通过，13项Linux专属测试跳过 |
| 本机实际systemd259 | 6组通过，执行ID`b3405945ba9046a1bed493a889f53218`，错误为空、临时单元清理确认 |
| 原始加密凭据unit语法 | systemd-analyze解析通过；未安装原始目标单元 |
| 实际Docker最终源文件复验 | 9组通过，执行ID`67ae3a34594a49e3a5eb0121fa69ed19`，错误为空、清理确认，原有四个停止容器保留 |
| 仓库检查 | 架构、移动端规约、gateway runtime lock均通过；未重复应用和移动完整套件 |

systemd验证使用本机三个随机临时单元、非root UID65534，以及真实Linux凭据读取/TLS验证/journal锁。六组覆盖凭据交接与ready、实际巡检、SIGKILL后新PID与独立恢复、SIGTERM退出、缺少凭据时阻止启动且恢复仍可运行、私有挂载命名空间内host-key加解密及错误名称/篡改拒绝。临时单元结束后精确停止和删除，宿主没有新建凭据主密钥。

这份服务验证以测试会话替代Docker，凭据由内存经限制调用方的Unix socket交给systemd `LoadCredential=`；加解密在另一私有命名空间进行。原始`LoadCredentialEncrypted=`配置仅完成语法检查，不能据此宣称完整加密激活已通过。目标服务器为systemd255，本机259的结果不能直接作为目标版本验收；没有重启宿主或远端。

Linux文件/锁验证使用私有mount/net namespace和tmpfs；实际Docker仍由Windows进程驱动Linux引擎，并使用明确标注的公开文件/状态测试适配器。两组证据不冒充同一Linux进程通过默认Docker Unix socket的端到端验证，也不与systemd组数相加计算产品进度。

逐轮结果、源文件摘要和失败记录保留在`.tmp/verification-6.3-DV/`。首次Docker九组行为虽通过，但验证期间unit源码有变化，末尾摘要审计拒绝收录；以固定最终源码的新一轮成功报告为准。DT历史一轮网络归属拒绝仍未确认根因，严格校验保留。

## 下一项与整体位置

本地运行能力由“有监督库、可跨进程恢复”推进到“常驻入口已装配，systemd生命周期分层实测”。下一项组装包含当前监督器、恢复器及unit渲染器的全新公开运行包，验证独立接收和可审查安装映射，随后继续已定位nginx配置的精确接入准备。旧DQ八文件准备包保持不变，不把它改称已更新部署包。

大规划仍在本人双平台主App工程候选准备：目标Linux完整连接/加密激活、远端镜像接收与入口配置、证书续期归属、异地恢复、持续容量和费用、当前主App双平台Build ID及设备验收均待完成。真实AI、支付、退款与公开发布没有开放。原50项WIP、固定分支、干净候选源码和既有制品保持原样；按授权继续至北京时间8:00，汇总后暂停。
