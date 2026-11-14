# 0149 宿主 unit 核验与持久启动阻断接线

本轮属于原计划 C：将配置核验、启动阻断、非合作任务停止、合作任务停止和旧 owner 停止接入同一份维护记录。应用候选仍为 `5b8f22741c25ff07b4ed0a75aa5667d47695ba01`。没有修改服务器、迁移数据库或构建 APP；C 完整执行包、D 同入口整包演练均未完成。

## 接入的行为

`maintenance_flow.py` 增加可选的 `prepare_other_controls` 接线。在预检时，准备接入的其他写入域可以处于 ready-to-suppress；进入 suppress-writers 的持久 attempt 并获准后，才调用控制器。返回后必须实际变成 suppressed 或 verified-no-writes，否则保留 unknown，不进入合作任务/旧 owner 停止。原先不传这个接线的调用仍必须在预检时提供已受控的其他域证据。

`host_unit_control.py` 只接受受信加载器认证的契约，绑定本次 operationId 和完整触发清单摘要。它核对清单中文件的 root 属主、目录不可被其他用户改写、单链接、内容摘要，以及 systemd 实际加载的 fragment/drop-ins、启动/停止命令、依赖、恢复和 watchdog 配置。定时器还核对目标服务和周期配置。该配置投影有明确范围，不宣称读取了 systemd 的所有配置；文件字节摘要也不能代替源码依赖闭合与代码行为审查。

阻断使用本次独占的 `/var/lib/ido-launch0149-fences-<operationId>/active` 与 `/etc/systemd/system/<unit>.d/zz-ido-maintenance-<operationId>.conf`。每次安装、reload、停止都先保存 attempt，文件与目录同步落盘，随后读取 manager 确认条件确实生效。不是只写一个“已停写”布尔值。

按照 [systemd 官方 unit 文档](https://www.freedesktop.org/software/systemd/man/latest/systemd.unit.html)，RefuseManualStart 只拒绝直接启动，依赖触发仍可能启动；因此另加否定的 ConditionPathExists。这里的两条路径都经过实际启动验证。主服务先阻断再次启动、后按原流程停止；recovery 与经审查需要继续运行的基础服务可只核验、不停止。非合作任务先停 timer，再停 service；合作任务仍使用原子记录控制器。停止结果需核对 Job、PID 和 cgroup。

该组件没有启动、自动恢复、删除阻断、修改历史权限或重放入口。任何未知结果保留磁盘记录，不能换一个新对象自动再派发。持久文件可在控制进程退出后继续限制启动；本轮没有重启操作系统，不能把退出及 daemon-reload 测试称作重启验收。控制器在安装中途退出也不等于全部任务已停止，只有完成回读的阶段才能被确认。

## 实际验证

统一主线最终源码完成 8 场真实 Linux/systemd 集成验证：

| 场景 | 核实结果 |
| --- | --- |
| 正常维护 | 关入口、持久阻断、停止非合作任务、原合作任务、旧 owner，保留 signer 夹具运行 |
| 入口脚本内容改变 | 来源摘要不符，在关闭入口前拒绝 |
| 未登记的 unit 覆盖文件 | 实际加载集合不符，在关闭入口前拒绝 |
| 契约中的已加载配置不符 | 在关闭入口前拒绝 |
| daemon-reload 已执行但回包丢失 | 父步骤保留 attempted/unknown，不继续停旧 owner、不重放 |
| reload 后实时授权撤销 | 拒绝后续动作，保留未决记录 |
| 准备结束仍报告 ready-to-suppress | 主流程拒绝进入后续停止步骤 |
| 维护控制进程被 SIGKILL | 真实退出后，主服务及任务的手动启动和依赖触发均被阻断 |

正常退出和 SIGKILL 两场还实际执行 daemon-reload，再确认条件仍加载。禁用 watchdog 在本机 systemd 运行/停止状态分别可能显示为 0 和 USEC_INFINITY；仅这两个禁用值统一表达，正数期限仍精确比较，unit 源文件继续按字节核验。未运行 unit 的查询使用 LoadUnit 读取配置，不启动该 unit。

原维护流程受影响的 4 场回归通过；没有重跑未改动的 81 项长期托管测试。最终两组分别清理 64 和 16 个独占随机 unit，持久阻断目录、覆盖文件及测试文件已核实清理。初期查询方式和 watchdog 表示差异造成的失败，以及补充最终字段前的预验收结果均保留，不计为最终通过证据。详见 [源码绑定与原始附件](host-unit-control-validation.json)。

本轮真实部分是 root 原锁、父/子持久记录、受信文件与实际配置比对、文件阻断、manager 停止和进程退出。发布来源授权器、旧 owner 的业务逻辑/资源清单、入口及 signer 无写入性质仍是显式测试夹具；没有 Docker/数据库操作，不能据此证明生产六服务已停止，也不能把这些结果与此前六服务演练拼成 D 整包。

## 生产装配还剩的接线

1. 由已认证的原发布来源生成完整宿主契约，认证实际 unit/drop-ins、执行脚本及完整写入方清单；不能把现场文件自己算出的摘要当作发布者授权。06b 的状态/元数据回执仍不能替代实际内容来源认证。
2. 接入原 stop-only 恢复与实际容器、网络、源卷核对。在新 owner 来源和模板交接确认后，受控解除**旧主服务对应的单独覆盖文件**，保持其他写入任务受控，再进入已有双库维护流程。当前组件没有这个解除入口，不能直接启动服务或删除共享 marker 来绕过。
3. 在同一封存托管入口接齐已有备份、独立恢复材料取回、宿主镜像构建、0149 迁移、真实六服务、daily30、HTTP 验收和长期交接；最后执行 D 同路径整包。既有独立验证不重复扩大。

本机复现：在统一仓库用 Python 执行 `-B ops/launch-release-20261112/test_host_maintenance.py --module-directory ops/launch-release-20261112 --artifacts .tmp`。需要 Ubuntu WSL、真实 systemd 和本机 root；入口只创建本机随机夹具，不是服务器命令。源码回退以本轮前检查点 `1f2f92a82eb48db061ef255d9bb243848183ba72` 为依据审阅 revert；Git 不能解除主机上的维护记录或恢复数据库。

遵守 [已确认推进计划](../../deliverables/takeover-0149-20261114-v1/00-已确认推进计划.md)及 [经验教训与规则](../../docs/handoff/经验教训与规则.md)，尤其 R3：服务器命令由用户执行。本轮没有需要用户另行决定的事项，旧命令不重跑。
