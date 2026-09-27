# IDO｜UI&UX 真机优化 4.0：承接与执行记录

2026-09-27。承接聊天「IDO｜UI&UX 真机优化 3.0」
（`01a0b8ee-af7d-7cf1-85b2-ce1fbb9d9561`）。最后两次继续请求因远程上下文压缩连接失败结束，不是代码测试失败。

## 唯一续作基线

- 工作树：`C:/Users/pp/.codex/worktrees/ce29/app-ui-opt`。
- 分支：`codex/mobile-ux-3-20260919`，为保持连续性沿用原名。
- 接管提交：`cf74169b371c8321523c25c19a24fdf9c916b64a`。
- 修改前检查点：`checkpoint/mobile-ux4-review-before-20260927`。
- 当前聊天初始目录是较旧的主工作区，含其他任务的未提交修改；实际续作在上述 ce29 工作树进行。
- 保留已有 `ops/display-repair/__pycache__/`、`scripts/experience-catalog/__pycache__/` 未跟踪内容。

## 已接收的状态

1. API 的原创山形“无商标感”误拦修复已收到上线回执；第 7 轮创作、保存成功。
2. 已安装 Android 0.1.0（13），源码 `8b4cbee5a2d26c857f93b6a7360f417f3f8f3a0d`。运行 API 的用户回执版本为 `7fe4a77f5535d1bf018301d8f11d2cbf49194e34`，Agent 镜像保持原版。未在本聊天重新核验远端。
3. 第 7 轮创作执行 135.740 秒、展示执行 180.174 秒后失败；失败展示积分预留 released，不代表提供方没有费用。
4. 切页保留（`3c5874754`）、来源恢复（`2fc59f957`）、仅为当前可见图片显示加载错误（`afc7d8bd8`）已有源码，尚未进入当前安装包验收。
5. 历史六轮、最新第七轮不能混算。Android 模拟器记录不能替代 iPhone 或真实手机验收。

详情沿用 [总进度与问题排序](native-flow-findings-v4.md)、[第 7 轮报告](native-admission-followup-v1-report.md)。

## 最后一张截图的新增事实

来源：用户在 3.0 提供的 `codex-clipboard-d38dd6cc-0707-4fc6-9491-eabc5f5c8d2c.png`，执行 `native-round7-diagnostic-v2.py`，4/4 段完成，只读、付费调用为 0。

- 失败任务散列 `e87871affaff`；末轮错误码 `MODEL_RESPONSE_INVALID`。
- 首轮 reviewed=true、passed=false，score=0.94、product fidelity=0.9，violation_count=1；same_person=true、person_count=1、person_consistency_score=0.98。
- 首轮服装 present/correct_slot/sufficiently_visible 均为 true，但 design_preserved=false；重绘有已有检查依据。
- 第二轮检查没有完成回执。配置为检查超时 120 秒、图像超时 300 秒、检查输出上限 4000 tokens。

因此不能认定是 30 秒超时，也不能从一个总错误码认定具体缺了哪个字段。原始响应未取到，不能补写历史错误的详细原因。

## 4.0 第一阶段：细分响应失败，验证停止重绘

原来检查外层响应、终止原因、内层 JSON、字段类型都可能合并成 `MODEL_RESPONSE_INVALID`。现在保留严格校验，新增固定诊断码：

|错误码|含义|
|---|---|
|MODEL_RESPONSE_TRUNCATED|提供方明确以 length 结束，检查未完整完成|
|MODEL_RESPONSE_JSON_INVALID|检查响应外层或正文不是有效 JSON|
|MODEL_REVIEW_SCHEMA_INVALID|JSON 可读，但必需字段、类型、数值范围或额外字段不符合检查协议|
|MODEL_RESPONSE_INVALID|其余响应结构校验错误，保留原有兼容分类|

诊断码可穿过展示失败结果的安全白名单；不记录原始响应、私有 URL 或校验输入。检查失败仍不写成功回执，仍不自动重试。有效的图片质量不合格结果仍正常保存，与接口故障分开。此阶段没有更改付费请求报文、预算、模型、图片质量阈值或重绘次数。

验证：36 项相关测试通过，覆盖响应截断、无效 JSON、缺字段、错误类型、越界分数、额外字段、人物/试穿协议缺失、质量拒绝，以及展示检查故障后只出一张图。使用本地合成 HTTP 和模拟调用日志；不是远端或数据库持久化验收。

## 后续顺序与验收

第二阶段已完成：显式检查协议 v4 的源码、本地/隔离数据库回归及跨 Windows/Linux 摘要核对已通过，详见[协议实现与启用说明](review-protocol-v4.md)。源码 `ceeb5421c1bd090dadefb88f9b3d885cb1a78415`，默认仍保持线上 v3；未执行部署或真实模型调用。下一步是核对现网状态并准备同一作用域的绑定迁移和受控服务切换。下面第 1 项末尾的“本阶段未实施”指此前第一阶段，不再代表最新源码状态。

1. **P0 检查输出格式约束**：使用明确 JSON Schema 改进当前仅 json_object 的检查请求；同时更新调用策略摘要及部署兼容验证。不能直接更改线上请求而漏掉现有额度/调用策略摘要绑定。火山官方 [Chat API](https://docs.volcengine.com/docs/ark/chat-api?lang=zh) 定义 json_schema/strict，[模型表](https://docs.volcengine.com/docs/ark/model-list?lang=zh) 列有当前 `doubao-seed-2-1-pro-260628` 的支持。官方能力声明不是本项目真实调用通过证据；仍需完整嵌套 schema、本地回归、发布准备和受控复测。本阶段未实施这一协议变更。
2. **P0 定向复测**：服务更新后验证同一山形 T 恤、同一模特，分开记录出图、检查、重绘和交付；失败先读已有记录，不盲目重新付费。只有创作→保存→展示均成功才记整链通过。
3. **P1 等待反馈**：根据服务端真实阶段显示整理设计、出图、检查、交付和已等待时间，不编造百分比，恢复先只读查询已有任务。
4. **P1 新客户端验收**：获准新安装包后，验证切页/后台恢复、来源恢复、错误提示；模板缩略图首次失败需拿到请求证据，不能先归因 CDN。
5. **P1 性能**：核查项链首轮重绘理由、双件素材准备的额外耗时，在相同质量要求下比较检查负载和模型设置。
6. **P2 作品信息**：新作品排序和名称与新设计颜色匹配。

## 持续约定与回退

每步用大白话解释问题与处理方式；优先稳定流程，保留必要质量检查。继续遵守仓库 AGENTS.md：重大改动先 Git 检查点；每次新 APK/IPA/EAS 安装包构建需用户明确许可。本次未构建安装包、部署服务器或调用真实模型。

本阶段按对应提交审查后 revert 恢复源码；Git 不回退服务器、额度日志、数据库或图片。上线和新包测试均未完成，不能把本地 36 项通过称为展示故障已在线修复。
