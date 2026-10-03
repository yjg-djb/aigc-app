# 输出审核闭环：服务器交付独立复核

审查日期：2026-10-03。审查基线：`6646e364ee4e55b9ca5c01b9aa287f86382f1c76`；业务源码提交：`5ca861241885e376ac192a7c23bd1f51d44963b3`。仅本地源码与已保存非秘密运行时证据；没有远程操作、镜像构建、数据库写入或安装包构建。本记录是部署方案审查，不代表远端已启用。

## 最小正确顺序

1. **先构建、再切换。** 将 API 和 Agent 都从当前运行的固定父镜像离线构建成新镜像。校验完整源码清单、父镜像层、原运行配置、旧契约、新输入规则和输出审核实现。两角色都通过才输出完整 ready 回执；其中一个失败不切换、不重试、不伪报整体成功。
2. 取得实际的新 API/Agent 镜像摘要后，再封装一次切换操作。固定旧/新镜像对、运行时清单与模板摘要、数据库身份、所有既有 schema checksum、新 schema checksum 和操作窗口；不猜测镜像摘要，不将此前 API-only 的未部署镜像误认为 live。
3. 对两套运行时分别复核 TLS、凭据读取器、缓存镜像和回退材料。继承 7 天叶证书有效期要求及 1,800 秒操作余量。关闭准入、确认空闲，保存并核验数据库备份。
4. **新服务启动前，显式安装并验证 `output_review`。** 新 API 配置开关为 true 时会在 ready 前核验新 schema，因此不能复用旧 saved-work 的“先启动新 API，再安装 schema”时序。
5. 新 schema 校验成功后，再停止旧运行时，选择固定的新运行时，同时更新 API 和 Agent，启动一次。启动成功后复核既有 schema、长期保存、输出审核、实际镜像、模板读取接口与健康状态，再开放准入。
6. 独立只读复核实际运行配置与数据结构。只有这一阶段成功，才声称功能已生效。旧 `needs_review` 的单任务修复独立进行，不混入上线，不批量处理 unknown。

当前代码未把以上步骤自动接成新部署流程；构建交付与安装/切换应分阶段准备。

## 不可原样套用的旧脚本

- `ops/designer-workspace/saved-work-rollout.py:99` 要求 saved_work 未安装，`:111` 限制 Agent 不变；`:198` 至 `:216` 在新 API ready 后才安装 saved_work。这是首次启用长期保存的专项策略，当前长期保存已经生效。
- `ops/designer-workspace/saved-work-delivery.py:57`、`:123`、`:124` 将上述 API-only 和 after-compatible-api-ready 策略写入授权范围，不能只替换镜像摘要复用。
- `server/candidates/agent-app-host.ts:96` 至 `:117` 在开关启用时先核验 output_review，再完成启动；`:128`、`:166` 在调度和就绪检查中继续核验。
- `ops/designer-workspace/derive-runtime.py:70` 至 `:82` 的现有派生只允许镜像变化。新增开关须精确允许 API 环境中 `AGENT_APP_OUTPUT_REVIEW_RESOLUTION_ENABLED=true`，重算模板/运行时摘要，其余字段保持固定。只在 shell export 不会改变封装运行时。
- `ops/designer-flow/rollout-switch.py:134` 至 `:140` 已有先备份/schema、再 stop 的基础时序可复用，但新安装操作需替换为完整 output_review 安装/验证，不能调用旧 workspace 安装器冒充。

## 安装操作与传输边界

`ops/designer-workspace/output-review-operation.mjs:59` 检查数据库身份；`:65` 默认只读；`:72` 至 `:76` 只有显式 apply 才在同一目标事务安装。`server/storage/postgres/agent-output-review-schema.ts:33` 至 `:44` 使用现有迁移 advisory lock、原迁移基线检查、事务安装、版本行及完整函数/约束核验。

新 checksum：`ee446770b123dda08f7d7b470d7913ef17260ca417e24882dee847f43dc80d32`。不改 0138、designer_generation、designer_workspace 或 saved_work 的历史 checksum。

该 operator 不负责关准入、空闲检查、数据库备份、构建、重启或开启开关。其原迁移校验是 agent runtime 子集；部署外层仍须校验完整实际 0138 与 generation/workspace/saved-work 身份和 schema。

当前 `ops/designer-workspace/saved-work-maintenance.py:56` 至 `:80` 通过 broker 取固定数据库凭据，并以 stdin 传给运行中 API 容器。旧 API 镜像没有新 output-review operator，不能直接对旧容器 exec 新文件路径。后续安装封装需选一个完整受测实现：

- 使用**固定新 API 镜像的一次性维护容器**，仅接已核验的 app-data 网络；只读文件系统、drop capabilities、no-new-privileges、固定入口，不启动应用 worker。沿用 broker→stdin，连接串不得写入 argv、Docker env、命令输出或磁盘。仅清理本操作创建的临时容器，保留结果回执。
- 或复用已有固定数据库传输，导出当前共享 SQL 并实现与 operator 等价的身份、锁、原 guard、安装事务、version row、函数/约束核验；不能只执行裸 SQL 后声称安装成功。

不建议先以 flag=false 启新运行时，再装 schema，再改 true 重启：这需要两份模板和两次启动，不能继续申报 `newStarts=1`。

## 配置与实际生效证明

- `server/candidates/agent-app-configuration.ts:39`：开关缺省 false；显式 true 才开启，非法文本拒绝。
- `server/candidates/agent-app-runtime.ts:133`：creative 和 display 都须已经采用 `release_undelivered_v1`，否则启动拒绝。当前保存的公开 runtime 模板中两者已经是该策略，各 1 积分；本次不改变价格或扣费策略。
- 镜像更新、安装 schema、启用开关是三件不同的事。构建回执应准确显示 `schemaInstalled=false`、`outputReviewEnabled=false`、`runtimeSwitched=false`。
- 上线后需从实际选中的非秘密配置读取该单个开关，避免输出整个环境。核对 API 与 Agent 的实际 image ID、启动时间/重启次数、运行时 manifest/template 来源；重跑新 schema 和既有 schema 的只读验证。
- `tests/integration/agent-output-review-host-postgres.test.ts:72`、`:92`、`:100` 已覆盖本地开关缺省、缺 schema 拒启动、安装后启动及原 0138/generation/workspace/saved-work 兼容。仍需新部署 transport/编排的隔离测试，不能用这些应用测试代替切换验证。

## 回退和失败处理

- 安装失败前旧服务仍运行，只有只读检查证明原基线或已成功安装的兼容新 schema、服务与数据状态正常，才恢复准入。
- 安装提交结果不确定：保留 claim/回执，做只读确认。不能盲重发整个 all/apply，也不能删除证据重试。
- 停服后新启动失败：最多恢复一轮当前 saved-work 旧运行时及旧镜像对；开关保持缺省/false。**保留 output_review、已写入的失败/释放积分记录、saved_work 与审计历史**，不能 DROP schema、自动恢复数据库或删除卷。
- 当前旧 API `e382...` 的任务读取逻辑会把已结算的新失败识别为 failed，只是原因回退到通用内容审核文案。这来自静态源码审查，尚不能替代实际旧镜像配新 schema/新回执的回退演练。
- schema 状态异常、兼容性不能证明、旧服务恢复失败或 TLS/操作窗口不满足时，保持准入关闭并保留证据，给固定阶段与可诊断错误码，不无限重试。

## 镜像内容范围

API 从 live `e382c2f7...` 到业务提交有 17 个 server 文件变化，新增 4 个 server 文件，因此原 server 清单 523 → 527；新维护 operator 和构建辅助验证器需额外做摘要核验，不能计入 server 清单后误报总数。

Agent 从 live `10905c012...` 到业务提交有 **25 个 app 文件变化**，新增 5 个，143 → 148；其中包括此前进度/供应商适配/额度内部代码。`app/agents/image.py:17` 与 `app/agents/presentation.py:29` 引用新增 `app.models.stage_progress`。仅复制质量修改的 4 个文件会漏依赖；打包全部 25 个文件必须明确交付范围并验证完整 import、旧 DTO、无依赖变更、现有任务契约，不能表述为只升级一个质量判断函数。

## 构建封装交叉检查（工作树版本）

审查文件：`prepare-restriction-images.py`、`restriction-images-template.py`、`test_restriction_images.py`，并追踪其离线构建器/验证器。

- 封装固定 source、父镜像及 live manifest；业务内容来自 Git blob，校验精确 A/M 文件差异、依赖文件未变，父清单有固定摘要，新清单继承父 patch 并覆盖当前差异。构建前同时校验两个 live 父镜像和旧 proof；两角色 success 后再次校验 live，不改运行时。
- 实际副作用限定为保护目录中 staged 源码/构建日志/回执、给固定缓存父镜像增加受检 tag、构建两个新镜像及短暂运行无网络只读验证容器。无远端拉镜像、无凭据/DB传输、无 schema 或服务切换模块。局部失败保留目录且拒绝盲重跑。
- **发现一个需要修正的阻断问题**：模板期待的 proof 字段与真实 helper 返回字段不一致；API helper 的 status 在展开放入父 proof 后会覆盖 `offline-image-verified`。原封装测试只构造预期字段，没有把真实 helper 回执传入 proof。已通知主任务统一契约并增加真实 helper→父 proof→模板核验回归。本条是发现时状态，最终以修正后的测试与代码为准。
- 本审查不声称已在 Linux 父镜像中构建成功。最终镜像内 proof、实际新镜像 digest 和后续切换 transport 仍是分阶段验收材料。

## 最终修正复核

主任务已统一两个 helper 与父 proof 的字段；API helper 的状态改为 restrictionApiStatus，保留父 offline-image-verified。最终完整源码实拼运行生成真实 API/Agent proof，再送入与服务器相同的 builder.proof 检查，两个角色均通过；对应封装 SHA-256 为 91410a231c49868e66bb71157c2f5be396307fb689e0a383dca6083d42ae90c1。该验证在本地源码与合成响应上执行，不是服务器 Docker 构建证据。
