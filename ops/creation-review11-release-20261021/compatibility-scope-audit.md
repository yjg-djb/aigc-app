# 第 11 轮持久数据兼容范围补充审计

日期：2026-10-21。本文补充 `switch-readiness-audit.md` 第 4 节，是固定源码的静态读写合同审计，不是线上数据扫描结果、写入静止证明或回滚放行。

## 1. 固定来源与结论边界

| 代号 | 完整 Git 提交 | 含义 |
| --- | --- | --- |
| S | `631f201c90eafcd9560931a756e0b5f4a7f4556c` | 本轮固定业务来源 |
| A | `185e140a586dbfd07561ea8b4ee8efc74b1aa9fb` | 回滚 API 来源 |
| E | `72f56d825eb9724bd47c2dcf6f92e37c156c98a2` | 回滚引擎相关模块来源 |

下文源码行号默认指 S；引擎路径的 `app/` 前缀是 `ido-ai-engine/backend/app/`。通过 `git show` / `git grep` / `git diff` 读取固定对象，未读取工作区业务改动、用户数据或私有配置。

实际 `git diff A S -- server/` 只有 `server/context/design-zones.ts` 和 `server/context/design-styles.ts` 两文件。本文其他 API 读写模块在 A/S 逐字节相同。`git diff E S -- ido-ai-engine/backend/app/` 只有已审的七个文件：`agents/design_quality_review.py`、`agents/image.py`、`agents/image_composition.py`、`agents/visual_review.py`、`composition/render.py`、`composition/zones.py`、`schemas/composition.py`。`schemas/creative.py`、`schemas/image_generation.py`、`schemas/presentation.py`、任务存储和工作流没有 DTO 变化。

E 是相关模块的源码依据，不能被扩写成“线上旧引擎整个文件树等于 E”。已审运行镜像采用历史组合来源（保留旧 main/router、缺席两项未发媒体模块等），实际镜像绑定仍由独立镜像证明负责。

本轮新增工艺风险集中在**被重新解释的区域合同和可执行合成输入**。自由文本简报、模型风格建议、图片回执的 `process: str` 不应因含“烫金”等词就判为旧版不可读。另一方面，完成任务仍能被继续修改，不能只扫描 queued/running 行。

## 2. 真正发生变化的结构及直接持久副本

| 表 / 列 | 精确结构位置 | 旧版再次消费及检查要求 |
| --- | --- | --- |
| `product_templates.manufacturing_rules`（JSONB） | `$.design_zones[]`，每项 `kind`、`processes[]` 及几何/照片字段 | `manufacturing-constraints.ts:93` 调 `designZones()`；A 的区域解析遇不支持工艺会丢弃整个区域。因此检查旧解析结果与原区域数量/内容一致，不能只看没有异常。商家入口接受别名 `designZones`，落库 canonical 为 `design_zones`（`merchant-catalog.ts:470–501`，`merchant-catalog-repository.ts:378–387`）。 |
| `ai_designer_turns.input`（JSONB） | 历史 `$.manufacturing.designZones[]`（若存在）；每项 `geometry`、`photo`、`kind`、`option`、`processes[]` | `restoreManufacturingConstraints()` 仅对 `source=product_template` 恢复此字段，再映射回 raw zone 调同一解析器（`manufacturing-constraints.ts:175–198`）；`designer-session-repository.ts:274–290` 会在生成前恢复并与 live 约束比较。 |
| `ai_designer_generations.snapshot`（JSONB） | `$.command.input.creative_agent.image.composition`；同层 `creative.base_brief` 另按简报合同检查 | 生成器把 `chooseComposition()` 的结果写入编译命令（`designer-generation.ts:22–30`）；仓储在 `designer-session-repository.ts:294–295` 固化整个命令。采购来源还比对命令输入与 job 输入的完整指纹（见第 6 节）。 |
| `ai_generation_jobs.input`（JSONB） | creative app job 的 `$.creative_agent.image.composition` | `agent-app-task-repository.ts:125–127` 与 job 一并持久化；调用 provider 时重新捕获生产根命令。不能把普通 product/scene job 的任意同名扩展字段当成此合同，先确定其 agent 归属。 |
| `ai_generation_jobs.prompt`（text） | 对上述 agent job，是 `JSON.stringify(command.input)`，因此解析后的路径同上一行 | `agent-app-task-repository.ts:125–127` 明确生成此副本。只对确认属于 agent job 的 prompt 按 JSON 处理并与 input 对照；普通生成 prompt 是自然语言，不能统一 JSON parse 或全文检索。 |
| `ai_agent_submissions.request_body`（text JSON） | 解析后的 `$.image.composition`，不是 `$.creative_agent.image.composition` | `creative-agent-task.ts:56–70` 从包装内生产命令生成 `{user_id,project_id,creative,image?,presentation?,skip_presentation?}`。submission 的幂等请求字节/摘要仍需一致；不要重写 JSON 再冒充相同请求字节。 |
| `agent_runtime_tasks.snapshot`（JSONB）creative 工作流 | `$.context.input.image.composition` | 引擎输入根已经是 `CreativeProductionInput`。工作流 `creative_runtime_v3`，生产 category `creative_production`；详见第 7 节。 |

`ai_agent_app_tasks` 自身是 agent、任务/项目 ID、scope、请求指纹、时限和状态绑定，不是第二份 composition JSON；它是判定上表 job 归属的关系依据。不能跳过它，也不能虚构其 `input` 列。

旧引擎 E 的 `composition/zones.py:11–15` 虽把“激光雕刻图案”纳入 `Process` Literal，但 `composition/render.py:290–303` 的 `compose_artwork()` 只接受旧打印/刺绣集合；仅运行 Pydantic 不能证明旧渲染器能执行该工艺。旧五项 area 工艺为数码直喷、热转印、电脑刺绣、贴片刺绣、反光贴膜；新五项为 UV 打印、热升华、丝网印刷、烫金、激光雕刻图案。命令所选工艺和 `zone.processes[]` 均须检查；即使所选为旧工艺，zone 包含新 Literal 仍可能使旧输入解析失败。

## 3. 新会话的 guide / 历史上下文与公开草稿

`ai_designer_*` 与下一节的 `ai_design_*` 是两套不同路径。

| 表 / 列 | 实际结构与旧消费者 | 不能推导的结论 |
| --- | --- | --- |
| `ai_designer_sessions.design`；`ai_designer_turns.result`；`ai_designer_turns.input.previousDesign`；`ai_designer_generations.snapshot.design` | 都是 `AiGuideResult`：brief 的 theme/style/useCase 等字符串、colors/personalization/constraints/designElements 等字符串数组，以及概念的 keywords/palette/designMoves/generationPrompt。`ai-guide.ts:29–34` 的 `normalizeAiGuideResult()` 投影/校验；`designer-session-repository.ts:52,117–129,157–164,294–295` 读写。 | 这些是 guide DTO，没有 `CompositionInput` 或工艺 Literal。不能把 brief.constraints 内工艺文字当结构。原代码会丢弃额外字段，若要证明无损往返，需另报未识别字段，不能把投影后的成功称为字节无损。 |
| `ai_designer_turns.input.manufacturing` | S 正常写入 `manufacturingGuideView()`：source、verifiedByStore、allowedProcesses、materials、固定/可改属性、limitations、compositionPositions；**不写 designZones/photo/pixel geometry**（`manufacturing-constraints.ts:144–153`，仓储 `:120`）。历史 designZones 分支已列第 2 节。 | allowedProcesses 是通用字符串数组，不是新的 area 工艺枚举。新写入 shape 与历史恢复 shape 不可混为一个必填 schema。 |
| `ai_designer_turns.input.compositionLimits` | area 仅 position/maxWidthCm/maxHeightCm；band/plate 仅 position/maxCharacters（`manufacturing-constraints.ts:160–170`）。 | 没有工艺字段。 |
| `ai_designer_turns.input.styleOptions` | `designStyleOptions()` 输出 name/summary/processes/maxColors?，供 guide 模型参考（`design-styles.ts:88–100`）；claim 返回原 input，guide 序列化到提示（仓储 `:148–154`、`provider-ai-engine.ts:146–153`）。 | processes 是建议数据；它不经过 `designZones` 或合成渲染器。仍校验数组/字符串形状，但不能按新增工艺字符串判定回滚不兼容。 |
| `ai_designer_sessions.template`；`ai_designer_generations.snapshot.template` | 仓储 `:56–63` 的摘要 `{id,title,productType,productId,storeId,storeName}`；用于会话/采购来源绑定。 | 不是产品模板的完整 manufacturing_rules 副本。 |
| `ai_agent_app_drafts.command_json`（text JSON） | `$.version/accountId/agent/terms/body`；creative 的 `$.body.input` 只有 projectId/requestText/productType?/constraints?，display 的 body.input 为 selection 或 try-on intent。`agent-app-draft.ts:19–28`、`agent-app-task.ts:71–88`、`agent-app-draft-repository.ts:7,16–32`。恢复后重新捕获公开输入。 | **不是** `$.input.creative_agent.image.composition`，也不接受客户端提交编译合成命令。遇额外结构应归未识别/合同失败，不能给不存在的 composition 路径计零后声称覆盖草稿。 |

## 4. 旧 `ai_design_sessions` 及全部操作回执

旧模板/意图路径的记录本来就是有界开放 JSON：`ai-generation.ts:192–202` 校验对象、总大小/嵌入媒体，然后保留扩展键；不是递归封闭工艺 schema。`ai-generation-service.ts:44,49–51,69–80` 的策略生成是受 demo 入口约束的静态方向；生成时把 template 和请求输入合并，取 `generationPrompt`，走普通 product 生成。`provider-ai-engine.ts:23,133–144` 的普通生成读取 prompt 和参考图，不解释 composition/zone。

| 表 / JSON 列 | 写入、重放或读取路径 | 兼容分类 |
| --- | --- | --- |
| `ai_design_sessions.template, manufacturing_profile, intent, strategies, final_design` | `ai-generation-repository.ts:60,146–149,178–192,248–259`；service `:57,69–80`。final_design 主要存状态和 active/failed/applied/cancelled/generation ID、图片 URL、策略 ID/标题及时间。 | 保留对象/数组与引用状态合同；template/profile/intent 是开放 JSON。没有已发现的“把其中任意 processes 字符串编译成新合成命令”路径。真正生成输入仍须查所绑定 job。 |
| `ai_design_session_create_receipts.result_template, result_manufacturing_profile` | schema-migrations.ts:2567–2579；仓储 `:146–149` | template/profile 的完整回执副本，重放校验版本/指纹。 |
| `ai_design_intent_receipts.result_intent` | schema `:2498–2509`；仓储 `:178–182` | 意图副本；对象及重放一致性。 |
| `ai_design_strategy_receipts.result_intent, result_strategies` | schema `:2531–2544`；仓储 `:186–190` | 意图/策略数组副本，含普通字符串 generationPrompt；不是 typed composition。 |
| `ai_design_generation_receipts.strategy` | schema `:2323–2335`；仓储 `:192` | 所选策略对象，id/版本/请求指纹绑定到 generation；没有独立 generation input JSON。 |
| `ai_design_generation_retry_receipts` | schema `:2350–2362` | 仅 ID、版本、价格版本、尝试次数和指纹，无设计 JSON。 |
| `ai_design_generation_apply_receipts` | schema `:2391–2404`；仓储 `:244–250` | 仅 ID、版本、结果图片 URL、完成时间、指纹，无设计 JSON。 |
| `ai_design_generation_cancel_receipts`；`ai_design_session_reset_receipts` | schema `:2430–2444,2460–2474`；仓储 `:253–263` 起 | ID、版本、前后状态/生成引用和指纹；无设计 JSON。它们的关系一致性有意义，但不是新增工艺字段来源。 |

这里不能把所有开放 JSON 扩展字段“递归搜到工艺词”当作完整兼容验证，也不能声称已经证明每一份历史自由 JSON 都具有某个严格新 schema。最小 scanner 应报告已知结构分支、未识别 shape 和引用缺失数；只有实际消费到编译输入时才应用工艺执行规则。

## 5. 展示、试穿与展示结果

| 表 / 列 | 结构位置及消费者 | 工艺与回滚含义 |
| --- | --- | --- |
| `ai_display_sessions.generation_input` | 普通 generation input 开放对象；service `:81,84` 读取/展开后改角度提示，再走普通 scene provider。仓储 `ai-generation-repository.ts:61,272–275`。 | 不执行 CreativeProduction composition。检查绑定 job 和输入 shape，不把任意自然语言转成工艺枚举。 |
| `ai_display_sessions.generation_ids`；`ai_display_angle_admission_receipts.result_generation_ids`；`ai_display_session_cancel_receipts.generation_ids, result_job_statuses` | front/side/back 到 generation ID 或状态的映射；schema-migrations.ts:2665–2677,3024–3043。`ai_display_session_create_receipts`（:2982–2995）只有 ID/版本/指纹/计费标识，没有 JSON 输入副本。 | 关系/状态检查范围，不是设计 brief。 |
| `ai_display_agent_submissions.request_body`（text JSON） | 旧 `validateDisplaySubmission()` 解析：普通分支 `$.design_brief`；试穿分支 `$.try_on.garments[].design_brief`（可选）。`display-agent-submission.ts:65–110`。 | 旧引擎按 `DesignBrief` 解析，仍会生成展示图片，但不是原区域合成渲染。`intent_json` 是选择/场景/输出/试穿项意图，没有完整合成输入。 |
| `ai_try_on_items.snapshot_json`；`ai_try_on_source_grants.snapshot_json`（text JSON） | source=work 时 `$.designBrief` 为 confirmed brief 副本；其他 source 为 catalog 资产、属性/版本快照。`display-try-on-repository.ts:14–19,25–42,65–75,87–92`；`agent-app-task-repository.ts:133–134`；`try-on-source-grant-repository.ts:8–19`。 | 漏掉这两个副本就不能声称展示来源覆盖完整。旧版会重新解析/重建 source 并比较完整 snapshot；`display-try-on-candidate.ts:142–143` 比较 request 中 brief 与快照。catalog version.customization 是普通购买选择，不能递归当 composition。 |
| `ai_display_publications.manifest_json`（text JSON） | `DisplayResultManifest` 的用户/任务/项目 ID、scopeHash/requestFingerprint/primaryAssetId、资产描述数组，`display-agent-result.ts:18–22,47–60`；`display-agent-result-repository.ts:16–18`。 | 校验资产 hash/角色/审查 ID；不含 DesignBrief、CompositionInput 或工艺枚举。`ai_display_result_reviews` 是状态/原因/引用，也不是设计命令。 |

confirmed 展示来源由 `confirmed-design-display-repository.ts` 组装：brief_json 解析成 design_brief、identity_json 解析成 identity_fingerprint；`display-agent-command.ts:49–55` 的快照仅移除临时资产 URL/过期时间，其余保持来源绑定。不能把“旧 API 可 JSON.parse”替代完整旧引擎 DesignBrief 校验。

## 6. 确认、采购、报价及交付副本

| 表 / 列或派生对象 | 精确路径 / 实际合同 | 旧版消费及最小范围 |
| --- | --- | --- |
| `ai_confirmed_design_sources.brief_json, identity_json`（text JSON） | brief 是完整 `DesignBrief`；identity 是 `ProductIdentityFingerprint`，并与 `brief.identity_fingerprint` 摘要相等 | `confirmed-design-repository.ts:30–49` 检查 bounded brief、标题/user_request/identity；`display-agent-command.ts:18–35` 校验严格 identity 字段。API 不递归替代 Python DesignBrief schema；旧引擎 display/revision 会解析它。 |
| `designer_purchase_versions.source_json`（text JSON） | 第一层 `$.briefJson` / `$.identityJson` 本身又是 JSON **字符串**；须第二次解析。其他为来源/任务/确认 ID、版本、资产描述 | `designer-purchase-source.ts:16–27,57–103` 构造；`designer-purchase-version-repository.ts:16–18,38–50` 保存/重解/重新授权并比对完整 source 摘要。**不复制** generation.snapshot.command，但确认该命令与 job 输入指纹一致。 |
| `designer_order_deliveries.snapshot_json`（text JSON） | `{orderId,orderItemId,source,copy,quote,customization}`；`$.source.briefJson` 和 `$.source.identityJson` 再次解析 | `designer-order-deliveries-repository.ts:62–78`；SQL `designer-order-deliveries.sql:30` 绑定 snapshot.source 到 version.source_json、copy 到 job.copy_json。不能只扫描 purchase_versions 而跳过这个永久交付副本。 |
| `designer_delivery_jobs.copy_json`（text JSON） | userId/designVersionId/sourceSha256/storageIdentity/sha256/byteLength/contentType/objectKey | `designer-delivery-copy.ts:4–19`、仓储 `:37–41`、inventory `:17`。文件复制描述，没有 brief/command；检查来源摘要/文件绑定，不按工艺文本分类。 |
| 派生 quote / checkout；snapshot 中 quote | 实时报价：选择引用、目录版本、金额/交付期限、摘要 | `designer-purchase-quote.ts:8–11` 明确不是 durable quote；`:17` 起重读来源/目录，checkout 再检查。不存在应额外扫描的“完整设计报价表”。交付快照保留 quote，但不含合成命令。 |
| `order_items.customization` 的 designer 分支 | `$.designer_purchase.{designVersionId,quoteVersion}` | `designer-order-assembly.ts:78–84`。购买绑定引用，不是 design payload。普通 customization 不应混当本分支。 |
| `designer_order_intents.payload`（JSONB；有状态时可为 null） | `{idempotencyKey,addressId,note,lines:[{designVersionId,variantId,quantity,expectedQuoteVersion}]}` | `designer-order-intents-service.ts:39,65,93,105,123,138` 重捕获；`designer-order-submission-service.ts:52–64` 精确键校验。没有 brief/source/quote body；状态/关系门禁独立于工艺兼容性。 |

`DesignBrief` 并非新增工艺枚举：`app/schemas/creative.py:412–438` 的字符串、字符串数组与嵌套设计语义 DTO 在 E/S 相同；其中 `composition_guidance`（:381）等是自然语言。旧版仍会解析、继续创作或展示这些简报，但新工艺文字本身不会使该 schema 拒绝。未识别 DTO 字段或不满足旧字段类型仍应失败，不得以“没有工艺枚举”为由跳过结构校验。

## 7. 引擎快照：输入、intermediates、result 必须区分

`agent_runtime_tasks.snapshot` 是完整 `TaskResponse` JSONB：写入 `app/tasks/postgres_store.py:61–78`、更新 `:195–200`。外层 `TaskResponse` 和 `AgentContext` 的 input/intermediate_results/result 是通用 JSON 字典，读取外层成功**不表示**深层生产/展示 schema 已成功。HTTP `TaskResponse.for_client()` 会去掉重复 intermediate_results，但数据库保留两份（`schemas/tasks.py:40–50`）；scanner 不能照 HTTP 回执漏扫存储副本。

| workflow / category | 存储路径 | 再消费规则 |
| --- | --- | --- |
| `creative_runtime_v3` / `creative_production` | `$.context.input.image.composition`；`$.context.input.creative.base_brief`（可选） | `workflows/engine.py:14`、`creative_workflow.py:28,96–125` 用 `CreativeProductionInput` 解析，传 options.composition 给 ImageAgent；临时 image_context.input 会恢复为原生产根（:216–220）。 |
| 同上，创作输出副本 | `$.context.intermediate_results.creative_agent.design_brief`；`$.result.creative_agent.design_brief` | 失败与完成均会保存已取得的输出（`tasks/orchestrator.py:138–164`）；修订 `api/routes/production.py:110–114,126–160` 解析 CreativeAgentOutput，并把 design_brief 放入新 creative.base_brief。 |
| 同上，图片输出副本 | `$.context.intermediate_results.image_agent.composition`；`$.result.image_agent.composition` | 类型是 **CompositionReceipt**，`schemas/composition.py:121–146`：`process: str`，无 zone；不是 CompositionInput。`schemas/image_generation.py:205–242` 旧版仍严格校验 ImageAgentOutput/资产审查绑定。新质量建议沿用原有 strengths/recommendations/rationale 字段，没有 DTO 新字段。 |
| 同上，图片/其他输出完整对象 | `$.context.intermediate_results.*`；`$.result.*` | 应按对应 agent 的旧输出 schema 检查并记录副本一致性；未知 agent key 明确分类。不能仅挑 receipt.process，其余返回数据就默认可读。 |
| `presentation_runtime_v1` / `presentation_generation` | `$.context.input.design_brief` 或 `$.context.input.try_on.garments[].design_brief`；`$.result` 是直接 PresentationAgentOutput | `presentation/store.py:23,34–74,120–133` 将展示请求写入同一 runtime 表，并在每次 get/save 经 CreatePresentationRequest / PresentationAgentOutput 重新解析。不是 creative_agent/image_agent keyed result。`schemas/presentation.py:257–287` 有 DesignBrief，但没有 CompositionInput。 |

队列仅恢复 queued，遇 interrupted running 会标失败而非重新执行；`tasks/postgres_store.py:24–35`、`tasks/orchestrator.py:85–95`。**但 completed 生产任务可继续修改**：`api/routes/production.py:98–118` 重解旧 source.context.input 和 source.result，`:149–160` 默认沿用原 production.image。因此有新工艺 input 的 completed 行也是回滚风险，不能以当前无运行任务豁免。

没有发现 receipt → CompositionInput 重编译路径。修订沿用原 input.image，而不是 receipt.process/artwork_png_base64。旧 E 的 receipt schema 与 S 相同，不能把“新工艺 receipt 存在”单独当旧解析失败证据；可记录它为来源佐证，并追到原 input。

独立 `/images/generations` 在此固定源由 `image_generation/dependencies.py:13–20` 绑定 `InMemoryImageTaskStore`（store.py:26–48），不是额外数据库表。Direct Ark 模式拒绝此入口（`api/routes/images.py:13–18`）。这只说明没有新增持久表，**不证明线上没有进程内工作**；进程/入口静止仍由切换协议负责。

## 8. 最小 scanner 的闭合规则与仍未证明的事项

可实现范围应是上表明确表/列/分支的注册表，并同时区分：

1. **区域/可执行合成输入**：旧 API 无丢弃解析 + 旧 Python 输入 schema + 旧渲染器工艺支持。以真实结构路径定位，不遍历所有字符串找工艺词。
2. **共享 DTO 副本**：guide、DesignBrief、identity、CompositionReceipt、各 agent output 按旧 schema 校验；不为没有枚举的工艺文字另造拒绝规则。保留 JSON 文本字节、摘要与来源关系，不自动清洗/截断/改写。
3. **引用/回执对象**：检查已知 shape、版本、状态、owner/来源/指纹关联。没有设计 JSON 的标量回执不伪造 composition 路径；但没有关系检查时不能声称全回滚数据一致。
4. **开放/未知分支**：区分合法开放 record 与不认识的 writer/workflow/category/version。明确输出数量和封闭原因，不输出用户行、图片、URL、自然语言内容或凭据。未知、超限、截断、JSON 解析失败不能计作“0 个不兼容”。

数据枚举至少覆盖各表所有保留行及所有状态，不能只取 API 的最近 100 turns/50 records 或 active 队列。text JSON 的双重嵌套要显式解析：例如 purchase source 的 briefJson 是字符串，SQL JSON path 不能直接跨过去。每张表应给总数、已分类数、无该字段的合法分支数、失败/未知数，证明分页/循环没有漏项。

本次审计已闭合固定 A/E→S 增量的静态消费者范围，并发现/补上试穿快照和 presentation runtime 两个分支；没有为这项工艺/质量兼容 scanner 留下尚待查明的源码消费者。未知线上数据值应在既定分支中计为 unknown，不等于静态范围没有闭合。**静态范围闭合仍不是已经实施并运行的 scanner**。以下是执行结果的证据边界，而非继续扩大源码审查的待办：

- 当前数据库的完整表/列/catalog 与注册表一致性，以及源代码外写入、历史额外版本/shape 的实际数量。
- 所有外键/业务关联、source hash/任务版本/JSON 文本原字节的全量一致性；本文给出需检查的关系，未读取真实行来验证。
- 当前数据被旧 A/E 模块实际离线解析的逐类结果、旧渲染器完整命令约束结果。无网络纯校验器可验证 schema/规则，不能调用模型或用实际渲染用户图作为只读扫描替身。
- 采样之后没有新的写入。只读快照、支付历史例外、活动计数、`pg_stat_activity` 都不是 writer barrier；回滚前仍需正式静止/再核验协议。
- 文件/对象资产的读取、物理生产验证、第三方支付商结论以及进程内模型调用，均不由这份 JSON 合同审计证明。

可据此直接实现有边界的注册表和 scanner，不必先发起无范围的新审查。运行回执的 `scanScopeComplete` 应同时要求实际 catalog/注册表绑定、完整枚举及旧解析器分类均得到结果，而不能仅引用本文件置为 true；它也不代表 writer 已停止。本轮支付 `pending=2 / matchesPriorExpiryFilter=2 / remaining=0` 只收窄付款阻断，不替代这些证明。

## 2026-10-21 范围校正：新增工艺兼容检查不是全库完整性审计

固定 A→S 的服务端差异只有 `design-zones.ts`、`design-styles.ts`；E→S 引擎差异限已审计的7份工艺/质量源码。共享DTO、持久化writer/repository、任务恢复与修订流程、DesignBrief和CompositionReceipt未变。此前列出的全部DTO及业务引用关系可作为更广完整性审计的边界说明，不再要求本次发布先重建一套全库完整性检查器。

本次完整范围命名为 `review11-added-process-execution-contract-v1`：两条原始区域路径、四条可执行合成输入路径及job归属关联；所有保留行和状态均须枚举，未知或超限拒绝。以实际旧API解析器检查区域保留，以实际新旧Pydantic和旧渲染器检查合成输入。prompt/input双份一致性和job绑定属于执行输入识别所必需，继续保留。没有枚举约束的简报文字及输出receipt中的工艺词，不另外创造拒绝规则。

`addedProcessRollbackCompatibleOnlyAtSnapshot` 仅在数据库身份/账本、所需表列键、完整枚举、来源核验及全部分类通过时成立；`fullDatabaseIntegrityAudited=false`、`writerBarrierEstablished=false`、`rolloutReady=false` 保持。此范围校正不放宽实际新工艺回退保护：正式停止写入后的快照、备份/恢复、回退前重查和未知阻断仍为必要步骤。
