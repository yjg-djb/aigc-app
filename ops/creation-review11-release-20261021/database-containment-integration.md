# R11 数据库维护边界组件

这份组件已经能读取真正的 Docker 元数据，判断业务数据库和登录数据库是否由本次维护容器独占，以及归还时维护容器是否全部退出并移除。它没有停止、启动或删除容器的入口；不会把模拟回执当成服务器检查结果。

## 已实现的接入点

文件 `review11-database-containment.py`：

- `FixedRuntime.from_bytes`（第 119 行）：加载带 SHA256 固定值的公开 runtime 模板、启动脚本；固定 `execution_id`、`scope_sha256`、两种数据库角色、镜像、卷、公开用户和数据库名。
- `DockerReadOnly`（第 173 行）：可选的真实 Linux 命令适配器，限制为本机固定 socket 的 `inspect` / `container ls`，stdout 在读取过程中限长，20 秒总期限，stderr 不输出，没有重试。
- `DatabaseBoundary`（第 238 行）：显式注入 `docker_command`、`lease_guard`、`source_guard`、`stopped_guard`。每条命令前后都重新检查这三个 guard。
- `verify_owned(bindings, lifecycle='running')`（第 420 行）：同时验证 `app-db` 和 `identity-db`，返回 `VerifiedOwned`。`bindings` 必须包含两种角色的完整容器 ID，并来自已经持久记录的本次创建结果，不能通过同名容器或 labels 自动认领。
- `VerifiedOwned.source(role)`（第 467 行）：先复核整个双库边界，然后只返回 `containerId`、`image`、`user`、`database`、`volume`。只有运行状态能成为 SQL 来源。`recheck()` 再次验证同一代容器、镜像、卷、挂载、隔离配置。
- `verify_released()`（第 429 行）：两个源卷都无容器附件，且本次维护容器的名字和 execution label 均不存在，才返回成功；会检查其他容器通过父目录或子目录的可写挂载。该方法不代替执行 remove。

调用形状：

```python
runtime = FixedRuntime.from_bytes(
    template_bytes, template_sha256, launcher_bytes, launcher_sha256,
    launcher_path, scope_sha256, execution_id,
)
boundary = DatabaseBoundary(runtime, docker_command, lease_guard, source_guard, stopped_guard)
owned = boundary.verify_owned({'app-db': app_id, 'identity-db': identity_id})
app_source = owned.source('app-db')
# 在隔离维护数据库中执行固定只读查询；之后再次 owned.recheck()
# 维护容器经持久 claim 管理的停止/移除流程结束后，才 boundary.verify_released()
```

## 调用方仍须完成的真实工作

1. `lease_guard` 必须验证实际 lease 持有者、执行 ID、维护窗口截止时间；不能在主机接入中用 `lambda: True`。
2. `source_guard` 必须重读固定路径的模板/启动脚本，验证文件身份、权限和 SHA256，并核对持久 intent、scope 和两个创建容器 ID 的来源。这份组件处理已经取得的公开字节，不代替安全文件打开和 journal 认证。
3. `stopped_guard` 必须证明入口、旧应用写入进程和维护 timer 已停止。连续 Docker 元数据相同只说明检查期间看到的对象相同，不能替代停止写入的措施。
4. 创建、启动、停止、移除两个维护容器的单次 claim 和中断恢复尚未由本组件实现。结果不明确时不得重新创建、自动重启旧版或重放停止动作；由 journal 状态进入人工可审查的恢复分支。
5. 数据库内部的 system identifier、OID、ledger/catalog 和新鲜 v4 业务兼容快照由维护查询组件检查；本组件不声称完成 SQL 或加密备份/隔离恢复。返回公开用户字段是 SQL 用户名，不是凭据，也不是 Docker exec 的操作系统用户。

来源设计参考旧仓库的 `maintenance-database.py`、`purchase-stopped-writers.py` 和 `session-review-database.py`；R11 使用独立维护名称/labels/scope，不调用旧 `install`、`prune` 或自动 `restore_old`。旧 supervisor 会移除数据库容器，后续不能继续拿旧容器 ID 查询。

## 验证边界

`test_review11_database_containment.py` 的 21 项测试已通过，涵盖双库角色、不一致镜像/用户/卷、额外停止容器附件、可写目录别名、共用网络命名空间、guard 中途失效、输出超限/超时/中断、维护容器残留和移除后的归还检查。测试使用假 Docker 命令响应；报告 `local-database-containment-validation.json` 明确 `dockerCommandsExecuted=0`、`liveContainmentVerified=false`。

独立审查的 9 项主机组件测试也已通过，包含本组件的回调中断封闭和维护查询组件的输入/来源检查，见 `local-host-adapter-independent-review.json`。本机真实 Docker 元数据试验的 4 类检查已通过，见 `local-docker-boundary-validation.json`：两个 created 容器核验、额外附件拒绝、移除后的双卷归还、未挂源卷的同名残留拒绝。使用 3 个新临时卷及未启动的容器，全部已清理；没有启动数据库镜像、访问业务库或连接服务器。

本机试验不能当作 staging 服务器已经停写、接管、备份或归还成功的证据。最新用户 v4 截图只证明当时新增工艺相关 262 条投影没有未知或不兼容项，仍不代表本次维护窗口下的停写快照或正式发布许可。不能据此新增“全库完整性审计”作为本轮门槛。
