# A0 两个 Agent 实际接入审查与 A1 首批实现

2026-09-08。对应统一执行计划 A0/A1；以当前独立分支及只读原工程为准，不代表公网部署或手机体验验收。

2026-09-09 后续：用户已明确授权清单内 156 份原 Agent 文件迁入当前分支，导入基线为 `b342b3b`。本文件保留首次审查事实；当前逐图审核、版本和下载绑定进度见 [A1 原 Agent 实现记录](A1-原Agent版本逐图审核与内容绑定.md)。原目录仍只读。

## 两个模块、两个 Agent

- 创作模块 → CreativeAgent：意图、结构化设计、设计图、修改。
- 展示模块 → DisplayAgent，原 Python 内部名称 PresentationAgent：以选定设计为基础生成模特展示、场景或海报。不是创作 Agent 的另一个页面名称，也不是静态图片浏览。
- 正确交接是创作结果 → 用户确认具体设计版本 → 设计图、完整 DesignBrief、视觉身份指纹 → 独立展示任务。现有 production 串联流程默认直接生成展示，不满足这个确认步骤。

## 原工程与证据

找到原任务 `IDO平台agent开发`（019fea5a-32a5-7013-a7ca-b3a2da86d484），最后交付为 2026-08-23 移动接入准备。只读核对源目录 `C:/Users/pp/Documents/Codex/2026-07-08/new-chat/work/app-ui-opt/ido-ai-engine/`，未读取 `.env`、修改原工程或复制其未提交工作。

| 能力 | 原工程事实 | 当前 App 服务端接入与缺口 |
| --- | --- | --- |
| 创作引擎 | `backend/app/schemas/creative.py` 有 CreativeAgentInput；`api/routes/production.py` 有异步 production 创建与修订 | staging adapter 已有 `/production/tasks` 创建和 `/tasks/:id` 查询；主 Worker 仍为通用 Provider 路径，不能宣称已跑原 Agent |
| 创作独立步骤 | `schemas/production.py` 的 skip_presentation 默认 false | 本批增加 submitDesign，明确传 true；先交设计图，展示另行发起 |
| 创作修改 | production 的 `tasks/{source_task_id}/revisions` 从原 brief/首张图生成新版本 | App adapter 尚无修订调用；需先补归属、版本及持久幂等适配，不能直接暴露源任务号 |
| 展示引擎 | `agents/presentation.py`、`presentation/service.py`；`api/routes/presentations.py` 有独立创建/查询 | 没有接入 App 独立展示 Worker；不能让创作提交代替展示提交 |
| 展示保真交接 | `schemas/mobile_contract.py` 的 ConfirmedDesignRecord 校验 brief 指纹与摘要；`mobile_contract/adapters.py` 有 build_presentation_input | `/mobile/designs/confirm`、`/mobile/tasks` 是目标合同，当前 mobile-contract 路由只有 manifest/schemas，确认持久化仍待实现 |
| 系统模特/场景 | 原 PresentationOptions 有 model_reference_url、scene_description | 冻结 MobileDisplayPayload 尚无 model_reference 字段，build_presentation_input 也未传该字段；App 系统模特选择尚需打通素材归属和合同扩展 |
| 多视角 | PresentationPlan 有 required_views；移动合同输出仅 model_display/scene/poster | 不能由 required_views 字段推断三视图生成已可用，须真实输出与保真验收 |
| 参考图理解 | 原任务明确 CreativeAgent 仅感知存在参考图，ImageAgent 可透传到供应商 | 自动像素语义理解尚缺；本批只支持文字创作，不把人工注释称为自动识图 |
| 恢复/取消/幂等 | 冻结合同有语义；原 production 创建路由未消费 Idempotency-Key；展示有内存 store 实现 | 不能把 manifest 的幂等目标当成运行实现；平台当前持久提交禁止未知回执自动重发，取消/恢复仍未正式开放 |
| 私有输出和审核 | 有引擎审核与视觉保真逻辑；不等同于平台带归属下载/审核合同 | 平台现有私有结果候选接口仍缺原引擎真实下载/审核适配与合格存储实测 |

品类清单仍为 6 个视觉概念封闭试用品类、68 个概念测试品类，APP_READY 为 0。首轮建议使用公司授权滑雪服素材：文字描述调整 → 创作 → 用户选定设计 → 系统模特和场景 → 展示；不将该建议视作素材授权或可生产性证明。

## 本批实际代码

`server/context/creative-agent-design.ts` 将文字、品类和约束映射到原 CreativeAgentInput 的实际字段（text/product_type/constraints），并固定 skip_presentation=true。字段白名单拒绝客户端注入 user_id、供应商参数、展示开关或未实现的参考图字段。限制长度并复制不可变输入；身份来自已领取任务的 fence。

`createCreativeAgentSubmissionService.submitDesign()` 已接入原 prepare → preflight → claim → create → bind 路径，沿用租约、持久字节、未知回执处置，不另造提交器。不添加公网路由，不改变主 Worker，不跳过确认，也不把内部提交成功当作 App 可用。

创作入口只解决 A1 的一个具体步骤。展示 Agent 的业务代码本批尚未接入；两个模块的职责不会合并。

## 后续具体接线顺序

1. 固化两种独立任务路由及设计确认记录：服务器持有来源任务、选中资产、版本、完整 brief 和指纹；展示请求只引用确认记录，不信客户端重写设计。
2. 给展示原合同补系统模特素材引用，并接入独立展示提交/查询和持久恢复；保留原 PresentationAgent 保真审核。先核对源工程版本与归属，避免把未提交工程盲目复制到本分支。
3. 实际结果下载、审核证明和私有存储贯通后，注册候选 API/Worker，由 UI 所有者接两模块页面并构建当前包。
4. 仍按统一计划接媒体与支付 SDK；不因本次明确两个 Agent 而取消支付阶段。

## 验证边界

创作提交相关 4 个单元测试文件通过；覆盖实际 staging HTTP 路径/字段、停止自动展示、归属来源、非法输入无副作用、丢失回执后再次提交不重复 POST。所有 HTTP、任务与存储测试替身均为合成数据，不是两个 Agent 真联调证据。服务端和新增测试类型检查、相关 ESLint 通过。未调用真实 AI、支付、原工程服务或部署当前环境。
