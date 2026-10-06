# 2026-10-06 购买主线执行入口与现场交付

## 当前结论

2026-10-06 用户回传原服务恢复成功的终端结果：`purchase-update-aborted-original-service-restored`，`stage=complete`，`admissionOpened=true`。这次购买安装前中断已恢复原服务与 APP 访问入口；购买扩展仍未安装，实际报价、加购、下单和支付宝付款仍未验收。

**下面的初次 `apply` 交付是历史记录，不得再次照抄执行。** 原购买会话及恢复记录已保留；原窗口不能续造。已完成归档/新尝试衔接并交付新的 `purchase-retry.py.gz`，源码 `535df3f52cdfba03a2059602ae56c69a250566aa`，现场执行结果待回传。新入口会原样保留并归档已完成恢复的记录，再由原执行器开启新的购买会话；不删除原证据、不让 `resume` 绕过原窗口。详情见[支付主线重试交付](purchase-payment-retry-handoff.md)。

本轮只修改服务器维护 Python、测试和文档，未修改 APP 页面、原生依赖或构建安装包。没有新增镜像构建、提醒或定时任务。用户已要求持续推进主线，不需要逐步询问是否继续。

## 已完成的变更

- 原始停写阶段使用实际容器、卷及运行配置检查，并绑定同一个维护锁、备份和安装计划。
- 切换阶段识别原配置、新配置及中断状态，避免新服务选定后仍被旧配置检查错误拒绝。
- `purchase-execution.py` 串接原有停服、加密备份及恢复验证、购买扩展安装、数据库交接和服务切换。
- 新服务在入口关闭状态通过实际健康及购买结构检查后恢复访问。开放后的检查失败时，关闭本次新入口，不回滚数据库、不重启旧服务。
- 已开放服务的断线重接只观察原结果，不再次安装、启动或解密运行凭据。该观察允许超过原维护窗口；新的安装、启动或开放仍不得续造窗口。
- 原镜像使用的 12 个维护文件与当前 36 个宿主控制模块分开保存，全部由固定 Git 内容及摘要导出，避免把当前工作区文件混入既有镜像维护入口。

## 固定源码与交付

- 本阶段检查点：`checkpoint/purchase-execution-entry-20261006`（`02df5ee2b`）。
- 阶段切换提交：`ca8b12138`。
- 执行入口及开放访问提交：`3fcfc6335b4a6e0f73a4a8780d7a6951d2f39cc4`。
- 导出脚本：`ops/designer-workspace/prepare-purchase-execution.py`，只读取已提交的 Git blobs。
- 本地交付目录：`C:/Users/pp/Documents/Codex/2026-07-08/new-chat/work/app-ui-opt/.tmp/purchase-execution-handoff-20261006/v1`。
- `purchase-execute.py`：556339 字节；SHA256 `9170d6d5ce4dea640604cd9e60b7ea34a953d6ff6b1c24391578026fe57b5f36`。
- 同目录 `服务器执行命令.txt` 固定上述摘要及 `apply` 模式；`handoff.json` 记录 36 个模块摘要。
- 服务器目标仅 `ido-staging-app-01`，已准备的购买镜像仍为 `sha256:f9a4b4ed8842d9d26006b62e96c9ea105159ff3b4372275184d5fd8281ea00f0`。
- 固定控制代码存放 `/srv/ido-mobile-candidate-v1/purchase-controller-3fcfc6335b4a`；不会修改已经准备的镜像或 90 文件运行目录。

初次交付曾要求上传 `purchase-execute.py` 到 `/home/ecs-user/` 并执行 `apply`。该执行已中断，随后恢复了原服务；本段仅记录历史，原命令不能作为下一次执行指令。

## 安装前中断与原服务恢复现场证据

- 原执行在备份初始检查内被 Ctrl+C 中断，最终异常为 `KeyboardInterrupt`；不能把其中的 pathlib `_drv` 中间异常断定为根因。
- 中断后结果：原服务及恢复服务 inactive/dead，两个维护数据库容器仍运行，入口关闭；存在 session/stop/backup-intent，没有 backup-complete、plan、worker-dispatch 或 switch。
- 恢复代码提交：`cf237767c6d41c2f70d971141baf811c8261f7dd`；6 项隔离恢复测试通过，覆盖原窗口到期、配置不符、额外卷持有者、丢失删除回复和健康失败。
- 实际成功上传并执行的是原 `purchase-return.py`，595128 字节，SHA256 `a06a02b10832d8e7c5d3b2e8be832c50268f7205d74686e8475c2cb147b11c9c`。压缩版只是上传备用，未作为本次现场执行证据。
- 用户截图：`codex-clipboard-35368743-232b-4cfb-8108-a2e38452c0ce.png`；SHA256 `8295ab39cbf0169ecc6ed5896782af87baa4296d146e462a3742b06381c95296`。
- 进度依次通过原记录检查、两个维护数据库停止、原服务启动和健康检查；健康检查阶段显示累计 67 秒，随后输出 complete。
- 最终结果：`admissionOpened=true`、`purchaseInstalled=false`、`volumesRemoved=false`、`recordsPreserved=true`、`businessFlowsTested=false`、`paymentTested=false`、`mobileBuilds=0`、`imagesBuilt=0`。
- 本结论依据用户现场回传；没有把本地测试或浏览器上传成功当成服务器恢复成功。

## 恢复后的主线修复（本地，尚未部署）

- 检查点 `checkpoint/purchase-return-confirmed-20261006` 指向 `cf237767c6d41c2f70d971141baf811c8261f7dd`。
- `StoppedWriters.verify` 的只读扫描在入口、出口各做完整配置/服务检查。内部读取仍校验锁、源码、原停服记录、窗口和关闭入口；数据库容器/挂载/网络/所有权检查保留，不跨轮缓存、不跨写操作复用结果。
- 同一隔离夹具下，一次 `flow.boundary()` 的文件读取由 2055 降到 1110，系统命令由 18 降到 8，源码校验由 40 降到 32；Docker 查询 10、inspect 22 不变。此数字为本地调用次数，不是服务器耗时，也不代表已证实中断的唯一原因。
- 购买入口增加立即刷新的阶段与累计秒数：准备代码、现场核对、停服、维护数据库、备份/恢复验证、购买安装、数据库交接、服务启动、入口开放。
- Ctrl+C 以 `PURCHASE_EXECUTION_INTERRUPTED`、当前阶段和退出码 130 结束；不输出成功、不自动重试、不声称服务已恢复。未知异常保持脱敏。
- 初轮检查与进度测试 25 项通过，22.108 秒；购买 flow 测试 10 项通过。停服、会话、阶段切换、完成、访问开放及恢复的 58 项回归首次有 56 项通过、2 项旧夹具缺少新增的 report 回调；补齐夹具并检查进度顺序后，这 2 项复测通过（5.011 秒）。共 93 项相关测试通过，全部为本地隔离验证。
- 本阶段修复提交为 `559bc1ba72c201b2bb4589f272a3ab082d337a89`；其后已完成新的归档及执行入口，见下方主线与重试交付。APP 布局、原生 SDK 和安装包均未修改或构建。

## 验证结果与界限

- `test_purchase_phase_boundary`、`test_purchase_completion`、`test_purchase_admission`、`test_purchase_execution`、`test_purchase_execution_package`：32 项通过，252.316 秒。
- 随后补充的全新观察器重接原服务测试：1 项通过，26.277 秒；超过原窗口仍只观察，不派发服务操作、不解密凭据。
- 实际导出文件的摘要、命令摘要、36 模块、受保护目录写入/重入及完整导入在本地 Linux 隔离文件系统通过；未调用 `execute`。
- 报价、购买路由、购买结构、结算提交及结算集合五文件：66 项通过。
- 商家计价、商品管理表单及平台审核计价三文件：76 项通过，13.28 秒。
- Python 测试使用实际控制代码及明确的 Docker/systemd/HTTP/凭据夹具，不是现场服务验收。业务单元测试也不是真实付款。
- `pnpm exec vitest` 因本机 pnpm 11.19 与仓库要求 11.9 不一致，在测试前拒绝运行；未安装依赖或放宽检查。后续用已安装的 Node 24.19.0 及仓库 `node_modules/vitest/vitest.mjs` 执行上述业务测试。
- Git diff 检查通过；Git/导出工作树访问及 Docker 测试使用所需的沙箱提升，不改变全局 Git 信任设置。

## 失败及恢复边界

失败结果保留 `stage`、脱敏错误码及 `automaticRetry:false`。不要循环重跑 `apply`、删除原记录或换新操作号。先读取本次末尾结果，再决定同一交付文件的 `resume`、明确的安装结果恢复 `recover-install` 或已经进入启动阶段的 `stop`。

`stop` 只服务于已记录的新运行环境启动后的向前停止；不代表任意阶段都可自动清理。超过原窗口不得重新安装或开放入口。断线后的数据库提交结果不明，必须沿原计划验证，不重发安装。Git 回退和换旧镜像都不能撤销数据库变更。此交付没有自动数据库回滚能力。

## 下一步仅推进购买主线

1. 原服务恢复已确认；新检查逻辑和已恢复会话衔接已通过本地验证，新压缩包已交付，等待现场结果。不要直接重跑旧 apply。未来 `purchase-service-live` 也仅表示购买结构已校验且服务恢复访问，不等于真实业务完成。
2. 用已授权账号和一件明确商品核对商家计价。历史清单的 `commerceRulesObject=0` 不能被当作免费定制；使用店铺现有“商品价格已包含定制费”或“每件另收定制费”配置真实规则，再走平台审核。
3. 用同一账号/作品验收确认保存、详情报价、数量/SKU、加购、直接下单和我的作品；订单金额与服务器状态为准。分享必须由用户主动发布，不能将私有保存当作自动分享。
4. 客户端交付仍待单次构建批准。build 18 精确源码 `6b39014f7d6c07ac14fedb78013c75e6aae6101f` 与当前比较：`CreateScreen` 的确认后 `onConfirmedProduct` 跳转、Profile 的 `ProfileConfirmedWorks` 接入等是后续改动；仅服务器更新不能让旧安装包获得这些代码。
5. build 18 无支付宝原生模块，原接入准入到期。先补齐原生准入证据，在用户批准匹配的新安装包后真机验收支付成功、取消、失败及服务器确认状态。不得延长准入日期、声称本地测试已证明付款或擅自构建。

语音、视频、售后及其他模块本轮不扩展，先完成以上购买链路。
