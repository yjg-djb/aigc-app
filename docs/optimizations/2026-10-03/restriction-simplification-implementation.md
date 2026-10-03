# 2026-10-03 创作与展示：第一轮限制精简

用户批准按审查建议实施：消除普通需求误拦，审美润色不再卡交付，给已取得明确复核回执的任务补结束和积分结算。本轮只修改这一范围；界面仅沿用既有状态条显示权威结果，布局、图标和组件排列未变。

## 用户能感受到的变化

| 问题 | 本轮代码行为 | 保留的边界 |
| --- | --- | --- |
| 提到 Logo、商标、名人，或 AI 摘要中写“不要商标”，就不出图 | 普通名词和 JSON 字段名不再触发；去掉几何图形白名单及固定路径例外，改为检查具体行为和上下文 | 明确仿冒/冒用、危险制作与明确儿童性内容仍检查；供应商审核继续执行 |
| 童装的“功能性、个性化、裸粉色、裸露手臂”被误读 | 已加入正常表达回归，同时覆盖否定、双重否定、引号文字和跨字段要求 | 启发式不能保证所有语言表达零误判，也不判定权利归属 |
| 画对了商品，但审美分不够，反复改图、不给图 | 综合分、审美分、创新协调分作为建议；不单独触发拒绝或自动重绘；API 交付端的重复评分门槛同步修改 | 商品身份、结构、人物一致性、场景和明确要求仍决定能否交付；审核字段缺失或未知不能假装通过 |
| 生成后停在“待复核”，主画布无法继续 | 新配置启用后，完整且匹配的已完成 review 回执可结束为 failed，释放预留积分，不发布未通过审核的图片；用户可发起新请求 | unknown、错用户/任务/图片或缺失回执不能退款或假装成功；不会自动重复生成 |
| 处理旧的待复核任务容易重复退款 | 提供仅供运维调用的单任务恢复函数，要求原始图片/任务元数据和持久化回执，并发与重放幂等 | 不按状态批量改历史任务，不自动处理整个账号；仅 release_undelivered_v1 适用 |
| 用户看到结果失败却不知道积分状态 | 现有状态条根据服务端 released 回执显示退回积分；仍未结算时只提示核对 | 客户端不决定扣费或退款，不推测保存/生成成功 |

原始评分保持原值，没有提高分数或将失败分数人为压成 0.69。模型原始 passed 保存在既有内部 rationale 的独立审计段；不增加持久化 DTO 字段，旧版严格解析器可读新记录。

## 源码与验证

- 基线：42054527a；检查点 checkpoint/restriction-simplification-before-20261003-42054527a。
- 输入策略提交：89e799c823c98343f1104872896ad293a4d0d16b，政策 2026-10-03-v7。
- 其余最终提交和验证结果见下方完成记录。
- 原始 14 个误拦样例全部通过：[复测证据](restriction-audit-after-v7.json)。原始 [问题证据](restriction-audit-results.json) 保留，不覆盖历史。
- 输入策略、准入诊断和生成服务：4 文件、181 项通过。
- 交付、客户端协议、原失败结算、审核与设计师提示组合：10 文件、200 项通过。包含 25 项展示适配器回归。
- 移动创作状态/创作联动：2 文件、97 项通过；验证 released 后停止等待、重新加载不生成、新用户操作才生成。
- 移动端 TypeScript、ESLint、移动架构门禁通过。门禁仍报告既有 mobileOidcAdapter.ts 526 行的职责审查警告，本轮没有修改该文件。
- Python 创作、展示、工作流和旧 DTO 兼容：11 文件、158 项通过，Ruff 通过；完整性不足的指定人物证据不会因类型强转误通过或再次付费重绘。
- 真实 PostgreSQL：4 文件、42 项通过，覆盖完整旧 schema 与主机启动兼容；清理辅助函数修正后的相关操作入口定向 4 项通过。
- 旧 DTO 快照改为固定文件后，质量定向 48 项通过，不依赖 Git 历史，支持浅克隆 CI。
- 以上测试组有交叉，不相加成唯一用例总数。
- 所有图片/模型/审核供应商调用均使用本地测试替身；真实 PostgreSQL 测试使用隔离合成数据库。没有用模拟通过代替真实服务器或真机验收。

复现入口（仓库根；Node 使用已配置运行时）：

```powershell
node node_modules/vitest/vitest.mjs run tests/unit/agent-generation-safety-negation.test.ts tests/unit/agent-generation-safety-ring.test.ts tests/unit/agent-admission-diagnostic.test.ts tests/unit/aiGenerationService.test.ts
node node_modules/vitest/vitest.mjs run tests/unit/displayAgentResult.test.ts tests/unit/displayAgentCommand.test.ts tests/unit/displayAgentSubmission.test.ts tests/unit/creativeAgentReviewedDesign.test.ts tests/unit/agent-app-client.test.ts tests/unit/agentAppFailure.test.ts tests/unit/agentSafetyReview.test.ts tests/unit/ai-generation-product-text.test.ts tests/unit/designer-guide.test.ts tests/unit/designer-guide-response.test.ts
node node_modules/vitest/vitest.mjs run --config apps/mobile/tests/navigation-lifecycle.config.ts apps/mobile/tests/canvas-status-recovery.test.tsx apps/mobile/tests/ai-canvas-generation.test.tsx
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.server.json
node node_modules/typescript/bin/tsc --noEmit -p apps/mobile/tsconfig.json
node scripts/check-mobile-guardrails.mjs
node scripts/check-mobile-staging-build-binding.mjs
```

Python 在 ido-ai-engine/backend 目录使用既有 .tmp/display-regression-venv/Scripts/python.exe：

```text
python -B -m pytest -p no:cacheprovider tests/test_quality_advisory.py tests/test_image_agent.py tests/test_presentation_agent.py tests/test_validation_agent.py tests/test_display_refinement_references.py tests/test_production_workflow.py tests/test_asset_reviews_and_versions.py tests/test_presentation_capture.py tests/test_presentation_acceptance.py tests/test_presentation_product_lettering.py tests/test_ark_structured_review.py -q
```

PostgreSQL 复现及部署精确步骤见[审核结束与结算交付说明](../output-review-resolution-20261003.md)；未设置测试数据库时跳过不算通过。测试曾启动既有专用容器，结束核对连接后已停回，没有删除容器或卷。

## 服务器生效条件

1. 从最终源码重新制作 API 和 Agent 的服务器交付物；两部分都变化，仅更新 API 不会改变 Agent 的审美重绘逻辑。上一次 d9a993548… 镜像不含本轮变更，不重跑已消费的旧构建命令。
2. 对固定候选环境核对身份、源码、回执和可用备份，空闲维护窗口内显式安装独立 output_review schema。安装本身不处理历史业务任务，不更改已有迁移版本和生成/草稿/长期保留 checksum。
3. 显式配置 AGENT_APP_OUTPUT_REVIEW_RESOLUTION_ENABLED=true 并沿用 release_undelivered_v1。默认 false 用于兼容旧部署；缺少 schema 时不能以开启状态启动。开关关闭不代表新结束路径已生效。
4. 如需处理旧待复核任务，逐条取得匹配原始证据后调用 operator；unknown 不通过状态修改伪装为“已退款”。
5. 上线后用用户授权账号验证“明确刻字→受理→真实图片→确认保存→展示→重开”，并核对一次扣费。再验证未交付结束和重提。分段耗时需真实记录，不能用本地回归宣称已提速多少。
6. 客户端新错误文案在后续获准的客户端交付后生效。没有为本轮创建安装包或 OTA。

最后一次可证实的线上状态仍是 saved-work-retention 版本。此次未连接线上服务器、未切换服务、未写业务数据、未恢复历史图片，未做真实付费生成。

## 仍需继续的计划

- 统一设计提示长度与图片容量口径，避免先接收后拒绝；不修改用户未授权的输入布局。
- 未知审核响应、配额与技术异常的精确分类和恢复仍需完善；本轮仅为完整已完成 review 回执提供终态，不能宣称所有 needs_review 都已处理。
- 核验真实生成/视觉/审核/发布分段耗时与出图效果；供应商自身的拒绝和不稳定仍可能发生。
- 历史丢失的作品图片不会因规则更新自动恢复，已确认作品长期保留规则继续保留。

## 回退

代码按输入、质量、审核结算分阶段提交，可逐项 reviewed revert。Git 回退不能撤销数据库或积分账目。独立 output_review schema 保留已写的不可变回执，不能通过删 schema/改账撤回已完成退款；旧运行配置关闭新开关时仍可读取已有失败终态。回退的实际服务包仍须核对源码、运行配置和数据库兼容性。

## 完成记录

实现源码最终提交：`5ca861241885e376ac192a7c23bd1f51d44963b3`。

| 提交 | 范围 |
| --- | --- |
| `89e799c82` | 输入策略 v7、共享准入诊断、181 项回归 |
| `669913684` | 可选审美评分、严格硬证据、API 交付同步 |
| `a399e7554` | 固定旧 DTO 快照，避免浅克隆 CI 依赖旧 Git 历史 |
| `5ca861241` | 审核终态、显式独立 schema、精确恢复、现有客户端状态映射 |

新 schema checksum：`ee446770b123dda08f7d7b470d7913ef17260ca417e24882dee847f43dc80d32`。

最终服务端 TypeScript 和涉及文件的 ESLint 通过；移动端类型/门禁与行为回归通过；Python Ruff 和质量回归通过。并行交叉审查曾发现并修复普通儿童个性化/手臂露出误拦、人物分数类型强转和旧 DTO 回滚兼容问题。

无线上部署、线上数据库修改、真实模型/审核调用、安装包或 OTA。本地通过不等于用户当前已安装版本或服务器已获得修复。

## 服务器交付接续

2026-10-03 已准备并验证[双角色服务器镜像构建命令](restriction-server-images.md)，完成完整源码实拼与真实校验器回执组合检查。等待用户在原服务器执行并返回两个新镜像摘要后，才能绑定安装/切换；当前仍未上线。
