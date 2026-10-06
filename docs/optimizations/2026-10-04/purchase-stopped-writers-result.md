# 购买安装停写边界接入结果

源码提交：`a609992e83c9408407d6cb973ffbe390afdd07df`。修改前检查点：`checkpoint/purchase-stopped-writers-20261006`，指向 `558677e006ced3f04ec91fa165346905341a3e7d`。

## 本次完成

PurchaseSession 在绑定同一个 HostInputs 后，可通过 `other_writers=None` 使用实际 StoppedWriters 实现。该实现每次重新核对原维护锁、停写记录、窗口、当前配置、旧运行环境停止、新入口关闭，以及准备好的交付文件；没有 HostInputs 时不会默认通过。

停写后，根据已固定的运行模板和镜像重建两套维护数据库的预期规格。通过原 create/binding/start 记录和实际 Docker 配置确认数据库所有权，不以容器名称或标签直接认领。检查数据库的数据卷、隔离网络、端口、启动命令和挂载；额外数据卷使用者、绕过卷名直接挂载数据目录的可写容器、未知共享数据库网络的进程均拒绝。

本次安装器及只读结果检查进程，使用原冻结计划、镜像、命令和只读源码挂载核对。允许有原创建记录且从未启动的中断创建；安装器已启动后必须有原派发记录。数据库退出阶段要求原完成记录、退出记录及安装器实际停止，允许原退出流程删除数据库容器后继续核对释放的数据卷。

模块只进行观察，不新建容器、不停止服务、不写业务数据、不解密凭据、不自动清理未知进程。它覆盖当前购买维护流程的 Docker 存储和网络范围，不声称证明任意宿主机 root 进程均已停止。

## 验证

现有本地 Linux Python 容器运行，无网络、仓库只读挂载：

- `test_purchase_stopped_writers`：9 项通过，含实际 PurchaseSession / Progress / DatabaseContainment / PurchaseWorker 验证逻辑，以及实际 PurchaseRetirement 的中断删除恢复。确认两次数据库停止、两次删除、一次目标查询，恢复不重复删除或查询；退出记录不能掩盖仍运行的安装器。
- `test_purchase_host_inputs test_purchase_stop test_purchase_session test_purchase_retirement test_purchase_completion test_purchase_readback`：64 项通过。

合计 73 项本地测试通过。系统服务、Docker 查询与动作、目标数据库结果等使用明确测试夹具；不属于现场数据库安装、恢复或购买验收证据。未运行 APP 安装包构建。

## 现场状态与下一步

沿用用户已回传的 `purchase-host-inputs-verified` 记录，不要求重复上传旧检查文件。服务器购买镜像已构建、运行文件已存放，但本轮没有执行现场停服、备份、购买扩展安装、服务切换或支付。`executionReady=false`、`allWritersVerified=false`、`businessFlowsTested=false` 仍不能提升为通过。

当前模块仅适用于新运行环境选定之前的停写阶段。下一步将新运行环境启动各阶段的实际环境/进程核对、固定维护源码挂载和原有备份/安装/切换流程接入受保护的执行入口；不能在选定新配置后继续调用只接受旧配置的停写校验，也不能把尚未完成的组合入口发给用户执行。随后才能现场执行及验收价格、直接购买、购物车和订单。支付宝真机验收仍独立待完成。

未修改 APP UI、原生 SDK 或安装包，不需要重建已准备的购买镜像。若撤销本次源码修复，审查后 revert 上述提交；Git 撤销不恢复服务器数据库或服务状态。
