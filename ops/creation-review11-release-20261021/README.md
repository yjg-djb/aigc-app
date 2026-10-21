# 第11轮发布准备：多品类区域、质量诊断与商家后台

> 当前阶段：新增工艺和质量审核源码已完成，新API/引擎镜像已建好，线上仍为第10轮。本地已把数据库核对、现有设计读取和新旧工艺判断接成一次检查；完整查询、实际隔离容器及失败分支验证已通过。已从工具提交768103b6导出[单文件检查包](../../deliverables/creation-review11-release-20261021-process-observation-v1/README.md)，待用户执行。本次范围是新增工艺的旧版读取/执行差异，不是全库完整性审计。正式停止写入、备份恢复、维护交接及协调切换尚待实现和演练，`rolloutReady=false`。详见[本轮合并检查](process-observation-progress.md)。

## 范围与来源

目标是协调发布 API、AI 引擎及商家静态网页，承接新增区域工艺、非服装实测标尺和质量诊断。原5种区域工艺保留；新增精确名称为 `UV 打印`、`热升华`、`丝网印刷`、`烫金`、`激光雕刻图案`。`激光刻字`仍只用于 band/plate；不把一般工艺`激光雕刻`自动等价为区域工艺。

本轮不改支付、APP UI、原生SDK、移动端准入或安装包，不执行模型付费调用，不新增依赖，不迁移数据库。商家网页与消费者安装包是不同交付物，不能据商家网页完成而声称 APP 已更新。

依据：

- `AGENTS.md`、`docs/handoff/2026-10-20-claude-to-codex-handoff.md`、`docs/handoff/2026-10-21-codex-continuation-plan.md`。
- 第一批功能提交 `198ff9580a13e6e36b0527d3cc31498602b31622`，第二批功能提交 `9c0825e8df814013e3bb32c1572e653c639ffbd5`，离线评测提交 `5e996eaa40d7ae691e40b5188db73a1dde0c4c18`。最终镜像、网页和控制器的来源提交必须在后续产物清单中分别固定，不能用开发提交替代实际产物来源。
- 工作区存在此前的支付 WIP。导出须从审查后的完整提交读取并核对清单，不能把当前工作区直接打包，也不能覆盖、清理或顺手合入支付 WIP。

## 已有证据与尚无证据

### 本地已核实

本轮只读审查了第10轮 `derive-runtime.py`、`switch.py`、`database.py`、`retention.py`、`run-template.py`、`prepare-switch.py`、`test_switch.py` 及已保存 observed receipts；并通过 `git show` 阅读第10轮 API 来源提交的区域解析器。

前两批本地测试结果记录在10-21接续文档：跨语言20条合同通过、区域合成132测试通过、后续质量组合186测试通过、严格类型检查通过，以及三类各20条合成正例加13负例的1296条断言通过。这些结果证明对应源码和合成夹具路径，不证明部署、模型自然语言理解、审美提升、真实商家量尺、材料打样或手机真机验收；本次只读审查没有重新执行这些测试。

商家静态文件独立挂载和校验。第10轮保留旧 `management-web/` 字节，仅替换 API，引擎也未变。第11轮只替换 API 和引擎不能交付商家区域编辑器；新网页也不能单独提前上线到仍拒绝新工艺的旧 API/引擎。

### 父基线及本轮核验范围

下表的原始父值来自第10轮observed-image-receipt.json和observed-switch-live.json。2026-10-21用户回执已重核镜像、公开runtime/web字节、维护入口和当前执行；数据库迁移头、观看历史catalog、业务开关及认证checkout等仍只保留历史信息，须在正式预检重新验证，不将整张表泛称为已实时验收。

| 项目 | 历史父基线 |
|---|---|
| 运行目录 | `/srv/ido-mobile-candidate-v1/creation-review10-20261020-v1` |
| 运行 manifest SHA-256 | `134da01ef409aa50cb8a3861512f3b7a4c9b0996049d2c4b8cc2a050b70fa6b0` |
| runtime template SHA-256 | `bdef42c9662ff672a778abe4946ff25aa9f1a5fe4f30012e078b40da5d8be6e6` |
| API 镜像 ID | `sha256:f75c1fc8c360a8661b52e093ef82c4edba600a71affecf2d532dab037d2a2f37` |
| API 来源提交 | `185e140a586dbfd07561ea8b4ee8efc74b1aa9fb` |
| 引擎镜像 ID（沿用第9轮） | `sha256:efc51913a7ef432cbbd7a867d324188237f67cbdd72c58b740b0a08384e67d49` |
| 引擎来源提交 | `72f56d825eb9724bd47c2dcf6f92e37c156c98a2` |
| served web manifest SHA-256 | `1bf10ce0fb8f23af07751eb24513c149b3d7c633f29eb472d48c8af6f06687d1` |
| 第10轮发布控制器提交（历史） | `6823496e2f3b1ec1ee3ce0a7c8b4da8cba8c740f` |
| 上次切换目录名 | `creation-review10-switch-20261020-v1` |
| 清理 timer | `ido-creation-review10-retention-34bcd68236c945dcaa6c181b1d505867.timer` |
| 迁移账本头 | `0138_designer_order_intents` |
| 第10轮新增旁表 | `viewing_history`，回退也保留 |
| API 开关 / checkout | `VIEWING_HISTORY_ENABLED=true` / `commerce-checkout-v2` |

第10轮记录明确尚未验证：登录后的观看历史记录/列表/清空、首次定时90天清理、认证支付链路及新 APP 真机界面。本轮不能把历史 `viewingHistory=true` 扩写为这些验收已通过。

### 本轮维护修复的独立证据

`observed-parent-partial.json` 保存部分父基线与首次清理失败的截图证据；`observed-retention-install.json` 保存临时目录修复的安装回执。后续 `observed-retention-acceptance.json` 保存用户单次手动运行的验收：`retentionVerified=true`，推荐会话及观看历史删除计数均为0，service成功退出，timer仍active/enabled。它只证明该次手动验收，不能代替完整父基线、自然定时触发或未来每日运行的证据；仍为 `rolloutReady=false`。

v2对当前维护入口另设精确基线，保留上表的历史发布控制器和全部镜像、runtime、web及unit基线：

| 维护修复项目 | 固定值 |
|---|---|
| 已提交候选产物 | `2695451d2af2965172b71cd4a7e2bb2618632dc0` 中的 `deliverables/creation-review11-release-20261021-retention-repair-v1/maintenance.py` |
| 维护入口 | `/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867/creation-review10-switch-20261020-v1/maintenance.py` |
| 维护脚本大小 / SHA-256 | 127444字节 / `c13bd118a90cdd809a5b602c22899931608e474d454fe6776004237b5185b8c2` |
| 维护修复控制器提交 | `39b09227d344c52cfb43e08d7da7980337dfce3c` |

发布控制器与维护修复控制器用途不同，不能把旧发布回执改写成新控制器，也不能把修复安装记录称为第11轮发布成功。

## 第一阶段：只读基线核验

由用户在服务器执行本轮导出的只读核验包，并返回脱敏结果；代理不连接服务器。读取 `.env`、解密凭据、输出完整 live-runtime、打印完整 Docker inspect 或任意 journal 均不属于交付内容。

核验包只输出明确白名单字段和摘要，覆盖：

1. 实际运行 API / engine 容器的精确镜像 ID、运行和健康状态、挂载绑定；不能只查“镜像已存在”。
2. 父公开运行 manifest、template、静态 web manifest 及其列出的文件摘要；所核验公开子集的路径、字节数和摘要同时吻合，拒绝缺失、符号链接或运行目录漂移。保留 `allRuntimeFilesVerified=false`，不能把公开子集通过称作完整运行目录已核验。
3. 第10轮 API 父证明、第9轮 engine 父证明及核验器定义的额外关键文件检查。证明须由固定镜像内实际离线执行返回，不能从旧 JSON 拼出成功值。
4. 第10轮 retention timer 的 enabled / active、unit 文件与 drop-in 状态、计划时间；原service/timer字节摘要保持不变。额外核验上表的修复后维护入口：固定路径、root所有权、0400权限、精确大小及摘要，并拒绝入口或父路径中的符号链接及不安全目录。
5. 只读取当前boot的有限journal，将记录与最新service主进程PID、执行开始单调时间关联。完成日志必须恰有六个字段：`status`、`controllerCommit`、`retentionDays`、`viewingHistoryRetentionDays`、`pruned`、`viewingHistoryPruned`；状态须为 `creation-review10-retention-complete`，控制器须为固定修复提交，保留期须为30/90天，计数须为非负整数。仅保留白名单结果，不输出任意日志或用户数据。不能拿旧控制器、旧PID、先前成功记录或busy跳过充当最新执行成功。

v1的 `maintenanceScriptContentVerified=false` 和 `lastPrune.status=observed` 是历史工具的核验限制：它只检查unit，并观察过符合计数字段的有限日志。v2增加修复脚本内容和最新执行证据检查；已有v1结果不能改标为v2已核验。

v2输出格式为 `ido-review11-parent-baseline-v2`，把源码与运行基线核验、维护执行证据分别报告。若固定镜像、公开runtime/web、unit及修复脚本均验证通过，但最新执行日志缺失、最新执行失败或busy跳过，状态为 `creation-review11-parent-baseline-partial`，仍独立显示 `runtimeAndCodeVerified=true`，`baselineScope=runtime-and-code-only`，并列出维护执行证据缺口。只有最新执行状态及完整修复日志也吻合，才报告 `creation-review11-parent-baseline-confirmed`，`baselineScope=runtime-code-and-current-retention-execution`。这两种状态都保持 `rolloutReady=false`；核验包不会启动清理服务或补跑prune。

修复入口通过后，`retention.maintenanceScriptContentVerified=true`，其固定路径、大小、摘要及来源保存在 `retention.maintenance`。`retention.currentExecutionObserved` 单独表示是否观察到当前boot、最新PID和执行开始时间对应的唯一完整成功日志；`lastPrune.status` 为 `observed-current-execution` 或 `not-observed-in-bounded-journal`。`naturalTimerExecutionVerified`、`manualAcceptancePerformed`、`futureTimerReliabilityVerified` 保持false：该只读核验本身没有执行手动验收，也不冒认自然定时运行；此前已完成的手动验收仍由独立receipt证明。

文件缺失、父证明失败、摘要或权限不符、绑定漂移等基线问题应拒绝核验；不能为了得到confirmed而改固定值或跳过检查。该包不完整验证数据库schema/身份、TLS余量、admission、活动任务、备份恢复、所有systemd运行绑定或新产物，也不判断最新成功执行是否由自然timer触发，因此不等价于正式切换preflight。

已收到本包范围的confirmed回执，可以继续来源导出与离线证明准备；仍不得填造第11轮镜像 ID、runtime 指纹、`observed-image-receipt.json` 或 `observed-switch-live.json`，不得把历史截图复制为本轮 receipt，也不得给出可直接切换的结论。

## 观看历史与日清理

第11轮不重装第10轮旁表，不运行 `viewing-history-install.sql`，不调用 `DATABASE.install()`，不修改迁移账本。`viewing_history` **必须已经存在且完整 catalog 与固定期望一致**：表、列、索引、约束、owner、RLS、授权均核对；仅 `to_regclass` 非空不够。缺表、schema漂移或权限变化立即阻断，不能现场自动建表掩盖父基线不成立。

正式切换前、关闭写入口后、新服务重开前、恢复旧服务重开前及维护任务内都要核验该表和原推荐表。保留 `VIEWING_HISTORY_ENABLED=true`，无论前向或回退都不删表、清表、关闭历史能力，也不以“无migration”暗示没有维护写入。

清理窗口保持：推荐会话30天、观看历史90天，每日北京时间04:20加最多600秒随机延迟，`Persistent=true`。核对第10轮执行日志中 `viewingHistoryPruned` 与 `pruned` 的非负整数结果及成功结束；计数为0可以成立，字段缺失不成立。已有一次手动运行成功的独立回执，下一步只读核验，不重复prune。上线时立即清理、手动验收和随后自然timer触发是不同证据，前两者不能代替首次自然日清理记录。日志缺失、最新失败或busy跳过须明确标为未验证或需处理，不能借更早成功记录放行，也不能手工触发删除来伪装自然日清理证据。

后续第11轮控制器须接管两个窗口：新 timer 先安装为禁用；切换成功后关闭并确认第10轮 timer inactive，再启用并核对第11轮 timer，避免两个任务同时执行。旧维护入口绑定旧 runtime，不能只保留它 enabled 却让它在新 runtime 下持续失败。回退完成须恢复经字节核验的**第10轮** timer及其修复后维护入口；入口仍须匹配上述 `c13bd118…` 固定候选，不得覆盖回原临时目录存在问题的旧脚本。外来 unit、drop-in 或维护脚本不得覆盖；任一状态不明则停止并保留现场。

## 正式协调发布必需条件（待实现和演练）

### 固定来源与产物

- API、engine、商家 web 各有完整来源提交、导出文件清单和内容摘要；Web 的实际 served manifest 与所有引用资源摘要须进入新 runtime manifest，不能仅检查首页200。
- 新旧 API 和新旧 engine 四个精确镜像 ID 均可用，分别运行父证明和新证明。第10轮 API 用其实际父验证器，第9轮 engine 沿用实际 `successor` 验证协议；第11轮新证明验证完整来源覆盖、允许的层/配置差异及模块运行，不以标签或源码分支代替。
- 镜像内自检采用 `--pull=never`、`--network=none`、只读、无额外 capability、受限用户与资源；不调用支付或模型。实际构建和证明回执返回后再固定新 ID。
- runtime derivation 须显式允许 API+engine+web 的受审变更，反向还原后与父模板比较。环境开关、挂载权限、网络、限额、数据库卷和入口配置等未授权差异拒绝；不能沿用第10轮 `agentUnchanged=true` / `webChanged=false`。
- 工具和控制器从已提交字节导出；sealed bundle 的精确文件集、sha、大小、读取权限、无符号链接、root所有权、持有文件描述符及TOCTOU防护保留。源码 `releaseSha` 不可单独充当本轮镜像身份。

### 完整 preflight 与关闭窗口

第10轮 `run-template.py:preflight` 只检查 progress、旧 complete、目录和镜像存在性，没有跑 `Host.check()` 的完整检查。第11轮不能直接沿用它的 `preflight-passed` 名称宣称所有条件满足。

正式 preflight 和真正切换前都必须在受控lease/锁下检查：

- 实际宿主、执行身份、上次完整完成记录、无 failure / recovered / recovery-required、新操作目录未占用；progress revision、execution ID、authority、selected runtime、template、绑定和文件指纹一致。旧 `complete.json` 必须与第10轮 `complete_record('after')` 精确吻合，不能照搬第10轮脚本中第9轮的父值。
- API/engine/web 已验证父基线，startup TLS证书有效期及操作时间余量足够；新旧运行读取器、单元/drop-in、挂载和健康检查通过。
- 数据库绑定、system identifier、DB OID及迁移头一致；推荐表与观看历史表 catalog 已存在且一致；新数据回退兼容检查通过。
- 活动生成、设计、文字、个人任务、支付查询、退款和退款指令等为零。旧控制器仅对已取消且未付、双重过期超过1小时且无查询任务的不可付款记录有受限容许；不能放宽为忽略所有待支付，不修改支付记录。
- 关闭入口后再次核验无活动写入/任务，做加密备份并在隔离、禁网络临时容器恢复验证，逐表指纹比较和备份前后身份核对通过。第11轮只做备份恢复演练，不附带建表升级。准备阶段失败不改变旧服务；若已进入停止写入窗口，失败须保留关闭或按已验证状态机受控恢复。现有supervisor停止会移除DB容器，受控接管方案见[当前发布检查进度](release-gates-progress.md)，不能继续查询已经移除的旧容器。

先证明关闭机制覆盖商家模板写入、生成提交及后台任务等所有本轮相关写路径。仅有 AI admission 标志关闭，尚不能推断全部后台写入已被阻断。

在同一受控关闭窗口选择完整新 runtime：API镜像、engine镜像、管理网页挂载、模板/manifest绑定及相关单元同步改变；不允许部分打开。新 runtime 启动后验证实际镜像、网页资源和服务健康、checkout、图库、定制字段、观看历史路由、DB schema、timer计划以及新工艺的离线合同证明。匿名401/404探测只证明路由边界，不能替代登录后观看历史验收或真实商家保存。

保留单次启动、单次受控恢复、最长操作窗口和失败关闭保护；任何不确定状态不盲目重试启动。新服务重开后若检查失败，先关闭写入口并执行下一节的数据兼容检查，再决定可否重开旧服务。

## 回退硬条件：保留数据并拒绝不兼容旧服务

已核实第10轮 API 源码 `185e140a586dbfd07561ea8b4ee8efc74b1aa9fb:server/context/design-zones.ts` 仅接受原5种 area 工艺。`designZones()` 遇到任一未知工艺会丢弃**整条区域**；`resolveManufacturingConstraints()` 调用该解析器，之后该区域无法进入受约束合成。新旧工艺混在同一区域也会整条失效。旧引擎同样不能作为新工艺命令的兼容消费者。

这里的“丢弃”是读取后的规范化结果，不是只读API直接删除数据库JSON。当前模板保存会在省略 `design_zones` 时保留原值，显式空数组则清空；不能因此声称降级版本可正常编辑/生成，也不能用清空字段让回退检查通过。

**第11轮允许保存任何新工艺之前，必须实现并演练以下回退闸门：**

1. 回退先关闭并确认所有相关写入口，排空或明确阻断待执行任务；在同一受控状态下重查数据，不能用上线前的旧计数决定上线后回退安全性。
2. 以固定第10轮消费者合同核查所有相关持久化位置：至少 `product_templates.manufacturing_rules.design_zones`、制造约束快照、已编译合成指令及可能重放的任务/会话/生成记录。明确扫描集合和格式；草稿/停用模板也不能默认排除。报告仅输出计数、分类和摘要，不输出客户内容。
3. 任一新增工艺、新格式、旧消费者无法完整解释的数据或指令，或无法证明扫描完整/结果稳定，均**阻断自动恢复第10轮并重开入口**。数据保留原样，关闭状态下转人工处理或已验证的兼容修复；不得删zone、改工艺、降级为整图成功、丢任务或自动全库恢复来伪造兼容。
4. 只有兼容计数为零且扫描/写屏障/运行状态均可证明时，才可在同一回退动作中选择旧API+旧engine+旧web、恢复旧绑定，核验健康、既有观看历史schema和第10轮timer，再重开旧入口。仍保留第11轮文件、失败记录及数据供审查，不删除数据库卷。
5. 如采用兼容恢复版本而非原第10轮镜像，需独立固定来源与产物、离线验证并另给可审查操作；它不能冒名为原镜像回退。备份恢复只作为独立人工恢复方案，不是默认自动回退步骤。

因此第10轮“失败后直接 `restore_old()`”逻辑不能原样继承；一旦新写入可能发生，回退恢复服务也受数据闸门约束。不能只在 README 提醒风险而让控制器无条件重开旧版本。

## 完成判定与下一步

本次先交付只读核验包和本地 source readiness，保持 `rolloutReady=false`。收到真实核验结果后依次：固定父基线；完成API/engine/web来源导出与离线证明；由用户执行构建并返回实际产物回执；实现数据库保留和数据回退闸门；完成协调切换/恢复演练；再生成供用户审查执行的正式预检及切换包。

至少要补的演练：父文件/镜像/网页漂移拒绝，观看历史缺失及catalog漂移拒绝且无DDL，timer交接及失败恢复，三产物部分切换故障，恢复仅一次，准备失败不触碰旧服务、停止窗口内备份失败保持关闭或受控恢复，新工艺JSON/快照/任务阻止旧服务重开，验证器结果缺失或篡改拒绝，以及全过程不输出秘密。演练使用一次性Linux容器和固定夹具，禁止在实际部署宿主执行测试；真实私有运行副本只在本机忽略目录保留。

正式上线回执须分别记录：控制器/来源提交、实际镜像和web摘要、runtime/template指纹、DB schema保留、timer所有者与两个清理窗口、入口状态、恢复/失败记录、已执行探测和明确未验证项。没有实际结果的字段不填成功。新 APP 构建、真机界面、认证支付、真实模型及制造验收仍需各自独立证据。

## 本地工具与交付方式

- `source-inventory.py <commit>` 仅读取 Git 中已提交的业务源码，核对 API 2处修改、engine 6处修改和1处新增、商家网页3处修改。历史网页公开资源只用于固定父来源，报告仍为 `currentLiveVerified=false`。
- `prepare-readiness.py <commit> <destination>` 从该提交封装核验脚本和来源清单，不启动容器、不连接服务器。输出文件已存在且内容不同则拒绝覆盖；相同参数与证据可重复导出。
- v2导出固定文件名 `creation-review11-host-baseline-v2.py`。先将该文件上传到 `ido-staging-app-01` 当前Linux用户的主目录，再在Bash执行同批导出的 `01只读核对线上基线.txt` 短命令。命令核对脚本的固定SHA-256和字节数，并执行刚核对的同一份内存字节，不在核验后另行重读路径；不能从其他目录同名文件或另一次导出混搭执行。
- v2交付不再内嵌gzip/base64长命令，也不依赖Windows辅助脚本。具体脚本摘要和大小以该批 `preparation-handoff.json` 及导出短命令为准，不使用占位值或手动放宽检查。命令随后执行固定宿主检查，只输出核验结果或封闭错误码。
- 核验会从已存在的固定镜像启动3次临时离线证明容器，禁止拉取、禁网络、只读，不更换运行服务，不启动retention service，不执行清理SQL。
- `expected-parent.json`、`source-inventory.json`、`creation-review11-host-baseline-v2.py` 和 `preparation-handoff.json` 供审查；后者记录实际源码提交及各文件摘要和大小。它们没有用户数据、环境文件或私有运行副本。v1的 `host-probe.sealed.py` 和旧内嵌命令仅是历史交付，不能替代v2上传文件。

v1历史本地验证：来源清单10项测试通过；Linux缓存镜像中的宿主核验与引擎父文件核验34项测试通过；7份Python源码通过Ruff检查和格式检查。Linux测试使用 `ido-engine-test-tools:local`、`--pull=never --network none --read-only`、源码只读挂载及临时测试目录，不拉取或构建镜像。Windows缺少创建符号链接权限，相关拒绝测试在Linux执行并通过，未弱化测试。

这44项是v1历史测试结果，只证明当时工具对离线夹具的行为，不能计作v2新增检查已经通过。v2的最终工具提交和验证结果须随本批交付单独记录。真实父引擎镜像不在本地缓存，实际镜像证明和本轮宿主状态必须由服务器返回结果，不能用测试镜像或本地历史副本替代。

## v2修复后基线交付完成

工具来源提交`631f201c90eafcd9560931a756e0b5f4a7f4556c`；[交付说明](../../deliverables/creation-review11-release-20261021-preflight-v2/README.md)。新增维护内容核验、当前boot和当前服务进程的日志关联、结束时unit/timer复核，以及上传文件短命令。缺少当前维护执行证据报告partial，不重复启动清理，`rolloutReady=false`。

本批`test_readiness.py`共40项Linux离线测试全部通过，无skip；修改的3份Python文件通过Ruff检查及格式检查。使用已有缓存镜像、禁拉取/网络、根文件系统和源码只读、临时合成目录；全部服务命令由替身截获，没有真实服务器或数据库操作。独立审查通过。

根代理从上述完整提交实际导出v2，并验证重复导出逐字节一致、v1全部父pins除candidateCommit外保持、封装EXPECTED与expected-parent.json一致、各文件摘要及命令内层Python编译；Bash语法检查通过。源清单来自Git提交，不读取工作区支付WIP。上传脚本SHA-256：`869794f72ed545e39810392cbaefaebd99dbfde748bc82e1d5a408c3b56d0385`。这些是本地工具和产物验证，当前服务器完整基线结果仍待用户执行后回传，不能填造线上confirmed回执。

## 上传位置已确认与基线命令失败诊断

用户将核验脚本放在`/home/ecs-user/display-repair-20260923-v1/creation-review11-host-baseline-v2.py`。文件大小33459、SHA与固定v2一致，已越过上传校验，后续返回`creation-review11-parent-baseline-refused / REVIEW11_COMMAND_FAILED`。证据保存在`ops/creation-review11-release-20261021/observed-parent-refusal.json`；墙钟时间不可得，未推测具体失败命令。上传子目录只使最初HOME路径找不到文件，不要求移动、清理旧目录或重新上传。

此次回执servicesChanged=false、databaseWrites=0；已有单次清理成功验收保持独立，不重复prune。失败来自某个外部命令非0返回，完整基线仍未确认；此结果不能替代第11轮发布成功。

新诊断工具`diagnose-parent-command.py`来源`68d8bc9f7d65778641e897e1571e42b2eae7a3bb`，交付位于`deliverables/creation-review11-release-20261021-command-diagnostic-v1/01定位基线核验失败步骤.txt`。使用原上传文件及固定SHA，仅以受限subprocess代理记录既有白名单命令的阶段、返回码和封闭错误码；原参数、隔离限制、退出语义均保留，不自动重试或修改服务。原合法完整基线结果可随诊断保留，避免成功后要求用户再次执行。

15项聚焦Linux离线测试通过、无skip；两份Python源码通过Ruff检查和格式检查，独立审查通过。测试使用已有缓存镜像、禁网络/拉取、只读源码和临时合成文件，真实subprocess操作被替身截获。命令从完整Git提交生成，明文命令AST与源码相同，Python编译及Bash语法通过。助手未连接服务器或执行线上诊断；尚待用户返回诊断结果，rolloutReady=false。

## Docker inspect 首步失败与本地模板修复

用户回传本轮诊断：commandsObserved=1、failedPhase=docker-inspect-api、returnCode=1，完整基线仍refused；精确JSON和截图摘要保存在[诊断观测](../../ops/creation-review11-release-20261021/observed-parent-command-diagnostic.json)。API/engine镜像自检、引擎父文件证明和本轮retention观测尚未执行。errorCodes为空仅表示没有提取到白名单错误，不表示stderr为空；截图未直接证明线上具体根因。

本地真实Docker合成容器复现了核验模板缺陷：首字段`.Id`触发原始JSON兼容路径，缺少Health时随后`.State.Health`读取失败；此前简短健康检查可正常返回null与该行为一致。永久源码修正只将`.Id`改为`.ID`，不改变身份、镜像、labels、挂载或健康要求。根因机制参见Docker官方[inspector.go](https://raw.githubusercontent.com/docker/cli/master/cli/command/inspect/inspector.go)。本地复现与线上阶段高度匹配，线上效果仍需下一次核验回执确认。

检查点codex/checkpoint-inspect-template-fix-20261021指向a9337846a8bc3e5d09ca3dad0087d3d13c088252。交付将固定原上传文件及完整SHA，在内存进行唯一一字符修正并核对修后全文SHA，再执行同一份已核对字节；原上传文件保持，不要求重新上传。既有EXPECTED、引擎证明、业务candidateCommit与所有父基线pins保持；修复工具来源提交须单独记录。助手不连接服务器、不启动清理、不部署服务，rolloutReady=false。

## inspect模板修复交付完成

工具提交`4df62dc8bbf54b39ca21e5f4351a747ce0344080`，交付目录`deliverables/creation-review11-release-20261021-inspect-fix-v1`。原v2封装只改偏移16182的一字节d→D，修后SHA为`5f36e10b5fce2b677f9e3812d1bb89d9de9711af8effcac5ef6315a1cedbd5e5`；原文件固定路径、大小/SHA/文件身份校验以及修后全文SHA验证均保留，仅内存执行，不写回上传文件。完整来源身份见本包manifest，不冒称新的业务candidate提交。

本批新工具13项Linux聚焦测试及基线40项回归通过。真实Docker formatter两种合成容器回归通过：无Health时原模板exit1、修后exit0/null；有Health时两者exit0且完整结果相同；labels、完整Mounts投影及只读挂载验证，临时容器已回收。工具和精确本地结果分别保存在check-inspect-format.py、local-inspect-format-regression.json；这些不是服务器证明。

已从完整Git提交导出并验证重复导出字节一致、单一字节/AST赋值差异、全部文件摘要及命令内层Python编译。线上首步修复效果与后续完整基线尚待用户执行回传；未更改线上服务，不重新prune，rolloutReady=false。

独立审查通过；导出的完整命令在本机缓存容器中通过Bash语法检查（仅bash -n，未执行核验脚本）。回归工具源码摘要与实际结果报告已复核一致。

## 父基线核验已通过，进入三端源码导出

用户回传2026-10-21T04:00:02.815067+00:00（北京时间12:00:02）的完整JSON，status=creation-review11-parent-baseline-confirmed；精确观测及执行来源见observed-parent-baseline.json。API与engine父证明均匹配；58份公开文件含51份网页资源、6个待替换引擎父文件及1个新增文件不存在、维护内容/unit入口和当前执行成功记录均通过。三个容器running，health均null，不能表述为显式健康检查已通过。这里的运行代码基线不包含全部私有配置。

此次执行使用原v2上传文件33459字节/SHA869794…，只在内存执行一字节inspect修正，再校验effective SHA5f36e10b…；original business candidate仍为631f201c90eafcd9560931a756e0b5f4a7f4556c，修复工具来源4df62dc8bbf54b39ca21e5f4351a747ce0344080，不能把实际执行冒称原脚本未修正直接成功。

清理当前PID1769229和启动/日志单调时间关联成功、30/90天窗口及计数0/0已核对。此次仅读日志，不重复维护；独立手动验收仍是observed-retention-acceptance.json，不新增自然timer或未来可靠性证据。

检查点codex/checkpoint-release11-sources-20261021指向aaa6415f7ea2a93e1f3f0c64042ed693dad66d6e。接下来从已提交业务candidate导出API2文件、engine6改1增及商家web完整构建输入闭包，同时生成完整域文件摘要，绑定本次观测。工具来源与业务来源分开，不读取或合入支付WIP。该阶段不构建镜像/安装包，不连接服务器，不生成可切换命令。之后仍需镜像内新旧证明、web实际构建、数据库/写屏障/备份/新数据兼容回退及协调切换演练；rolloutReady=false。

前文“尚待回传”等句子保留为各阶段历史记录，以本节及README顶部当前状态为准；旧观测回执不改写。

## 三端源码包已导出（尚未构建）

工具来源`8bb52f471d1d61e4e7bf3f6f6cf42d0ac83e6fa0`，业务来源固定`631f201c90eafcd9560931a756e0b5f4a7f4556c`；交付目录deliverables/creation-review11-release-20261021-sources-v1。绑定成功父基线回执c0749e710…及其SHA，历史source-inventory原样保留。API完整586文件清单/2文件payload，引擎完整168文件清单/6改1增payload，商家web完整334份管理入口构建输入；未读取或合入工作区支付WIP。

24项新导出器聚焦测试通过，相关Ruff/格式检查及独立审查通过。根代理从完整提交实际导出两次，字节及元数据一致；压缩包1515720字节，SHA`eb0867bd58e9e86e8d65f793eb0152f5f6e11c84d2fbdca336bbf95ed81d74e9`。内存逐成员核对全部文件与manifest/来源一致，归档成员均普通文件，固定排序、owner/mode/mtime及gzip元数据，不解包到服务器。

web闭包包含自动加载的postcss.config.mjs、Tailwind完整src扫描、实际外部共享客户端、预算检查和固定builder；管理模式publicDir/envDir关闭，不读取.env、不下载外部字体。该输入闭包不承诺全仓tsc或构建已通过；真实构建仍待进行。

引擎工具链实际仅有两版相同的pyproject.toml；backend/uv.lock与backend/Dockerfile在父版本和候选中都不存在并固定检查缺席。初次真实导出因错误要求两份不存在文件而停止、未产出交付目录，随后按实际Git布局修正并补测试。pyproject的宽版本声明不是安装锁，不能代替后续固定父镜像继承及实际依赖后验。

引擎Git全168清单不等于当前镜像全树已验；原R9 proof只覆盖13项，本轮父probe额外核6替换文件（其中3重叠）及1新增不存在，现有父文件联合直接证明16项。后续覆盖前须补齐全167父文件来源核验，覆盖后7个新文件精确LF，其余161继承项采用明确的受审行尾策略、二进制exact，未知差异拒绝。新镜像必须自己的来源/模块证明，不能覆盖后复用旧R9 successor的旧hash证明。

本阶段不生成可切换命令：newImages=null、imagesBuilt=0、webBuilt=false、deployed=false、rolloutReady=false。下一步准备并验收新旧镜像/网页证明，之后才实现完整DB/写屏障/备份恢复及新数据兼容回退闸门。保持观看历史schema、修后旧维护脚本及30/90天规则，移动安装包继续暂缓。


## 镜像执行包与商家网页构建完成准备

检查点codex/checkpoint-release11-build-prep-20261021指向aa1f58901436723abdc05c31ff9ad00dcd10fd98。镜像工具提交10533ffc414d68e53adb82250be75d6c4ceb75f6，网页工具提交56569ebb9382748cf78d496a60943493f093a402；业务来源仍固定631f201c90eafcd9560931a756e0b5f4a7f4556c。

[镜像交付](../../deliverables/creation-review11-release-20261021-images-v1/README.md)提供归档、启动器、两份直接复制到服务器Bash的明文命令。API全586文件/2覆盖，引擎完整167父证明先于构建，168 successor证明包含6改1增与合成语义检查；源码、镜像层继承、运行配置、来源标签、现行服务前后状态均核验。当前仅本地工具测试与封装验证完成，服务器镜像ID未知。具体测试/限制见交付证据，不将通过的mock测试改写为线上证明。

[商家网页交付](../../deliverables/creation-review11-release-20261021-web-v1/README.md)已实际构建：固定334源输入，93个包/6565份文件匹配锁文件、本地store index与CAS，重建依赖图并前后复核；1746模块，51产物文件加manifest，入口gzip13241字节、首屏JS80093字节、首屏CSS27815字节，预算通过。17项工具测试、ESLint、Node语法与独立审查通过。这里的本地缓存校验不等于重新下载验证registry tarball，也不是OS级完全隔离；未做浏览器交互验收、全仓tsc、部署或APP构建。

本阶段尚未连接服务器或执行真实镜像构建/部署；保留已有31个跟踪WIP文件，未合入支付修改。新网页不可单独先上线，接下来须收集真实镜像回执，再实现并演练完整数据库、维护交接、写入口、备份恢复及新数据兼容回退准入。历史段落保留当时状态，以本节和顶部为准。


## 引擎全量父树检查拒绝，构建尚未开始

用户截图显示镜像任务启动成功，随后service为failed/exit-code/ExecMainStatus1；停止在engine-full-parent-proof，CREATION_REVIEW11_ENGINE_TREE_MEMBERSHIP：observedFiles165、expectedFiles167、unknownFiles0、missingFiles2。buildInvocations0、knownImageIds空、imagesVerified0、servicesChangedfalse、databaseWrites0。完整转录与截图摘要见observed-image-parent-refusal.json；截图无墙钟时间，不推测时间。先前运行基线与旧API/R9证明通过是固定控制流推断，不能据此宣称整个Git父树已核验。

检查点codex/checkpoint-review11-parent-tree-diagnostic-20261021指向48a055b2c19d3e2f1e4945a1dc6b5d3bd4a5471c。保留失败任务和原包，不重复启动、不删除任务目录、不把预期文件数直接改成165。下一步复用两份已核对字节的工具，在固定父镜像的无网络、根只读、uid1000临时诊断容器内列出缺失白名单路径，并校验所有已存在白名单文件摘要；未知路径只给计数，不读取或输出私有配置。会创建并删除一个本次诊断容器，不构建镜像或执行应用、数据库、维护逻辑。历史镜像的未发布范围需与诊断结果对照，不能仅凭文件数差异就将两文件补入镜像。

来源复核已完成：engine-parent-provenance-audit.json按277bd84b旧基线和10个已提交正式交付包重建165文件；相对72f56d8的167文件，候选缺失为image_validation.py和validation_owner.py，候选旧字节为router.py和main.py，其余163文件源码LF一致。历史构建明确未发布b8429623的媒体校验改动；此为Git/交付包来源重建，不冒称当前镜像哈希已核验。诊断另输出已知变化文件实际bytes/SHA，收到后再对照这些预先存在的旧pins。

诊断7项Linux缓存离线测试、Ruff/格式和独立审查通过；真实封装verifier与固定Git167文件夹具删除合成2项后，正确给出165/167与精确缺失名单。证据见local-engine-parent-diagnostic-verification.json，合成测试不等于线上缺失名单确证。诊断只复用原任务中的已核对工具，不修改旧交付包、原manifest、构建门禁或失败回执。


## 完整诊断已回传：按历史组合来源修正v2

observed-engine-parent-diagnostic.json保存用户截图的完整转录：165个现存文件、162匹配、3个变化、2个缺失，未知/不可读均0，依赖版本通过，未构建/改服务。router.py与main.py分别是277bd84b旧Git字节的CRLF形式；capability_manifest.v1.json是277/72f/631三版相同JSON的CRLF形式，仅换行变化。具体bytes/SHA及独立Git重建见engine-parent-reconciliation.json。

v1错误在于把完整Git树误当作曾有意排除媒体功能的镜像树。v2固定sourcePolicy，继续要求两媒体模块在父、新镜像中缺席，router/main继承旧277来源，只有上述JSON额外接受由Git预计算的LF/CRLF；不得泛化为所有JSON或未知摘要均可接受。Git审计范围仍167/168，实际运行证明165/166，新增内容仍限6改1增，159项继承。旧交付与失败证据保留，不修改源代码来迎合错误清单，不启动未发布媒体功能。最终v2构建工具与交付来源须另记。


## v2镜像包已交付，等待新的服务器构建回执

工具提交0980bcc4c075ef2a8be096bd0fa19a23123359bd，[v2交付](../../deliverables/creation-review11-release-20261021-images-v2/README.md)。业务候选仍631f201c90eafcd9560931a756e0b5f4a7f4556c，sourcePolicy明确旧277入口、两媒体模块缺席及唯一JSON换行例外；固定Git审计167/168与实际运行165/166分别报告。源包、API2及engine7业务payload字节不变；完整新父证明仍先于build，未知/缺失/变字节拒绝，旧证明不能替代新证明。

38项构建测试、20项引擎测试、真实固定Git组合165/166及合成语义回归、Ruff/格式和独立审查通过。二次导出5份产物逐字节一致，19成员封装及命令语法通过。没有新建业务镜像或连接服务器；既有API与传输证据作为历史记录明确标注未重跑。详细限制和来源见交付报告。

v2归档146756字节/SHA 891ec64274a5a79171a9ec3b4b6c7907b66a69d89d2b59acf2734f430b772e52，启动器8101字节/SHA 51d20ccb5bde4768ce40ca814d99a6cc3ab864ab8b1058cb2b8cbb0ed51941c3；新任务ido-creation-review11-images-0980bcc4c075，独立于失败的10533ffc414d任务。旧包/任务/回执不删、不改、不重启。下一步由用户上传两文件到/home/ecs-user并执行本包明文Bash；成功回执返回后才推进正式切换准备。仍未完成数据库、写屏障、备份恢复、30/90天维护交接或新数据回退兼容演练，rolloutReady=false。历史段落保留当时证据，以顶部及本节为当前状态。


## v2镜像构建成功回执已收到

用户在ido-staging-app-01回传任务ido-creation-review11-images-0980bcc4c075：Result=success、ExecMainStatus=0、ActiveState=inactive、SubState=dead，status=creation-review11-images-built-not-deployed。完整截图转录与独立逐字段核对见observed-image-receipt.json；截图没有运行时间，不补造时间戳。

API新镜像sha256:43d08c995d2c296b7a14b089159aa1fbbfb50ee68f40f5450a34aca64ac65715；引擎新镜像sha256:261eb29af22158fae27e953539edb09929c76ca47dfb38d34bc1de97debed00d。工具0980bcc4c075ef2a8be096bd0fa19a23123359bd，业务候选631f201c90eafcd9560931a756e0b5f4a7f4556c；引擎仍明确历史组合sourcePolicy。三个完整proof与已封装输入精确相等。运行58份公开文件含51份网页资源保持原基线；不冒称全部私有配置已核验、真实模型/生产效果/认证结算/自然timer验收通过。

imagesBuilt=2、servicesChanged=false、databaseWrites=0、paidCalls=0、mobileBuilds=0、webBuiltByThisJob=false。新镜像仅已建成，现行第10轮服务未切换。检查点codex/checkpoint-review11-runtime-prep-20261021指向582b490fb954fe0dd4cb340a0393dc7bfd2e26cc。下一阶段先做纯运行目录衍生和只读预览，严格白名单更新API+engine+web并反向验证父配置；不提前运行旧版包含建表、立即prune或无兼容检查恢复的切换入口。

## 运行目录只读预览交付（2026-10-21）

工具提交 `17a5df4f1d1722c33c0f41d2de68fcd84b939c70`，交付 `deliverables/creation-review11-release-20261021-runtime-preview-v1`。`derive-runtime.py` 为纯内存转换；`runtime-preview.py` 固定读取父运行目录清单范围、镜像回执和公开网页，最终输出白名单摘要。`prepare-runtime-preview.py` 从完整提交读取证据和源码，封装时验证顶层字面量赋值；已修复内嵌deriver中同名SPEC占位符被误计数的问题。

19个衍生、27个预览/快照及17个导出测试通过；独立审查及Ruff通过。最终四份导出产物重复生成逐字节一致，Bash只做语法检查。封装脚本在本地历史私有runtime镜像上完成103输入内存预览，候选包含100清单成员加根manifest；原观看历史开关及启动源契约保留，公开脱敏报告位于交付目录。没有将私有runtime字节或候选runtime打包。

本次尚无线上preview结果，未切换服务。预览明确读取运行配置但不解密凭据、不输出原文、不写候选文件；只证明manifest-listed-files范围衍生，不能称为正式preflight或全运行目录实时验收。`switch-readiness-audit.md`区分已确认代码事实与待实现要求：第11轮禁止重装观看历史表和切换时立即prune；关闭edge不足以停止后台writer；备份和回退扫描必须衔接稳定写屏障，未知持久化读取面仍须关闭。


## 待支付到期条件只读核对命令已准备

数据库v2成功回执已保存；仅pendingPayments=2不能单独判断是否阻塞切换。本次工具从固定v2定义复用身份、文件/数据库绑定、账本、四表catalog及单次只读事务，在内存将活动查询换为旧R10到期筛选的两个计数；不改上传文件或服务、不触发取消/查单、不把匹配数当作渠道状态证明。原26项状态本次不复查，正式预检和rolloutReady仍为false。

来源与边界见payment-expiry-notes.md；10项包装器和10项实际PostgreSQL16.15合成测试通过。明文Bash命令见[待支付核对交付](../../deliverables/creation-review11-release-20261021-payment-observation-v1/README.md)，无需新增上传。执行前核验原v2的75683字节/SHA，最终命令已通过Python AST及Bash纯语法检查；尚无该命令的服务器结果。


## 现有设计检查容量修复 v2 已交付

用户最新诊断确认262条投影、序列化上界9403260字节超过v1的7MiB。已完成固定16MiB总预算和受限大小详情修复，单条1MiB守卫保持。证据与113项专项测试、两组真实隔离容器结果见 process-observation-progress.md 和 local-process-capacity-*-validation.json。当前交付为[检查包v2](../../deliverables/creation-review11-release-20261021-process-observation-v2/README.md)，工具提交 `d45f879f1e4ffecbba62f9c1ad3d394e29963184`。上传新文件后执行同目录命令；等待新的兼容性回执，仍未发布。历史交付与诊断保留。
