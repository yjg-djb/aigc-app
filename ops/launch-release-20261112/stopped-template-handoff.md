# 停止状态的运行模板交接

`stopped-template-handoff.py` 是受信发布控制器的库接口。它只在原 `Journal` 已持有的 `owner.lock` 下，将确认停机的旧模板记录原子替换为新模板记录。保留部署 ID、authority、两份原数据库卷及其完整定义，revision 恰好加一。它不启动服务、不读取凭据、不执行 Docker、不创建或删除卷、不运行迁移，也不开放入口。

独立命令行无论参数为何，始终以 `HANDOFF_EXTERNAL_CONTROLLER_NOT_IMPLEMENTED` 拒绝。不能把本模块的结果、intent JSON 或宿主观察结果当作部署授权。

## 接口与前置条件

受信调用者提供两份经过独立来源认证的 `staged-owner.RuntimeInputs`。运行目录必须是完整的 root:root、0444 代码树；继承原 owner 对目录和精确文件集合的检查。调用者还须认证两份运行包的选择与发布权限，不能把自行计算的任意 pins 当成授权。本模块不抵御能更改 root 管理代码或任意修改进程内存的管理员；原 Journal 的 advisory lock 同样以服务账号和管理员可信为边界。

调用次序如下：

1. 在旧 runtime 的原 `Journal` 下读取 stopped 状态。它必须无 container、network、pending，且两个 volume 的名称和新旧完整定义完全一致。`make_intent(older, newer, old_journal)` 只读返回精确前像和绑定；不执行 prepare。
2. 外部控制器将该 intent 连同 operation、来源认证及维护证据持久封存，并保持 root deployment lease、关闭入口、停止所有关联 writer。这里只提供 `guard(stage, public_context)` 受信回调，尚未实现这些外部控制。
3. `apply(older, newer, journal, intent, guard=...)` 验证前像，写入新临时文件、同步文件、重新核对代码树与旧状态、替换 `state.json`、同步目录，然后在原锁下读回精确后像。最后一次 guard 返回后再次读回并确认目标 operation 的 phase 文件仍不存在。
4. 已尝试写入的旧 Journal 会被 poison；不得继续 snapshot、prepare、save 或启动旧服务。调用者关闭旧 Journal 后，用新 runtime 的原 Journal 重新取得同一 `owner.lock`，实读新记录，并重新核对外部维护证据。交接模块不主动释放这把锁。

`guard` 必须是受信可调用接口，逐次返回严格的 `True`；不存在 JSON 布尔值开关。阶段是 `before-observation`、`before-write`、`before-replace`、`after-write`；观察已存在后像时使用 `after-observation`。回调异常会折叠为固定拒绝码，不输出异常正文。context 只含公开 intent 与摘要，传递副本，不能通过修改它改变将写入的状态。

新 116 文件运行包的 staged plan 已分别记录 110 文件原 owner 的 baseline manifest/template，以及 112 文件中间派生包的 parent manifest。交接要求 baseline 与旧 owner 相等；旧 state 直接从 110 对应模板转至 116，不先切换到 112，也不修改已有 derive/owner/runner。

目标 `launch0149-phase-<operation>.json` 已存在时拒绝并保留。其他 operation 的历史 phase 不混同、不删除。任何此前未完成的全局维护/交接及遗留临时物仍由外部控制器分类；本模块不以扫描并清理目录来“恢复干净”。

## 结果及故障边界

| 结果 | 含义与后续限制 |
| --- | --- |
| `handoff-applied` | 本次替换、文件及目录 fsync 均得到确认，末端仍读到精确后像，guard 通过。仍需重新打开新 Journal，并补齐外部控制门禁。 |
| `handoff-after-observed` | 新 Journal 看到了 intent 的精确后像，本次没有写入或增加 revision。不能据此补造上次 fsync 的确认；不重放替换。 |
| `handoff-refused` | 前置条件、guard 或末端核对不成立。写入事实单独保留；拒绝不等于什么都没发生。 |
| `handoff-outcome-unknown` | 已尝试替换但无法确认完整持久化结果，或末端前后像不再匹配。即使临时文件清理也失败，仍保持 unknown，不降格为普通拒绝。 |

`diskState` 是同一调用、同一锁句柄下的 `before` / `after` / `different` / `unreadable` 分类。`replacementAttempted`、`replacementAcknowledged`、`stateWritePerformed`、各 fsync 字段与 `sameLockReadbackConfirmed` 分开记录；观察已有后像不反推本次发生写入。`sameOwnerLockHeld` 表示调用者的原锁句柄没有由此模块释放，不是对未来持续持锁或任意同 UID 操作的保证。

替换回执丢失或 fsync 异常后仍先在原锁下独立读回，保存可核对事实，不清空 state、不回退 revision、不重放 prepare、不重发凭据、不自动重试。重启进程后应由受信控制器依据已封存 intent 和当前代码选择先做分类；不能根据“看起来是旧状态”自动重新执行。

清理只针对本调用以 O_EXCL 创建的精确临时文件，并核对仍是同一个 inode/元数据。临时名称被替换则保留并报告清理未确认。`temporaryCleanupConfirmed` 是本次路径清理事实，不声称断电后的持久状态。文件和目录 fsync 确认同样不等于底层硬件的断电恢复验证。

## 本地验证与复跑

`test_stopped_template_handoff.py --prepare-only` 在 Windows 默认从同目录的正式 ops 模块解析仓库，认证已有 `.tmp/creation-display-release-20261111-v1/runtime` 110 文件基线，真实导出迁移账本，并用正式 derive 链生成 112 / 116 字节集合。它不调用 Docker、不生成测试目录。依赖包括 Python、Node、既有完整封存基线及同目录 staged 测试 helper；fresh clone 若缺历史封存目录会前置拒绝，不能声称只克隆仓库即可运行。

`python -B ops/launch-release-20261112/test_stopped_template_handoff.py --local` 执行真实 Linux 回归，默认只在仓库 `.tmp/stopped-handoff-validation-<uuid>` 保存工件。Docker 必须是本机 `desktop-linux` 的固定 npipe；仅使用已缓存、固定 ID 的 Python 与两种 PostgreSQL 镜像及缓存 Docker CLI，不拉取镜像。运行前验证全部输入，结束后复核来源 pins 和原基线。

预提交工作副本可以设置 `IDO_HANDOFF_TEST_MODULES` 为实际 ops 目录，设置 `IDO_HANDOFF_TEST_ARTIFACTS` 为指定工作区的 `.tmp` 目录；这些只影响测试源选择和工件位置，正式运行库不读取它们。正式路径复跑应清除两者。测试不依赖旧实验目录或手工生成的 116 树。

测试使用随机部署 ID、合成 authority 和凭据、独占两份测试卷。110 树只装入控制器私有 tmpfs；116 树通过随机 root 管理目录供真实原启动器绑定。源码先按固定历史 pins 认证，再作显式测试命名空间映射，并重算测试模板、manifest、plan 的基线引用；这些摘要绝不作为服务器 pins。测试记录精确区分原始派生来源与隔离后的测试摘要。

旧 110 全栈没有在此测试中运行；夹具通过它的真实原 Journal 初始化合成 stopped 记录。两份卷是本次随机创建的测试新卷。因此本轮证明的是交接与新双库 owner 的组合路径，不能代替旧生产全栈受控停机、历史业务数据保持或实际服务器卷的验收。

实际回归包含 31 个场景：原 flock 对另一个进程生效；旧 Journal poison、新 Journal 实读；intent/状态/phase 拒绝；guard 各阶段拒绝；实际 file fsync、replace 前异常、replace 回执丢失、directory fsync 异常；unknown 与临时名称被替换并存；末端 guard 改 state/phase 后再次拒绝；以及真实 110 stopped → handoff → 116 runner → 两库健康 → 停机 → stop-only recovery。原 state 不经过 112。DB 测试保留原凭据解析、启动器、Journal、Attachment 和 runtime 配置校验，正常健康后才通过实际 UNIX datagram 发出 WATCHDOG，停机后发 STOPPING；没有 READY 或推广到全栈。

运行目录清理只接受独占 marker、完整文件清单与逐项摘要；只删除清单中匹配的文件并 rmdir 空目录。测试容器、网络和卷按随机 ID 与标签核对清理，禁止 prune、泛化递归删除或触碰业务卷。stdout、stderr、proof、来源 pins 和 cleanup-confirmed 均留在独占运行目录，失败不覆盖旧证据。

外部 root lease / writer 停写 guard 在此次组合测试中是明确标注的合成回调；它验证受信接口的调用位置与拒绝处理，不证明线上停写。此轮未包含真实 systemd 全链、旧主服务停止、关联 timer/service 处理、持久封存 intent、根租约与 owner 跨进程交接、覆盖记录、备份取回、迁移、promotion 或开放入口。因此 `systemdIntegrationVerified`、`writerQuiescenceVerified`、`activationAllowed`、`deploymentReady` 均为 false，不能把局部测试拼成上线验收。

服务器执行遵守 [经验教训与规则 R3](../../docs/handoff/经验教训与规则.md)：命令由用户执行。本轮仅本地组件与隔离测试，没有提供服务器激活命令。
