# 展示重绘：最小源码候选与旧版兼容验证

2026-09-29。继续原计划 **D01/D04** 的最小交付准备，D03 的 v4 协议仍独立推进。本轮没有新改 UI、增加修复功能或扩展通用恢复工具；把已完成的两项修复回移到历史交付源码，形成可审阅的具体候选。

## 本轮排除的交付风险

当前优化分支的 `app/agents/presentation.py` 除重绘修复外，还导入并调用后续新增的 `app.models.stage_progress`。历史交付源码 `8b4cbee5a` 中没有这个模块。直接拿当前文件覆盖历史版本，会带入额外依赖，不能称为只交付重绘修复。

另一个已确认条件：历史 `verify-agent.py` 会合并并校验完整源码清单，原 `designer-flow-source.json` 固定了 `presentation.py` 的旧摘要。因此即使源码兼容，也不能只复制新文件、保留旧清单后宣称可启动。本轮未绕过或修改该校验；实际镜像和运行清单尚待现场读取。

## 精确源码范围

|项目|结果|
|---|---|
|历史基线|`8b4cbee5a2d26c857f93b6a7360f417f3f8f3a0d`，对应历史已交付源码，**不是本轮观察到的线上版本**|
|回移候选|`10905c01259115560bdbbef504c2ee669dee1717`|
|候选分支|`codex/display-refinement-minimal-20260929`|
|隔离工作树|`C:/Users/pp/.codex/worktrees/display-refinement-minimal/app-ui-opt`；保留供后续交付核对使用|
|回移前检查点|`checkpoint/20260929-before-minimal-refinement-backport`|
|原始修复|`36e5db038029bb6ae494d87d22384d6a773fb079`、`5e49de39c714e8a1102179c7a86b15dcc819bac9`|
|生产差异|一个文件，37 行增加、6 行删除；只改 `_refined_prompt` 和 `_generate_reviewed_asset`|
|额外源码|两份回归测试；生产 import、其他方法、依赖、API、移动端、schema、策略和额度代码均与基线一致|

候选保留人物/商品参考角色、按具体失败项纠错、替换上一轮已解决问题的指令。通过 AST 比较确认除这两个方法外没有其他生产改动。原优化分支已有修复保持不变；该隔离分支用于精确旧版候选，不用于覆盖主优化分支的后续功能。

## 验证证据

在隔离工作树上运行 **6 个文件、79 项测试全部通过，无跳过，1.40 秒**；包括 31 项回移的参考角色/当前失败项回归，以及该基线的展示阶段、人物、Agent 和来源捕获回归。

历史 v3 只有通用响应错误等既有错误码，所以回移测试用 `MODEL_RESPONSE_INVALID` 和 `MODEL_TIMEOUT` 验证第二轮检查不可用时停止，不发起第三次出图、不交付失败图，也不泄漏异常内容。当前优化分支保留自己的 v4 细分错误测试，没有删除或降低其检查。本轮 79 项是旧版候选兼容测试，与上一轮当前分支 120 项属于不同测试范围，不能当作新线上样本累加。

Ruff、Git diff 检查通过；已验证补丁可在候选上反向检查。基线 `presentation.py` 字节摘要与已保存的历史交付清单相符，生产源码集合仍为 143 个文件，未加入计时模块。本地使用既有 Python 3.12 环境，没有安装依赖、运行 mypy 或验证服务器容器内依赖。

可重复命令（候选工作树，`PYTHONPATH` 指向其 `ido-ai-engine/backend`）：

```text
python -B -m pytest -o addopts= -q -p no:cacheprovider ido-ai-engine/backend/tests/test_display_targeted_refinement.py ido-ai-engine/backend/tests/test_display_refinement_references.py ido-ai-engine/backend/tests/test_display_stage_contract.py ido-ai-engine/backend/tests/test_display_person_identity.py ido-ai-engine/backend/tests/test_presentation_agent.py ido-ai-engine/backend/tests/test_presentation_capture.py --tb=short
```

## 已生成的审阅材料

已提交 [完整生产补丁](display-refinement-minimal-source/presentation-refinement.patch) 与 [摘要及范围清单](display-refinement-minimal-source/manifest.json)。补丁直接取自固定 Git 基线和候选（`diff.suppressBlankEmpty=true`），摘要以归档/Git blob 的 LF 字节为准；不能把当前工作目录中同名文件当作这份候选。

本地归档：`.tmp/display-refinement-source-10905c012591/display-refinement-source-10905c012591.tar.gz`，共 **12798 字节**，4 个普通文件：候选生产文件、完整补丁、清单和说明。归档逐成员与原始字节核对，文件集合及清单摘要通过；不含凭据、数据库数据、构建或部署执行器。状态明确为 `source-only-not-deployable`。

|材料|SHA-256|
|---|---|
|归档|`15f41a4eb814e58f75e9975fa26c2ea66de77426937d6dda9088cebebc681644`|
|清单|`da97df3572ec180d68d301216d34576f1eebf3c58bc16178144867ff3940969c`|
|补丁|`b0a49d03bcd1cd3ba5daaffbeaa567ba60cf9f46d968a80c62bf027025b628ad`|
|基线生产文件|`c318683de6f80efb665bcd04b9978207d1c76ca82ff45aae1c202c97a702a558`|
|候选生产文件|`fe111e3bc9fd8aa21fc61e24b4ce58c6e8ebea089e630fc3d8fbf9a38bb4b67a`|

## 现场连接与下一步

前轮 SSH 在既有授权范围内超时；本轮没有重复同一 SSH 请求，而尝试现有浏览器通道。Computer Use 首次获取会话失败，随后能列出 Edge 和应用内浏览器；但 Edge 标签页读取连续两次返回 `nodeRepl.fetch request failed`，应用内浏览器标签页为空。因此没有读到阿里云页面，也没有执行远端命令、登录、上传或修改页面。浏览器列表可识别不能当作已连接到服务器。

接续步骤已经收窄为：

1. 恢复可用的既有 SSH 或 Edge 终端通道，沿用已授权只读范围，读取实际 Agent 镜像、`presentation.py` 摘要及源码/启动清单，核对是否适用本候选。旧版自报 releaseSha 不能替代这些证据；若文件与固定基线不匹配，先重做差异评估，不强行覆盖。
2. 据实际父镜像生成仅含该生产差异的构建输入，并同步源码校验清单。完成镜像/运行清单核验、空闲检查、入口切换和保留旧运行时的具体回退材料后，才进入另行批准的构建/部署步骤。当前没有声称这些材料已完整具备。
3. 另行获准指定真实模型调用后，以同山形 T 恤、同模特复测；确认每轮参考、失败项、最终可读结果和一次结算。检查格式故障继续作为 D03 的独立问题处理。

本轮未构建镜像或手机包、未部署、未触发真实模型。**山形展示 P0、创作→保存→展示全链路仍未验收通过。** UI 布局/组件修改和每个新安装包继续分别提前获准。

源码回退可审阅后 revert 候选提交 `10905c012`；该操作仅针对隔离候选。日后如已部署，应恢复实测旧镜像和旧运行清单，保留任务/调用/结算记录，不能把 Git 回退称作服务器或数据回退。
