# 购买现场输入接线与交付（2026-10-06）

源码 `11e5d5c65fef64db2349aea5ebabf02e2c5f3298`，基线 `783f1bcaf`，检查点 `checkpoint/purchase-host-entry-20261006`。范围只包含购买维护的固定现场输入；不改变 APP UI、原生 SDK 或既有购买镜像。

## 完成的接线

- 固定绑定用户回传的 opened/revision 287、Progress manifest 和 canonical SHA256；复用原 Progress 方法与已有锁 fd。不存在的锁不创建，不把现场任意新记录采纳为基线。
- 固定读取已成功构建的镜像回执及已经存放的 90 文件。不使用新镜像，也不要求重放原构建或存放命令。回执位于 `/var/tmp`，用受限长度、拒绝末级符号链接、精确摘要验证读取；不放宽读取私有文件的受保护目录要求。
- 从当前已认证运行文件接入私有启动 Attachment 与凭据解析器，避免 common.credentials 隐式导入旧部署路径。真正请求私有帧时才解密已有系统凭据；本交付检查不调用解密。
- 检查现有备份 AES-GCM/Python 模块、系统 host key 元数据、密文文件可读性、未完成的八类业务任务以及旧维护进程。不会新建备份、取消付款或停止服务。

原只读预检已经核对的服务清单及健康结果不要求重复提交。此次补的是实际执行所需依赖与业务空闲条件。

## 本地证据与交付

Linux `test_purchase_host_inputs`、`test_purchase_stop`、`test_purchase_preflight` 共 30 项通过。新测试使用真实 Progress 方法、Linux 锁、当前凭据解析器和私有帧格式；运行状态、Docker、密文解密与 host key 元数据为明确夹具。不能据此声称现场解密、备份或业务验证成功。

导出工具 `ops/designer-workspace/prepare-purchase-host-inputs.py` 只从上述提交读取 Git blobs。最终单文件含 14 个固定源码模块，108342 字节，SHA256 `2670f579bb342a87526b6d60c994dbb0967ac032e86b03af58491e488391736e`。最终文件在隔离 Linux 内核验全部模块、6 个算法摘要及错误主机拒绝行为通过。

交付位于 Windows 主工作目录 `.tmp/purchase-host-entry-20261006/handoff/`：`purchase-host-inputs-check.py`、`服务器执行命令.txt`、`handoff.json`。上传 Python 文件后按命令文件执行，返回 `purchase-host-inputs-verified` 才证明新增现场条件通过。错误只输出固定代码、错误类型及阶段，不打印私有 Progress、凭据、命令错误流或用户业务数据。

## 明确未完成

这个入口只执行 check，没有 apply/resume 参数。完整停写边界、按阶段的真实环境提供者、固定维护源挂载及 PurchaseCompletion 调度仍需完成；不以本次输入接线替代全部写入者核验。即使本次检查通过，`executionReady=false`、`allWritersVerified=false`、`businessFlowsTested=false` 仍保留。后续是完成这些执行接线，再进行停写、新备份恢复验证、购买扩展安装和服务切换，不是反复运行本检查。

本轮没有服务器操作、数据库写入、APP 安装包构建或实际支付。支付宝 build 18 的原生模块缺口仍按 `purchase-payment-current-status.md` 处理。
