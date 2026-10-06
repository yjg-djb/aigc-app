# 现场输入检查通过及安装会话衔接修复

用户回传 `purchase-host-inputs-verified`，14 个源码模块、备份模块加载与固定 revision 287 均通过。按照该版本的实际代码路径，还验证了当前八类任务计数为零、旧维护进程检查、当前启动解析器、host key 元数据与凭据密文可读性。原始可见输出保存在 [现场记录](purchase-host-inputs-observation.json)，这是用户执行结果，不是独立 SSH 复核。不要求用户重复本检查；执行时仍必须在同一维护锁内重新确认实时条件。

## 本次修复

源码 `1e64948eccc7297d7e272f29ce83b593f3a81bde`；检查点 `checkpoint/purchase-session-inputs-20261006` 位于 `1ff14d78d816a0ee9e1f45267b43f954b2838ea7`。

HostInputs 原先持续使用初始零计划摘要的只读 journal。在安装会话写入 purchase-intent 后，这个旧观察器会拒绝正常的下一步，从而中断需要再次验证输入或获取凭据的操作。

现在 PurchaseSession 可显式绑定同一个 HostInputs；绑定核对同一 common、Progress 对象、runtime common、已固定的历史基线、配置、数据库身份、购买源摘要、镜像及会话记录。绑定后通过该会话的实际冻结计划验证进度，仍持有原 fd，不获取第二把锁、不更新历史基线、不延长窗口。拒绝替换会话、改变 scope、改变目录/窗口和换锁。绑定过的输入对象不能再冒充尚未开始的现场 check。

Linux 组合测试 35 项通过，增加完整断线重接用例后再运行输入接线测试 10 项通过（共覆盖 36 个不同测试）。使用真实 Progress.set、PurchaseJournal、PurchaseSession 和冻结计划格式；现场系统服务、Docker 和部分依赖仍为明确夹具。测试覆盖实际进度 287→288→289 后继续验证、原零计划观察器确实拒绝、原 fd 不变、原计划重接不改写记录以及外来会话/换锁拒绝。不代表真实数据库安装成功。

## 剩余主线

本轮未执行停服、解密、备份、购买扩展安装或切换。现场 `executionReady=false`、`allWritersVerified=false`、`businessFlowsTested=false` 继续保留。仍需将实际停写边界、各阶段环境检查和固定维护源挂载接入完整执行入口，再串联新备份恢复、安装、切换与业务验收。当前没有可发给用户执行的 apply 命令，不把本次局部接线修复称为整条购买链路完成。

不需要重新上传旧检查文件、构建购买镜像或构建 APP。未更改 UI、支付宝 SDK 准入或真实支付状态。
