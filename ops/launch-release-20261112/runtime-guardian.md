# 0149运行交接托管入口与异常退出保护（2026-11-15）

本阶段将上一阶段的root控制通道接入同一套封存启动/退出入口，完成真实systemd托管生命周期验证。入口开放前先就位保护；交接完成后释放原部署锁；控制进程正常退出、被强杀或不响应时，由独立ExecStopPost关闭入口、撤销本次授权，并按一次性记录请求停止选定owner。C完整服务器执行包和D同路径整包仍未完成，应用候选5b8f22741c25ff07b4ed0a75aa5667d47695ba01不变，未操作服务器。

## 现在接通的路径

`runtime_guardian_entry.py`仅接受serve/stop两个角色。它核对root只读来源文件、祖先权限、无链接、完整成员清单、源码与自身的摘要，再载入封存适配器。capsule摘要由安装unit的受信装配器写入参数；摘要自洽不代表发布来源已经获准。运行必须是实际root unit的MainPID；退出必须是同一InvocationID的实际ControlPID，不能借普通JSON或直接重放旧退出命令取得控制权限。

`runtime_guardian.py`复用原部署锁、root_runtime_control及release_activation，没有改动这些既有组件。它要求入口初始关闭，持久保存本次owner的PID/startTicks/boot/InvocationID与关闭目标，再开放IPC监听。关闭状态下有界等待后续验收，由既有业务控制路径负责开放；本入口没有自行开放权限。收到经过原交接校验的handoff-accepted后，先持久保存接受事实，再释放部署锁，让日常备份等合作任务可以获取锁。root服务继续校验进程、manager和授权文件并提供关闭入口通道。

unit使用Restart=no、60秒watchdog、主进程通知与独立ExecStopPost。参考[systemd官方服务说明](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html)，ExecStopPost用于意外退出后的清理；本轮也实际执行了SIGKILL和SIGSTOP，后者等待watchdog真实触发，没有用时钟替身。正式宿主的systemd版本、unit优先级与完整来源仍须在最终执行包核对。

退出处理先按原目录身份关闭入口，再将本次交接文件重命名为revoked文件保留证据。之后尝试取得原部署锁，确认目标还是原owner进程，再记录stop-attempt并派发停止。锁被其他任务持有、出现后来接替的进程、停止结果未知或已有未决attempt时，不抢锁、不误停、不重新派发。记录保留stop-unconfirmed，不把入口关闭等同于业务资源全部停止。清理不重新取得维护期执行权，也不启动旧版本或回退数据库。

## 最终实际验证

9场真实systemd案例使用相同最终代码、实际UID/GID1000不可登录账户、原root lease、原IPC和交接函数：

| 场景 | 核实结果 |
| --- | --- |
| 正常停止root服务 | 关闭入口、撤销授权、停止原owner unit |
| 交接后强杀root | 独立ExecStopPost完成同样的收尾 |
| 开放后、签发前强杀root | 入口关闭，未生成授权，owner unit停止 |
| owner进程强杀 | root观察到退出并完成关闭、撤销 |
| 原部署锁被独立持有 | 先关闭、撤销；停止保留unknown，不派发 |
| root进程SIGSTOP挂起 | 真实60秒watchdog触发SIGKILL，随后退出清理 |
| 原owner被后来进程替换 | 关闭旧入口、撤销旧授权，保留接替进程，不派发停止 |
| 已有未决stop-attempt | 仅观察，超时记unknown，不重复停止 |
| 入口开放前强杀root | 保持入口关闭，不生成授权，并停止原owner unit |

另有4项封存入口反例通过：错误capsule摘要、源码改动、源码权限错误、额外未列出的文件均被拒绝。每场在交接前通过独立FD确认部署锁确实被root持有，交接后确认锁可独立获取；这不是依靠记录中一个布尔值判定。原进程的入口、grant读回和文件权限都是真实Linux行为。

测试中的业务验收内容和owner业务资源清单仍是显式夹具，`runtime_guardian_adapter_fixture.py`不是生产适配器。测试owner不是实际六服务，不证明数据库容器已停止；回执明确保留applicationResourcesVerified=false。完整宿主装配器还必须在同一root进程供应实际发布来源认证、原锁及维护动作，并接入原owner stop-only恢复和实际资源核对。不能将这一组结果与历史六服务连续演练相加称为D整包通过。

最终9场的18个随机unit、临时覆盖文件、309个夹具文件以及临时账户/组已核验清理。首次夹具模块别名冲突失败、审阅前6场与开放前保护补入前8场均保留，不计为最终验收。原有组件字节未修改，因此没有重复扩大原81项测试范围。

证据见[验证清单](runtime-guardian-validation.json)。本机复现入口为`python -B ops/launch-release-20261112/run_runtime_guardian_tests.py`，要求Windows上的Ubuntu WSL、真实systemd和本机root权限；UID/GID1000已存在会拒绝，不修改已有账户。该入口只运行本机隔离案例，不是服务器部署命令。

## 下一段与上线边界

运行交接的托管入口和进程故障保护已接通。下一段按原C主线，把实际宿主来源认证、完整写入方/旧owner控制接入这个入口，并装配独立恢复材料取回、宿主镜像构建与原stop-only资源恢复，随后执行D同路径整包。没有用测试适配器替代生产认证，也没有生成可供服务器执行的完整包。

遵守[已确认计划](../../deliverables/takeover-0149-20261114-v1/00-已确认推进计划.md)和[经验教训与规则](../../docs/handoff/经验教训与规则.md)，特别是R3服务器命令由用户执行、R6不重跑旧部署及R7不挂业务源卷启动辅助数据库。


## 后续接线：同一维护进程接入

本轮通过显式可选适配器接入维护通道、开放授权和最终接受检查；默认历史适配器行为不变。原 root 进程从停旧、维护一直持锁到 owner 完成验收，随后保留 guardian 并释放原锁。原 owner 的运行 guard 转为验证实际 RuntimeSession，独立停止 guard 保留；不再向已释放的维护租约请求运行授权。真实六服务和强杀后的资源复核见[本轮记录](owner-release-validation.json)，当前仍未完成生产宿主装配。
