# 0149 正式 owner 的 DB-only 第一阶段

本模块是后续封存runtime的生命周期库，目前没有部署入口。`promote()`已实现同一owner内保留两库身份的六服务提升；`release_activation.py`可在受信回调下完成一次性daily30发布与有限维护窗口内的入口验收，停止前关闭入口。未修改已发布旧runtime或APP源码。下面DB-only部分保留初始设计；当前连续证据见[政策与入口说明](policy-admission.md)，不代表完整宿主接管或永久托管。

## 作用与信任边界

- `RuntimeInputs` 要求调用方传入已独立认证的发布 manifest/template pins；任意 JSON 给出的 hash 不构成发布授权。它核对完整文件/目录集合、逐文件字节、root:root 所有权、0444 文件及不可由组/其他用户写的祖先，拒绝额外 `.pyc`、`.pyo` 和 `__pycache__`。加载前后均复核。目录只允许manifest对应目录及固定admission目录；加载时必须为空，已加载owner仅额外接受原linux-admission验证通过的精确open.json，其他文件仍拒绝。
- 按原发布模板选择两个正式服务 `app-db` / `identity-db`、两个 internal 网络、两个已存在的正式源数据卷。使用相同正式容器名、镜像规格与源卷；不创建/删除数据卷，不运行临时数据库辅助容器。
- 调用方必须先完成旧 owner 的受控停机，持有原 `linux-state.Journal` 的 `owner.lock`，并提供原 state 中已登记的两个源卷。模块只接受原 state 为 prepared/stopped 且无容器、网络、pending 的起点。不会接管仍运行的旧全栈。
- root 管理员和受控部署进程属于信任边界；只读权限不是对任意 root 的防护。模块使用原 importlib sibling 加载机制，不声称抵御 root 在认证与加载之间替换代码。后续调用方仍需封存版本化目录、部署锁及认证链。Docker 权限持有者也不是隔离对抗对象。

## 同一原状态锁下的最小 phase 记录

`staged-protocol.py` 在原 state 目录中保存 `launch0149-phase-<operation UUID>.json`，0600、原 owner 属主、原目录 FD、独占临时文件、原子替换与 fsync。它从属于原 Journal，不是第二套资源登记簿。原 Journal 继续唯一记录资源 ID 和 create pending。

记录绑定 operationId、planSha256、runtimeTemplateSha256、原 state revision/hash、两库 ID/配置摘要和一次性 startDispatched。转移为：

`claimed → db-starting → db-ready → services-starting → services-ready → stopping → stopped`（db-ready也可直接停止）。准入尝试另有一次性持久目录，不能重放；首次加载时入口必须先由受信root控制器关闭。

异常可进入 recovery-required，再受控 stopping。startClaim、已登记 ID/配置与已派发标记不能倒退；原 state revision 不能倒退；stopped 为终点。每个 operation 只能领取一次 start。原 state 的 DB-only 健康状态仍为 **starting**，从不借用原全栈 **ready**。

默认有效期 30 分钟、上限 30 分钟；超时拒绝启动/健康接受，但仍允许 stop/recovery。`serve(stop_event)` 监督期间每 10 秒复核，超时或异常会进入停止收尾。单独调用 `start()` 的调用方必须负责持续监督，不存在后台隐式守护线程。

## 原启动器、凭据和失败处理

两库容器均完成原 Docker 规格检查、实际只读挂载字节检查和 ID 绑定后，才通过原 `linux-credentials.read_credentials()` 读取固定 systemd credential 路径。使用原 `linux-start.Attachment`，每库只发送一次 stdin 帧；内存帧与凭据对象按原逻辑清零。不会读取 AI/TLS credential，也不把凭据放入日志、phase、state、Docker 配置或报告。

Docker create 有原 Journal 的先行 pending；响应丢失后复用原 Recovery 算法核对身份并停止，不重跑旧发布入口。startDispatched 在启动动作前落盘；start 响应不明不会二次发 stdin。新进程可重开同一原锁，读取同 operation 的 phase/state 后受控 stop，不能将历史 start 当成新操作自动重试。

`os.replace` 已完成但目录 fsync 确认丢失时，旧内存状态与盘面可能不同；返回 `STAGED_START_OUTCOME_UNKNOWN`，不报告已全部清理，也不回退盘面。原 Journal 写失败后继续遵循其 poisoned-handle 规则。必须由新锁句柄重新读取原 state/phase，再分类并受控停止；若身份或文件元数据无法验证则保持拒绝。

停止流程的任何异常（包括 guard、phase 写入失败）都尝试关闭全部 Attachment。每只独立处理，成功句柄移除，失败句柄保留供显式再次 close；不会因第一只失败跳过另一只。数据库已确认停止与附件清理状态分别用 `databaseStopConfirmed` / `attachmentsClosed` 表示。数据库已停但附件失败仍不是整体 cleanup 完成。报告为公开身份和固定错误类别，不含密钥。

`serve(stop_event)` 接受调用方的停止事件，启动创建/派发/健康等待中可取消，并负责异常收尾。本阶段不发送 systemd READY/WATCHDOG、不安装 signal handler 或 unit；真实 SIGTERM 测试由子进程 handler 设置 event。`systemdIntegrationVerified`、`deploymentReady`、`servicesReady` 始终 false。

## 本地验证与仍未完成的门禁

运行：

```text
python -B ops/launch-release-20261112/test_staged_protocol.py
python -B ops/launch-release-20261112/test_staged_owner_linux.py --local
```

第二条仅接受 Windows 的本地 Docker Desktop `desktop-linux` npipe，使用已缓存镜像，禁 pull。随机执行 ID 与正式 ID 不同；VM `/opt` 随机目录独占创建，root 测试标记和逐文件摘要清单限定清理，遇额外对象拒绝清理。只逐项删除已验证测试文件及空目录，禁止 prune/泛化递归删除。数据库测试卷与网络均随机且按精确标签核对。证据写入 `.tmp/staged-owner-linux-<UUID>/`，保留失败来源，不是服务器证据。

真实 Linux 测试使用 UID 1000、原 public launcher、原 credential parser、原 Docker Attachment、原 Journal 与真实双 PostgreSQL 服务，验证正常停止/持久数据、跨进程锁、真实数据库退出、create/start 响应丢失、两种 replace/fsync 不明、新 owner stop-only、实际进程崩溃、SIGTERM、附件逐项失败清理、实际 remove 响应丢失后的已缺席资源核对及过期停止。独立验证缓存额外成员、空缓存目录、非 root 源码、缺文件拒绝。promotion 只验证拒绝后的 DB ID 和数据未变，**没有成功 promotion 或提升前后同 DB ID 的证据**。

后阶段仍需：新 runtime derivation/封存与 systemd 正式接入、全写入方停写证据、外部 retention 等关联触发者管理、coverage/key/journal、coverage 后双库备份及可取回证明、迁移 outcome-unknown 分类、daily30 当前管理员发布证据、业务健康与 admission 开放顺序。它们真实绑定前不能提升；本模块没有 force/skip/fake-success 开关。当前工作不证明已满足 R7 的整套线上切换，也不把预检或本地测试当成生产可发布结论。

仓库治理依据：[经验教训与规则](../../docs/handoff/经验教训与规则.md)，其中R3要求服务器命令由用户执行，R7禁止用临时辅助数据库容器挂载停止中的业务卷。本阶段仅交付本地生命周期库，后续整体切换须按[工程拆分](../../deliverables/takeover-0149-20261114-v1/05-0149控制器工程拆分.md)另行验收。

## 本地接入增量接续

本页前文与08证据描述初版维护库。2026-11-14新增可选同线程健康callback、外部门禁和启动预算，并修正真实失败与停止信号同时发生的成功误报；默认参数保留原库调用方式。当前接口、可复跑测试与限制见[staged-runner](staged-runner.md)，最新分层实证见[10验证记录](../../deliverables/takeover-0149-20261114-v1/10-维护入口与服务接入本地验证.json)。初版回执保留其原始源码摘要，不冒充当前新增接口的证明。完整systemd+双库接入与promotion仍未完成。

## 同owner服务提升（2026-11-14最新）

`promote(evidence_sha256, authenticate=trusted_callable)`先核对当前双库健康、同进程及原Attachment，再将证据摘要和两个数据库ID写入v2阶段记录。只创建edge/identity/agent/api及缺少的网络；沿用已认证runtime的资源校验、凭据读取、启动帧和健康算法。普通JSON或force字段无法授权。控制器回调须认证真实停写、coverage、备份恢复、迁移及持续维护租约；该宿主回调尚未提供。

`serve(stop, maintenance=callback)`允许同一owner完成数据库维护回调并提升，之后继续健康监督。回调失败保持失败分类，即使同时收到停止信号；不自动重发迁移或提升。所有失败只停止已登记资源并保留数据卷，未知结果保留记录。入口始终关闭；主CLI与原staged plan的生产接入标记仍为未接通。

[本轮验证](staged-promotion-validation.json)包含38项定向测试、18场真实双库案例、4项文件反例和2场真实六容器串联。四应用服务及TLS/健康/授权为合成夹具，实际API/Agent全链仍需最终整包演练。前文的DB-only与promotion固定拒绝描述保留作初始阶段说明，以本节为当前库能力。

## 数据库观察接线

`observe_database_quiescence()`只允许db-ready阶段，读取实际两库身份与其他客户端/prepared事务。其他连接存在即拒绝，不杀会话。查询前后复核同一owner和数据库ID；结果明确`writerQuiescenceVerified=false`，持续排除写入仍由外层维护控制负责。[验证](staged-database-observation-validation.json)含5项单元与3场真实双库测试。


2026-11-15增量：开放验收后的同进程长期运行交接已接入，只有root交接文件与manager身份通过才解除维护期限制；日常健康/journal检查继续，合法的新政策发布不冻结于旧发布版本。宿主签发通道、完整systemd与冷启动仍未实现，见[长期运行交接](runtime-handoff.md)和[经验教训与规则](../../docs/handoff/经验教训与规则.md)。
