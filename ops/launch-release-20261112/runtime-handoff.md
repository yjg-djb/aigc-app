# 0149验收后的同进程长期托管（2026-11-15）

本段已把既有连续流程从“开放入口并验收”接到同进程长期运行：原owner、原Journal锁、原两库ID及六服务保持不变。只有完成daily30、journal和原12组HTTP验收，并取得root签发的准确交接文件后，才解除30分钟维护窗口。没有重建或重新启动数据库；没有改动应用候选5b8f22741c25ff07b4ed0a75aa5667d47695ba01。

## 实现与失败处理

`release_activation.handoff_runtime()`先持久记录交接意图，再向受信root控制器请求签发；回调返回true没有授权作用。实际文件必须经逐级无符号链接FD遍历、root属主、不可写祖先、0444、单硬链接与精确字节校验。文件绑定进程PID/启动时间/boot ID/systemd InvocationID、原运行目录pins、phase/state摘要和完整开放验收回执。默认manager适配器使用只读systemctl show/cat，核对当前主PID、Type=exec、NotifyAccess=main、watchdog、Restart=no、RuntimeMaxUSec=infinity及unit内容摘要。

原派生unit仍默认RuntimeMaxSec=1800；生产root控制器必须先在持锁期间移除这个manager运行上限并完成读回。handoff明确拒绝仍有限时的manager，不能只解除Python里的维护计时。实际property转换尚待宿主适配，本轮manager的infinity值为显式夹具。交接文件和manager回读通过、handoff-accepted持久化后，owner才选择长期运行检查。原维护租约和发布窗口在这个边界之前仍有效。后续每轮仍执行原六服务、TLS、容器/网络/卷身份与运行目录校验，以及manager身份、交接文件和认证journal检查；journal可以正常追加，但coverage变化、数量回退或同计数摘要分叉被拒绝。watchdog在健康检查完成后发送，不重新使用已经结束的维护期授权。

发布阶段仍严格核对daily30的当前版本。进入长期运行后不把该次发布版本永久冻结：有权限的管理员可以发布新的政策，旧发布verify应拒绝，APP仍由正常运行健康检查保护。这不放宽发布前或交接前的政策校验。

交接请求失败、回执丢失、文件错误、manager变化或持久化失败时，保留意图/失败记录，先关入口再调用原stop-only清理；不重发授权、不重发政策、不回退数据库。停止不依赖仍然有效的运行授权文件。交接文件只允许本次进程继续运行，**不授权重启、冷启动或自动重试**。重启恢复及真实宿主选择仍须由完整执行包接入；不能据此称永久生产托管完成。

## 实际验证

81项定向控制测试通过：原派生12项、提升11项、runner18项、政策/入口18项、新交接22项。首轮发现旧runner测试通过__new__构造owner时遗漏activation初始化，已补齐夹具，并增加运行期watchdog与拒绝后停止测试；首轮失败原文保留，没有修改生产检查绕过失败。最终审阅另外发现systemd的RuntimeMaxSec=1800仍可停止进程，补入必须无限期的manager门禁和第22项反例，随后两场连续演练均用最终同字节重新执行；此前80项/两场记录保留但不计作最终版本验收。

两场使用相同正式代码与相同夹具字节，从原0148 SQL基线、coverage、双库加密备份/隔离恢复、0149迁移/137账本、真实六服务、daily30及原HTTP验收连续执行：

- 正常交接：实际root文件、UID1000 owner及原两库身份核对通过；真实有权限管理员通过原daily30模块再次发布，旧版本回读报DAILY30_CURRENT_POLICY_CHANGED，新版本回读成功，服务继续健康。将维护时钟移过expiresAt后原六服务健康检查通过，随后主动关入口、停止。
- 回执丢失：root文件已经写入后模拟响应丢失；保留文件与失败记录，入口关闭、服务停止，没有自动第二次交接。

时限测试是受控时钟边界验证，**不是实际运行30分钟的稳定性测试**。manager观测和root签发授权来源是显式本地夹具；真实文件权限、进程身份、六服务、数据库发布、原owner与健康检查没有替换。它不证明生产systemd或root控制通道已经接通。两场本机随机资源均精确清理，无服务器改动、付费AI调用或APP安装包构建。

证据见[验证清单](runtime-handoff-validation.json)及其逐文件摘要。复现入口：`python -B ops/launch-release-20261112/test_staged_owner_linux.py --real-services-local <既有本机依赖receipt> runtime-success`，第二场将case改为runtime-lost-ack；必须串行使用固定本机端口。该入口依赖已封存历史基线与缓存镜像，不是服务器命令。

## 继续完成C，再进入D

本轮完成的是长期运行交接逻辑及本地连续验证。C完整服务器包、D同路径整包演练仍未完成，公开CLI继续以STAGED_EXTERNAL_CONTROL_GATE_NOT_IMPLEMENTED拒绝。下一段必须把既有模块接到真实宿主控制入口：root/UID1000通信与manager选择、完整writer抑制/旧owner受控停止/租约交接、独立journal/key及备份解密依赖取回、服务器镜像builder与最终装配。然后用最终入口演练；不能再次把这些列成已通过的独立组件。

遵守[已确认计划](../../deliverables/takeover-0149-20261114-v1/00-已确认推进计划.md)和[经验教训与规则](../../docs/handoff/经验教训与规则.md)，特别是R3服务器命令由用户执行、R6不重跑旧部署、R7不临时挂载业务源卷启动辅助数据库。
