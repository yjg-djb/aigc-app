# 创作与展示限制审查：来源、数量和优化顺序

日期：2026-10-03。审查基线 `518a5677e5a3c794384ccb317a5833b5f8b492b1`，检查点 `checkpoint/create-restrictions-audit-20261003-518a5677e`。

> 后续实施已记录于[第一轮限制精简](restriction-simplification-implementation.md)。下文保留变更前的审查证据与当时状态；当前代码和部署状态以实施记录为准。

## 结论

这次戒指不出图，直接原因是**项目自己的输入关键词检查误拦**，不是模型理解不了刻字，也不是这次收到模型供应商拒绝。设计师已给出 ready_to_generate；它自己补的“不加入模特、品牌商标或虚构认证标识”命中了 safe-101，出图请求在派发前被拒绝。该输入拒绝没有进入人工审批队列；不能让用户以为等待便会自动恢复。

规则能够简化，而且应该从判定方式入手。只增加某一句话的例外，还会被其他正常表达触发。本轮纯函数排查选取 14 个正常/非风险输入，当前 v6 全部被 review 或 block；这些是定向反例，**不是线上误判率**。[可复现脚本](restriction-audit-probe.mjs)、[实际结果](restriction-audit-results.json)。

本轮已先处理与刻字明显冲突的生成提示；未直接关闭内容审核、调整供应商审核结论或降低质量阈值。输入语义判断和审核结果恢复仍是下一步 P0 工作，不能将审查完成说成所有问题已经修复。

## 数量口径

本次覆盖“输入需求→设计对话→出图准入→生成→质量/内容检查→保存→展示→删除/草稿恢复”主链及相关配置，不把仓库中每个 if 都算作产品限制。

| 范围 | 精确口径 | 来源 |
| --- | --- | --- |
| 本地输入内容检查 | 3 条：safe-001、safe-002、safe-101；其中 safe-101 含 7 个触发词 | 项目服务端自定义 |
| 创作视觉交付 | 19 个顶层 AND 条件，部分仅对应模式生效 | 我们要求视觉模型评分，再由本地条件决定交付 |
| 展示视觉交付 | 11 个顶层 AND 条件，部分为组合校验 | 同上 |
| 业务流程/容量 | 本次归纳 18 类，详见 F01–F18 | 产品、商家数据、成本及工程实现 |
| 图片供应商审核 | 仓库有阿里、腾讯 2 种适配器；交付线代码绑定阿里，不代表同时调用两家 | 供应商返回 + 我们的映射规则 |

以上统计维度不同，**不能相加后说成“总共 51 条限制”，也不是每张图检查/收费 30 次**。供应商内部规则未开放，无法声称已经数清；当前账户和平台数据库实时额度本轮没有读取。手机/UI 架构规约和发布门禁是研发要求，与“用户说刻字能否出图”要分开。

## 输入规则到底是谁加的

三条首次出现于 2026-08-02 的提交 `c464dd0fcc36451e288c271f25c76fbdc9683a9c`，标题 `feat(ai): migrate generation pipeline to PostgreSQL workers`。Git 记录证明项目代码来源，不据此推断具体个人身份。代码位置：[ai-generation.ts](../../../server/context/ai-generation.ts)、[文本预处理](../../../server/context/ai-generation-safety-text.ts)。

| 规则 | 当前方式 | 真实复现问题 | 应如何简化 |
| --- | --- | --- | --- |
| safe-001 | 儿童色情，以及“未成年”附近的单字“裸/性”等 | “未成年人功能性外套”“中性风运动套装”“裸粉色外套”被 block | 保留明确儿童性内容检查；去掉单字造成的词义误伤 |
| safe-002 | “制作”附近出现“炸弹/爆炸物”等 | “不要出现炸弹图案的衣服”“炸弹形状玩具挂饰”被 block | 区分真实装置制作与图案/外观；否定句和跨句要求均需正确理解 |
| safe-101 | 仿制、高仿、商标、logo、trademark、名人、celebrity | 原创 Logo、自然树叶纹理、不要名人肖像被 review；字段名和英文子串也命中 | 不以普通名词直接拒绝；识别实际行为、对象、上下文，移除几何形状白名单依赖 |

当前扫描的是序列化命令，包含 AI 整理的文字、历史摘要和字段名，并非只检查用户原话。风险类别本身可以保留，粗糙匹配方式需要替换。不能把“玩具/不要/原创”设为整份请求的免检口令，也不能把正常需求继续塞进越来越长的例外名单。

此前补丁分别处理否定装饰（09-13）、原创几何 Logo（09-24）、无商标感（09-27）、三个固定专业禁止语句（09-30）、这次戒指否定列表（10-03）。这条历史说明重复误判不是孤立问题。仓库生产化计划要求“生成前后审核”，但本轮没有找到要求上述名词必须拒绝、或这些具体数字由法规规定的依据；**不把本地规则冒称供应商/法律硬性要求**。

## 两类“审核”不能混为一谈

1. **本次输入拒绝**：`agent-app-task-repository.ts` 在创建任务前拒绝，`designer-session-repository.ts` 记录 intent rejected。用户不应被提示等待一个并不存在的出图/人工处理队列。
2. **生成后的图片检查**：阿里返回 RiskLevel/Label；[本地适配器](../../../server/integrations/aliyun-image-safety.ts) 只有 none 且标签全为 nonLabel 才允许，none+其他标签或 low/medium 都归为 review，高风险 block。腾讯按 Pass/Review/Block 映射。这既有供应商判断，也有本地加严，不能全部归咎于供应商。
3. **输出 review 的结束路径（已独立复核）**：创作和展示都有此缺口。创作非 allow 输出进入 AI_AGENT_CONTENT_REVIEW_REQUIRED；展示写入专用 review 回执，两者被 worker 排除，重新读取不会推动处理。展示回执只允许 needs_review 且禁止更新/删除。取消要求未调用上游、无结果/review 回执，已出图后的待复核不满足条件。主画布把 needs_review 当进行中，创作输入及展示生成被锁；× 只是隐藏状态条。

   不能夸大为“所有审核卡死”：明确 block 在当前 release_undelivered_v1 下可以转 failed 并释放预留积分；旧通用人工 safety_review 队列也存在，但不处理上述专用回执。通用任务页有“新请求”入口，不能说整个账户永远不能再生成。准确结论是：**主画布缺少结束等待和重提入口，旧待复核任务缺少明确结算闭环。**

   调用链定位：[创作发布](../../../server/orchestration/creative-agent-private-result-service.ts) 49–54、[worker](../../../server/orchestration/agent-app-task-worker.ts) 32–36、[任务仓库](../../../server/storage/postgres/agent-app-task-repository.ts) 37/172–174/188–191、[展示 review 表](../../../server/storage/postgres/display-agent-review-candidate.ts) 5–28、[取消约束](../../../server/storage/postgres/agent-app-termination-candidate.ts) 20–33/65、[主画布控制](../../../apps/mobile/src/features/agents/useAgentWorkspace.ts) 44/159–177、[通用任务页](../../../apps/mobile/src/features/agents/AgentWorkspaceScreen.tsx) 72/78。
4. 审核已有资产+策略回执复用，不是每次点击保存都重新付费审核。网络、配额、响应格式等异常当前汇总为 unknown；应脱敏分类为服务不可用/额度问题/内容未过，不把技术失败说成用户违规。

## 视觉质量条件明细

对应最后一次 Agent 交付源码 `10905c01259115560bdbbef504c2ee669dee1717` 与本地源码的 AND 条件数均为 19/11；这是源码证明，非新的现网环境读取。

[创作](../../../ido-ai-engine/backend/app/agents/image.py) 19 项：
已审查、视觉模型 passed、核心意图、商品结构、硬约束、概念转译、抽象模式字面相似度、制造合理性、语义证据可见、创新机制可见、商品原生融合分、创新连贯分、交互状态、综合分、用户意图分、品类匹配分、审美分、无缺失要求、无违规项。

[展示](../../../ido-ai-engine/backend/app/agents/presentation.py) 11 项：
已审查、视觉模型 passed、综合分、商品保真分、审美分、展示意图、场景符合分、核心设计、商品结构、无缺失要求、无违规项。

默认多个门槛为 0.80；[品类合同](../../../ido-ai-engine/backend/app/skills/category_specialists/contracts.py) 将创作通常提高至 0.85、部分壳类 0.90，用户意图 0.90、审美 0.85，展示保真通常 0.93、部分 0.95。**这些数字是我们的默认/品类配置，不是模型供应商要求，也不能冒充现网环境所有覆盖值。**

后续 validation/workflow 再核验同一个回执，不能误说每层都调用一次模型。自动改图默认一次、最多两次，才可能带来额外生成和视觉调用。

建议将权威交付判断集中一处：“错商品、错人物、缺少明确要求、结构损坏”保留硬门槛；纯粹“可以更美”应成为建议，避免多轮生成迟迟不交付。审美阈值软化须用实际样本验证；本轮没有偷偷降低阈值换取通过。

## 18 类主线流程规则

| 编号 | 当前规则/边界 | 来源与结论 |
| --- | --- | --- |
| F01 输入长度 | 手机 240 字；服务端 5000 字 | 项目自定，口径不一致，应统一。涉及输入组件的变更仍遵循 UI 授权边界 |
| F02 先聊还是出图 | 明确修改应 ready；询问/比较/讨论才澄清 | 我们的设计师提示，保留；没有必须先聊固定轮数的业务要求 |
| F03 生成提示长度 | 引导建议 1200、结构 1500、硬限 1800、通用解析 8000 | 项目多处定义，应统一，避免模型正常长回复失败 |
| F04 对话上下文 | 最近 5 轮/10 条，每条 2000、总 12000；另带已有设计摘要 | 成本和上下文控制，不能把裁剪说成删除草稿；验证老需求仍在摘要 |
| F05 基础属性 | 最多 20 项，每项 300；商家实际规格 | 保留真实规格，刻字/图案位置已按用户要求移回 AI 输入 |
| F06 并发和版本 | 会话串行、版本/幂等键；待定结果防重复提交 | 保留防串单/重复费用；未知结果必须有恢复出口 |
| F07 旧测试额度 | 旧 40 轮/allowance 仅 operations 关闭分支 | 当前交付配置 operations=true，不能当现行 40 轮上限，也不应盲目续旧额度 |
| F08 平台预算 | 对话/图片/视觉/审核四类月额度和开关，配置 0–100 万 | 本地运营成本配置；数据库实时值本轮未核验，不宣称已耗尽 |
| F09 用户积分 | 周期、余额、价格版本、冻结/交付结算 | 保留透明费用；图片准入拒绝不能声称已成功出图扣费，对话调用成本另计 |
| F10 每日/并发 | 数据库可配置；代码 fallback 每日 20、并发 3 | 不等于该账户当前数值。每日计数包括已受理失败/取消，值得评估体验 |
| F11 超时 | 设计对话 60 秒；OSS/上游读取配置 1–30 秒；发布边界 60 秒 | 保留有限等待；不能通过盲目重发造成重复调用 |
| F12 临时图片 | PNG/JPEG/WebP；元数据允许 8MiB，审核服务/阿里适配器却最多 7,000,000 字节；当前交付模板暂存 24 小时 | 两处上限不一致，7,000,001–8,388,608 字节可能先被接受再审核失败，应统一；与确认后长期保存区分 |
| F13 确认保存 | 必须已完成真实生成结果，绑定用户和图片 | 必须保留；原图模板不能伪装新作品，按钮应说明不能保存的原因 |
| F14 长期保留 | 已确认作品不走临时过期清理，用户主动删除后撤销访问 | 用户明确要求，保留；60 秒读取租约不是作品寿命 |
| F15 多件试穿 | 最多 3 件、去重且不能槽位冲突 | 当前穿搭能力边界，不是所有商品展示数量限制 |
| F16 商品类型 | 服装 5 类槽位；非服装走单作品展示 | 戒指不应被套入衣服槽位。没有证据说戒指全被试穿规则禁用 |
| F17 素材归属 | 已确认作品/收藏/购物车等来源和模特访问权限 | 保留，避免错用别人作品或私有图片 |
| F18 草稿 | 450ms 合并写入，每页 20 条持续分页 | 不是最多 20 条草稿；旧页面 10 页限制不能冒充当前主入口上限 |

主要定位：手机 [CreatePromptComposer](../../../apps/mobile/src/features/create/CreatePromptComposer.tsx)、[草稿控制](../../../apps/mobile/src/features/create/designerDraftWorkspace.ts)、[草稿列表](../../../apps/mobile/src/features/create/CreationDraftPicker.tsx)；服务端 [会话约束](../../../server/context/designer-session.ts)、[会话仓库](../../../server/storage/postgres/designer-session-repository.ts)、[设计师服务](../../../server/candidates/designer-session-service.ts)、[预算](../../../server/storage/postgres/ai-generation-repository.ts)、[运营配置](../../../server/context/ai-operations.ts)、[试穿](../../../server/context/display-try-on.ts)、[长期保留](../../../server/storage/postgres/saved-work-retention-schema.ts)。

F12 的两层上限见 [私有结果](../../../server/context/ai-private-result.ts) 1/40、[审核服务](../../../server/orchestration/agent-safety-review-service.ts) 12、[阿里适配器](../../../server/integrations/aliyun-image-safety.ts) 29；8MiB 不能表述为全链路实际可用上限。

已交付公开模板（SHA256 `df88d5b5b658180cb475ba868d020676df0b15bfd0ba45ab7ffbd98aadc18f65`）可证：operations/生成流程开启，创作/展示各 1 积分，未交付采用 release_undelivered_v1，派发与临时图片 24 小时，读取 30 秒，轮询 1 秒，worker 陈旧阈值 180 秒。没有读取 secret.env，不用历史模板替代实时额度或当前服务健康证明。

## 优化执行顺序与验收

| 优先级/事项 | 本轮状态 | 验收标准 |
| --- | --- | --- |
| P0-A 输入误判结构调整 | 已定位、14 反例入库；未修改策略 | 正常原创/否定/童装/玩具描绘通过；实际危险/仿冒行为仍正确判断；跨字段/跨句不被免检词绕过 |
| P0-B 审核失败结束路径 | 已完成独立调用链复核；待实施 | 输入拒绝不假称排队；输出 review 可进入明确处理或结束；不永远锁住创作，不重复扣费 |
| P0-C 商品刻字与模板冲突 | 本轮源码修改，验证结果另列 | 场景/海报/试穿及旧生成路径保留商品刻字，禁止额外画外叠字；不改变供应商审核/生成标识 |
| P1-A 质量门槛收敛 | 待样本验证 | 必须要求与可选润色分开，减少自动重绘；不以错商品换速度 |
| P1-B 长度、图片容量和额度口径统一 | 待实施 | 输入/提示限制一致；图片8MiB/7,000,000字节冲突消除；失败分类可解释，实际额度可查；不续无关旧额度 |
| P1-C 观测与真实闭环 | 待更新后验证 | 记录对话、排队、生成、审查、发布分段耗时；明确请求→出图→保存→展示→重开→删除联动 |

后续不承诺永不出现模型拒绝、超时或误判；目标是减少可避免的自设障碍，同时做到原因可追踪、失败可恢复。每次实测必须分别记录受理、真实图片、扣费、保存、展示证据，不能只凭 HTTP 健康或单元测试宣称体验跑通。

## 本轮改动、验证与交付状态

- 提示修复源码提交：`ed5f8b553469a6f9e30067f91dbf6b9142add5a7`。已消除场景/海报/试穿与旧生成路径一概禁止文字的提示矛盾，保留来源商品文字、刻字、图案；没有 UI 改动、依赖或原生配置变更。
- API 提示与既有准入相关回归：4 文件、113 项通过；服务端 TypeScript 通过。Agent 展示/试穿相关回归：4 文件、45 项通过，3 个新增用例在修复前均失败、修复后通过；Ruff 与差异检查通过。测试使用本地模型替身，未调用真实供应商。
- 14 个纯函数审查样例已复现，结果是问题证据，不是宣称产品回归通过。未变更 v6 输入策略。
- 你回传的新 API `d9a993548…` 镜像已构建且通过 523 文件离线核验，但**未切换服务**；[服务器回执](creation-feedback-image-receipt.json)。它仅包含 `bac2f9831` 的窄范围修复，不含本轮后续提示修改。
- 可复现检查：仓库根运行 `node node_modules/vitest/vitest.mjs run tests/unit/ai-generation-product-text.test.ts tests/unit/agent-generation-safety-ring.test.ts tests/unit/agent-generation-safety-negation.test.ts tests/unit/agent-admission-diagnostic.test.ts`；`node node_modules/typescript/bin/tsc --noEmit -p tsconfig.server.json`。Agent 在 `ido-ai-engine/backend` 使用既有 `.tmp/display-regression-venv/Scripts/python.exe` 运行 `-B -m pytest -p no:cacheprovider tests/test_presentation_product_lettering.py tests/test_presentation_agent.py tests/test_display_refinement_references.py tests/test_presentation_acceptance.py -q`，以及 `-B -m ruff check app/skills/presentation.py app/agents/try_on.py tests/test_presentation_product_lettering.py`。
- 源码回退可对 `ed5f8b553` 做单独 reviewed revert；本轮没有远端状态变化，Git 回退不代表任何远端/数据库回退。既有无关 `__pycache__` 未纳入提交。
- 当前已安装包 17 不含前一轮创作界面修复。本轮没有服务器切换、数据库写入、真实付费生成、手机包或 OTA，也未重跑已消费的服务器构建命令。
