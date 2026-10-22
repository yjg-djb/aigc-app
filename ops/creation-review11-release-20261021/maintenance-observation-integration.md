# 停写后的维护数据库查询接入

本目录的 `maintenance-observation-transport.py` 已实现固定查询与 v4 校验组件接入。它不是停止控制器，不提供服务器命令，也不创建或接管数据库。当前验证使用真实交付 v4 的源代码与 SQL，加上模拟的文件、Docker 和查询结果；尚未完成真实停止、接管、PostgreSQL 查询、三种 worker 子进程执行的联合演练。

## 为什么不能直接继续调用旧入口

原 `database-observation.py:756` 的 `collect()` 要求旧 supervisor 的 `ready` 状态，并验证仍在运行的原 app-db 容器、原 app-data 网络。`process-database-observation.py` 分类后还会再次按该绑定检查。旧 supervisor 停止时会删除容器和网络，因此维护容器不能冒充旧容器，也不能把旧检查简单关掉。

新增模块采用另一条受限主机读取路径：明确要求 supervisor `status=stopped`、容器与网络记录均为空、原两卷名称仍正确；使用 `DatabaseBoundary.verify_owned(..., lifecycle='running')` 返回的 `VerifiedOwned`，反复核实两维护数据库及其原保留卷。原数据库的名称、system_identifier、OID、用户、只读可重复读事务、账本和四表目录仍由 v4 的原始 `validate_result()` 校验。

## 接口及调用先后

控制器持久化一次性停止意图和 claim，停止维护定时器与全部旧业务 writer，确认 supervisor 的 `stopped` journal 落盘后，才进入以下步骤：

1. 使用固定旧 template、launcher 及明确的 R11 execution/scope 构造 `FixedRuntime`。构造 `DatabaseBoundary` 时传真实的 lease、停写状态及源文件 guard。
2. 已有接管控制器创建/确认两维护容器后，调用 `owned = boundary.verify_owned({'app-db': app_id, 'identity-db': identity_id}, lifecycle='running')`。本模块自身不创建这两个容器。
3. **停止之后重新打开** v4 原始 `Snapshot`。可使用已认证 v4 `configure(PACK)` 返回 namespace 中保留的 `Snapshot` 类型，但不能调用其旧 `main()` 或旧 `collect()`。不得复用停止前的 Snapshot：supervisor 原子改写 journal 后，其 inode/content pin 应当失效。
4. 构造不可变 `ObservationContext(execution_id, lease_id, window_id, scope_sha256, request_nonce, issued_ns, deadline_ns)`；nonce 必须由当前持久执行步骤产生，不能来自用户旧截图或数据库字段。`issued_ns/deadline_ns` 使用与控制器相同的 monotonic 时钟。
5. 调用 `MaintenanceObservation(sealed_v4_bytes, boundary, owned, fresh_snapshot, context, lease_window_guard).observe()`。`lease_window_guard(context)` 必须真实核对当前 lease、window、execution、阶段和有效截止时间并严格返回 `True`；普通 callback 的自报布尔值不是生产证明。边界对象同时会运行自己的真实 lease/source/stopped guards。

这里使用库接口而不是执行原 v4 `main()`；生产控制器入口必须保留 Linux/root/固定主机准入以及 `RLIMIT_CORE=0`，不得因为更换查询路径省略。新模块没有以本地模拟测试代替这些主机入口检查。

`owned.boundary` 必须就是传入的 `boundary`，生命周期必须是 `running`。对象只允许尝试一次；成功、超时、失败或中断后均不能再次调用 `observe()`。跨对象/跨进程的 nonce/阶段唯一性由控制器持久 claim 保证，本模块不冒称提供持久执行控制。

## 复用的实际 v4 内容

只接受 378913 字节、SHA256 `043c289bb4695be198dff7bf26d0dfb99208cb51803cab84af8f6666b21ff1ba` 的原交付 v4。先认证整个文件，再提取其 literal PACK 并复核 19 项源的大小和摘要。

- 使用 `release-database-gates.configure()` 原有的 activity/payment/transaction 合并及 blocker 逻辑。
- 使用原 `process-database-observation.combined_sql()`。组合 SQL 摘要保持 `0168a21895e27b2642e4b0000f6b7065aa7e9cdc54f7754cd12e4965d26881dd`；只有一次 `REPEATABLE READ READ ONLY` 事务，最后 `ROLLBACK`。实际 psql dispatch 前再次校验固定 argv、SQL 摘要、超时和输出上限，公开 `sql` 属性被误改也不能发出别的 SQL。
- 使用原身份、账本及 catalog 校验、原 `validate_projection_result()`、原六表来源与输出限额。
- 使用原 `WorkerTransport`、13 项固定 worker 源及原 `checked_report()`。真实运行时仍为三个无网络、无日志、只读根目录的短期检查容器；本轮本地单元测试只模拟这些子进程 I/O，不宣称实际执行了旧新解析器。
- 查询、分类前后及每次受控 Docker 命令前后，核对维护容器身份、原 DB image/volume、源文件、租约与窗口；未知/不兼容仍写入 blocker，不自动放行。

私有 SQL 结果仅保存在受限内存中，并仅送入原有 worker 内存管道。返回结果只含聚合数量、公开来源摘要与当前 execution/lease/window/nonce；不返回原始业务行。异常与中断只抛封闭代码，构造阶段也不透传主机异常正文。

## 未完成范围与不得误用的标志

结果保留 `writerBarrierEstablished=false`、`liveStopControllerIntegrated=false`、`formalPreflightPassed=false`、`rolloutReady=false`，未验项包括 `WRITER_BARRIER`、`CONTROLLER_INTEGRATION`、备份恢复及正式预检。本模块检查的是外部 guard 与查询证据，未自行建立 writer 屏障。

下一层生产适配器仍需接好：真实持久 lease/一次性 claim、真实全部 writer 停止证明、维护数据库创建接管、加密备份与隔离恢复、维护卷归还和最终结果持久化。不能仅凭这里返回成功就生成 `backup-ready` 或服务器切换命令。

参考完整性、未变化的共享 DTO、全库业务语义完整性仍未证明；这些标志不会被擅自加入本轮新增工艺检查的 blocker，也不会被改成 `true`。

## 本地验证

`test_maintenance_observation_transport.py` 的 18 个测试使用真实 v4 包、SQL、校验器与 WorkerTransport 协议，覆盖 DB identity/system_identifier/OID 错误、账本/catalog 错误、旧 ready state/遗留资源、源文件变化、前后 lease/window/containment 改变、worker 清理失败、分类后复查、不可重试、未知/不兼容阻断与原始数据不输出。三项公共文件摘要仅在测试夹具中替换，以免读取私有运行配置；真实 PostgreSQL、主机文件系统与 worker 子进程未在这套测试中执行。独立审查回归另验 constructor 异常封闭、生产者 boundary 绑定以及 SQL 被改时零查询派发。

测试默认按 `HERE.parents[1]` 查找仓库中的固定交付件；仅在独立 workspace 测试时使用 `REVIEW11_TEST_REPO` 指定仓库根目录。该环境变量仅存在于测试，不能影响生产模块加载来源，原 v4 整包摘要仍强制验证。
