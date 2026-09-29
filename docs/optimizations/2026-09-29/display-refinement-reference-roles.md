# 展示重绘：修正人物和商品参考角色冲突

2026-09-29。对应原计划 **D01/D04**；保留 D02 来源字节与 D03 检查故障停止回归。基线 `9e49d22db3eed7bd4f5c9287f785aae5d8ae93fa`，检查点 `checkpoint/20260929-before-display-refinement-reference-fix`。源码提交 **`36e5db038029bb6ae494d87d22384d6a773fb079`**。

## 找到的具体问题

`VirtualTryOnSkill` 首轮指令和参考数组已经规定：选定模特为第一张，商品为第二张；多件试穿也以人物为第一张，后续各张对应选定服装。但 `PresentationAgent._refined_prompt` 仍无条件追加：

> Re-read the first reference as immutable product truth

因此首轮质量不通过、进入重绘时，会把人物参考误称为商品依据，与同一请求前文冲突。即使实际图片数组、哈希和选择没有错，模型收到的文字仍可能引导它把人物原来的衣服当作商品设计。原有阶段隔离回归核对了首轮文字及每轮图片顺序，却未核对追加的重绘段。

本轮只读 Git 检查确认：历史交付记录中的 `8b4cbee5a` 源码同时包含“第一张人物”的首轮指令和上述错误重绘指令。**这证明源码存在问题，不证明当前容器内容，也不能认定它是山形失败唯一原因。** 第 7 轮末次 `MODEL_RESPONSE_INVALID` 仍是独立的审核格式失败。

## 修复范围

只修改一处生产文件中的重绘文字选择逻辑，不重排或替换图片，也不改变检查字段、模型、协议版本、输出 token 限制或重绘次数。

|输出|重绘中的固定参考角色|
|---|---|
|指定模特单作品展示|第 1 张只提供人物身份/比例，第 2 张提供商品设计；被选定商品替换的衣服不能从人物图复制|
|多件试穿|第 1 张为人物，第 2 张起按原 item_id/slot 对应各件服装；两件套含外套和裤子的既有要求保留|
|场景、海报、没有指定人物的展示|只有商品参考的路径仍以第 1 张作为商品依据|

同任务同时输出模特图、场景图和海报时，角色由当前输出种类确定；不能因为全局选择了模特就把场景图第 1 张也叫作人物。第二轮重绘继续使用相同分工。

## 验证

先加入回归、再修改生产代码：首轮 **7 项失败、3 项通过**，失败全部复现错误重绘句；单一商品参考的三个场景通过。修复后再补同任务混合输出，共新增 **11 项**回归。

最终 **7 个文件、100 项通过，无跳过，3.98 秒**：

- 单作品山形描述的合成样例在初次出图、两次重绘及对应检查之间保持同一人物/商品字节与顺序；这是请求契约验证，不是生成了实际山形结果图。
- 1/2/3 件服装、v2 两件套及其 item_id/slot 映射经过完整 `PresentationAgent.execute` 路径；重绘不将第一张人物误称为商品。
- 场景、海报、无指定模特，以及同任务三种输出分别验证参考角色。
- 首轮质量失败后，第二轮检查遇到格式错误或截断，仍停在两次出图，不发起第三次，保留固定审核故障码。
- 保留原显示阶段、人物一致性、来源捕获、展示 Agent、审核分类及 v3/v4 结构化协议回归。质量阈值、最大次数和无效回执拒绝策略保持原值。

变更文件 Ruff、Git diff 检查通过。本轮 Python 测试环境没有 mypy，未新增依赖，因此未运行 mypy 静态检查；没有以其他检查冒充其结果。无 TypeScript 或移动端变更，不构建 App/服务器镜像，不调用真实模型。

可重复命令（仓库根目录、既有 Python 测试环境，PYTHONPATH 指向 `ido-ai-engine/backend`）：

```text
python -B -m pytest -o addopts= -q -p no:cacheprovider ido-ai-engine/backend/tests/test_display_refinement_references.py ido-ai-engine/backend/tests/test_display_stage_contract.py ido-ai-engine/backend/tests/test_display_person_identity.py ido-ai-engine/backend/tests/test_presentation_agent.py ido-ai-engine/backend/tests/test_presentation_capture.py ido-ai-engine/backend/tests/test_ark_review_diagnostics.py ido-ai-engine/backend/tests/test_ark_structured_review.py
```

## 本轮候选环境只读证据

2026-09-29 00:07:32 UTC（北京时间 08:07:32），沿用原身份及固定 known_hosts，严格 SSH 主机校验、BatchMode、8 秒连接限制，仅请求 `hostname`：**8.046 秒超时，exit 255，无远端命令结果**。没有读取或输出私钥，没有调整网络、安全组或 sshd。

同轮匿名 HTTPS GET 正常校验 TLS，不携带 Cookie/令牌：

|接口|结果|一次耗时|
|---|---|---|
|App readiness|200，ready，schemaCompatible=true，schemaLedgerStatus=ready|1.625 秒|
|Agent readiness|200，顶层 status=ok；本记录未保留依赖明细|1.546 秒|
|account|401，AUTHENTICATION_REQUIRED，符合匿名读取预期|1.546 秒|

App 自报 `releaseSha=a203f32d46aaf85ff95cb9488507e09f2d0ac470`，期望/实际 schema 均为 `0138_designer_order_intents`。它与此前健康接口记录一致，**不能用这个基础 releaseSha 推断覆盖修复文件的版本**。HTTPS 可用也不能证明 SSH 可达，或证明 v4、队列、额度、实际镜像及完整文件清单。原始有界字段投影见 [只读证据](creation-display-readonly-evidence.json)。

## 最小交付方向

这项重绘提示修复不修改 Ark policy/schema 或 allowance 绑定，**自身不要求先迁移 v3→v4**。先把它作为独立最小修复候选，核实当前容器与已部署覆盖文件后，准备只包含所需修复的可审阅镜像/清单和回退方案；不直接把当前分支所有未上线功能打入一个发布。

v4 仍属于 D03 的独立检查协议待办，不能删除，也不应把其全部通用恢复扩展自动作为这项小修复的前置条件。当前缺少 SSH 镜像/文件快照，尚未形成可执行的远端切换清单。本轮没有部署，也没有改变现网受理、队列、额度或数据库。

获准交付及指定真实调用后，优先同山形 T 恤、同模特复测：核对首次与重绘参考角色、每轮检查、最终可读图像和一次结算。现有本地回归不能替代这一步；山形 P0 尚未关闭。UI 布局/组件和每个新安装包构建继续分别提前获准。

源码回退为审阅后 revert `36e5db038`；若已交付，应按实际镜像/清单回退。Git 不撤销历史模型调用、作品或账本，历史任务不因这次提示修复被重新提交。
