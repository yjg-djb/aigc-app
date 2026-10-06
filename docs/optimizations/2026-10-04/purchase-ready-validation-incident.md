# 购买接续：就绪后误判停止与交付文件清单（2026-10-06）

## 已知现场及复现

用户 14:33:53 UTC 的日志显示：22:20:05 CST 开始启动，22:20:56 已 Started；22:21:12 被要求停止。监督器报告 `readyWasAnnounced=true`、`all-services-ready`、`errors=[]`；edge/api 退出0，其余服务受控停止，`stopConfirmed=true`、`volumeDeletionExecuted=false`。当前 main/recovery 均 inactive/dead、MainPID=0。这支持“服务已就绪但接续控制器拒绝后续检查并停止”的结论，不支持服务已恢复或数据/支付验收通过。

定位到 `purchase-phase-boundary.py` 的 inventory 将 `switch.template` 直接交给严格容器校验器。原模板 Keycloak 环境含 `KC_PROXY_TRUSTED_ADDRESSES=@PROXY_ADDRESS@`；监督器按已验证的 edge 地址渲染后启动，现场地址是172.22.0.2。将实际运行值与模板占位符比较必然触发 `DOCKER_RESOURCE_MISMATCH`，再被外层包装为 `PURCHASE_START_FAILED_CANDIDATE_STOPPED`。

已在隔离 Linux 环境复现：只将原测试 fixture 改为使用真实 `build_runtime_plan()` 的渲染结果，未修复的生产校验器即沿 `ready_closed → service_guard → completion.guard → PhaseBoundary.inventory → verify_container` 同一路径失败。原测试从未渲染模板拼装“实际”容器环境，错误地让占位符与占位符相等，因此此前测试通过不能证明真实环境可用。远端旧日志没有保留原始异常链，故不能排除还有独立问题；该确定性缺陷与本次行为一致。

## 已修正的源代码

校验器先验证 owner state、模板摘要、edge 容器及完整网络成员，核实 edge 后端 IP/网段/成员地址，再渲染预期配置并执行原严格容器验证。不会从被校验的 Keycloak 环境倒推期望值；原模板、镜像、数据库和 owner state 不因此修改。停止路径仍允许受损的本次资源被受控清理。

启动失败会在清理前输出阶段、经过筛选的公共错误码和文件行号，保留有限异常链；不记录任意异常正文、凭据、SQL、argv 或局部变量。清理失败另有独立记录，仍不自动重试。

30项本地检查通过（22项阶段/开放访问/探测/错误报告，另8项真实健康与数据库归属组合检查及只读 readback 边界）。Docker/systemd、HTTP 和 SQL 外部行为仍用明确 fixture；不是远端验证。未构建镜像、APP 或新的远端执行包，未支付。源代码修复不会改变已上传旧包内固化的代码；旧包不能重跑来获得此修复。

## 文件是否仍可用

“上传完整”“代码能执行”“适合当前状态”“服务部署成功”是四个不同结论。文件摘要只能证明字节一致，不能证明流程没有缺陷。压缩包上传本身不启动服务；执行命令会创建后台 unit、运行目录和持久记录，一部分包还执行过数据库迁移。后续入口读取历史源码、摘要和记录，因此不能把所有旧文件当作临时垃圾删除。

| 文件 | 已知结果及用途 | 当前处理 |
| --- | --- | --- |
| `purchase-retry.py.gz`、`purchase-next.py.gz` | 历史安装/恢复入口；next 尝试曾失败 | 保留审计和源码依赖，不再执行 |
| `purchase-source-return.py.gz` | 当时核实源数据库后恢复旧服务，日志曾确认完成 | 仅适用于那次未提交迁移状态；当前迁移已提交，不能再用其恢复旧版 |
| `purchase-timing-image-inputs.tar.gz` | 成功构建并核验购买服务端镜像 | 保留输入和镜像 receipt；不需要重建 |
| `purchase-timing-update.tar.gz` | 已完成购买迁移，后续释放阶段失败 | 保留原记录、备份、镜像和目录；不重跑迁移 |
| `purchase-complete.py.gz` | 选择新版后，原状态转换通道失败 | 保留解压的 `run.py` 和控制器源码；后续修复会验证并读取它们，不重跑入口 |
| `purchase-selected-resume.py.gz` | 后来已启动一次，旧网关失败并停止 | 本次启动额度已用，不再执行 |
| `purchase-edge-repair.py.gz` | 网关修复后六服务已就绪，但启动后校验误判并停止 | 明确标记失败历史包，不再执行；其中启动/停止记录和运行文件保留 |

上述“保留”不表示每一个压缩包都永久必需。当前已确认直接依赖包括 `/var/tmp/ido-purchase-complete-447dc1bc5575/run.py`、445/447 两套原控制器目录、镜像 receipt、旧/新公开 runtime、原购买记录和备份。`purchase-next-template.py` 的旧恢复路径还读取原 retry 压缩包。必须在替代入口完成依赖核验和远端验收后再明确列出可归档/可删除项目；本次没有执行删除。

## 接下来只读核对的必要性

当前截图没有本次停止后的 owner revision/SHA、修复 window/start/stop/admission 记录及所选模板摘要。不能继续沿用上一次 revision3196，也不能推测状态迁移次数。准备了 `核对当前状态和文件.txt` 一次输出这些事实及八个历史上传文件的摘要；无需上传任何文件、不加载旧入口、不修改服务或数据库。它只支持后续接续绑定和依赖审计，不会确认数据库健康或自动恢复。

后续执行入口应使用已经修复并验证的校验代码，绑定这次停止快照，复用已安装镜像及已修复 runtime，保留原 claims/期限，不重新跑安装或悄悄刷新旧期限。须通过实际交付入口的组合验证后才能交付，不能只测试仓库最新模块而实际加载旧冻结控制器。
