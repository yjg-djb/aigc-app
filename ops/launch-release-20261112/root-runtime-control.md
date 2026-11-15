# 0149真实root控制通道接线（2026-11-15）

本阶段把此前的root签发/manager回调替身替换成真实Linux控制适配器，接到既有`release_activation.handoff_runtime()`。本机真实systemd、UID1000进程、原root部署锁及Unix socket已经联调；应用候选仍为`5b8f22741c25ff07b4ed0a75aa5667d47695ba01`。C完整执行包、D整包演练尚未完成，未改服务器。

后续接线更新：同一通道的封存托管入口、SIGKILL/watchdog退出收尾与正常交接后放锁已完成本地验证，见[托管生命周期](runtime-guardian.md)。本文件保留上一阶段原始范围，生产整包仍未完成。

## 实现与安全边界

root控制器的运行目录、原unit摘要和发布来源由受信封存加载器提供，不能由socket请求选择。控制器要求原`deployment_lease._Lease`持续持有，并反复调用来源认证；每项变更先在root私有目录持久写入一次性attempt。Unix SOCK_SEQPACKET有界协议采用SO_PEERCRED及实际systemd MainPID核对，只接受原UID/GID1000主进程；进一步绑定boot ID、启动ticks与InvocationID。相同UID的其他进程在准备前后都不能冒用，也不能借失败请求关闭正常入口。

准备交接先核对原维护时限、原unit及UID1000验收文件，再在`/run/systemd/system/<选定unit>.d/zzzz-0149-runtime-handoff.conf`创建全新的root临时覆盖文件，仅设RuntimeMaxSec=infinity，并执行daemon-reload。目录或文件已存在即拒绝，不覆盖既有配置。实际读回必须仍是同一PID/InvocationID，Type、NotifyAccess、watchdog、Restart=no等不变，DropInPaths只能增加这一文件。结果未知保留attempt和现场，不自动重派或反向恢复。

不再使用set-property修改运行时限：真实systemd明确返回Cannot set property RuntimeMaxUSec。依据[systemd v259服务实现](https://github.com/systemd/systemd/blob/v259/src/core/service.c)，reload后的coldplug会按当前配置重设服务定时器；本阶段还用真实短时限验证了实际行为，未仅依赖属性读回。daemon-reload重新加载manager配置，不重启选定服务；同机其他unit若有尚未加载的改动也可能被加载，因此最终宿主入口须认证并排除未选定的配置漂移，当前测试不替它提供生产证明。

root核对完整验收摘要、当前phase/state及非root交接意图后，才创建0444交接文件并读回。文件绑定本次进程、manager和发布材料，只授权同进程运行，不授权重启/冷启动。临时覆盖与公开文件明确设置权限，实际UMask=0077下也可被非root读取，私有维护记录保持私有。关闭入口的路径不依赖仍有效的发布租约；授权失效、重复请求、转换回执或交接回执不确定时，关闭入口并调用原停止接口。

库本身不提供服务器CLI。root守护进程被SIGKILL后的入口关闭/授权撤销、进程寿命管理与完整封存加载器仍未接入，不能把库的正常关闭当作这些故障恢复已验证。实际生产认证不能用`lambda: True`代替。本轮测试的业务验收/六服务资源清单是显式合成数据；测试owner.stop也只验证调用路径，不声称实际停止业务数据库。

## 本轮验收

最终同字节完成8项真实systemd案例：正常交接；同UID非主PID在准备前后冒用；配置实际生效但回执丢失；root交接文件已落盘但回执丢失；原授权失效；交接后跨越旧时限；不交接的旧时限对照；主PID重复请求拒绝。另有原派生12、提升11、runner18、激活18、运行交接22，共81项定向回归通过。

时限案例使用明确的测试映射：将30分钟缩短为8秒，其余manager保护不变。未交接时真实systemd按时限停止；交接后真实等待超过10秒，原进程/InvocationID仍运行。这证明该本机环境的定时器转换，不是30分钟稳定性测试，也不是服务器版本兼容性验收。测试固定随机unit名称和临时不可登录UID/GID1000账户，生产默认账户仍为ecs-user。

初期未注册UID导致启动与D-Bus失败、0711目录读取失败、set-property不支持，以及userdel自动删组导致清理记录器报错，均保留原始记录。最后一项另附只读复核，确认旧6个unit、目录及账户/组均已消失，不覆写原失败。最终8场的临时unit、覆盖文件、138个夹具文件和临时账户均确认清理。旧六场及UMask修正前八场不计为最终验收。

复现入口：在具有本机Ubuntu WSL和systemd的Windows环境运行`python -B ops/launch-release-20261112/run_root_runtime_control_tests.py`。驱动必须拥有本机WSL root权限；UID/GID1000已存在会前置拒绝，不修改既有账户。它会创建并删除随机不可登录测试账户及随机服务，不连接服务器、不运行Docker或业务SQL。原81项回归与本轮IPC联调分别记账；此前六服务连续演练不能与本轮拼成同一整包实测。

具体摘要与原始输出见[验证清单](root-runtime-control-validation.json)。

## 下一段主线

沿既定C→D→E/F推进：将这条通道接入统一封存宿主入口和root守护生命周期，再贯通已认证的完整写入方/旧owner控制、独立恢复材料取回与宿主镜像构建；最后以同一入口做D整包演练。公开入口仍拒绝未接完的执行，不交付半成品服务器命令。遵守[已确认计划](../../deliverables/takeover-0149-20261114-v1/00-已确认推进计划.md)与[经验教训与规则](../../docs/handoff/经验教训与规则.md)，R3规定服务器命令由用户执行。


## 后续接线：开放授权与配置优先级

本轮增加由封存加载器提供的显式开放授权回调，默认不具备开放权限；请求仍只接受选定主 PID，持有原租约、先记一次性 attempt、认证验收前置事实后写入 root0444 门控文件。新覆盖名排在选定维护覆盖之后，且实际读回必须满足原严格条件；不是仅凭文件名推断生效。与真实六服务的连续证据见[本轮记录](owner-release-validation.json)。上文历史八场业务夹具范围保持不变。
