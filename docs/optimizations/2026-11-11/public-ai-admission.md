# 公众 AI 准入合同准备（2026-11-11）

当前状态：本地代码与针对性测试；未部署、未调用付费模型、未提交登记，未制作任何真实公众准入批准材料。用户明确 AI 服务登记尚未办理，因此不能把公众开放标为完成。常驻规则见 [经验教训与规则](../../handoff/经验教训与规则.md)。

## 为什么需要独立准入

当前手机创作/展示由 managed Agent host 执行，旧通用 AI 路由用 `AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED=false` 关闭；Python manifest 过去也只声明 `pre_integration_only/false`。直接把旧 flag 改 true 会被多个历史检查拒绝，且会把不属于本次范围的旧通用生成一起打开。

新增 `AI_SERVICE_MODE=internal-test|public`，它只说明托管 AI 服务的公众准入，不等于整套基础设施已经从测试环境转正。未设置时保留原内部测试行为。`internal-test` 不是账号白名单，测试入口仍依赖既有网络、账号和受控入口策略；不能靠名称判断已隔离公众。

原候选运行、支付、数据库与非 AI 条件保持原检查；旧 `AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED=false`、`AI_ENGINE_ENABLED=false` 保留。公众 AI 不启动旧通用 worker。普通账号额度查询不属于模型调用，另由额度修复处理。

## 公众准入材料

API 与 Python Agent 必须同时配置 `AI_SERVICE_MODE=public`、`AI_SERVICE_READINESS_PATH`、`AI_SERVICE_READINESS_SHA256`。文档格式 `ido-public-ai-readiness-v1` 包含：

- 精确 `releaseSha`、`schemaVersion`、HTTPS `appOrigin`。
- `approvedAt`、`expiresAt`（UTC，毫秒为 .000）；有效期最多 366 天，不接受未来批准日期。
- `models`：`provider=direct-ark`，精确 `image`、`vision`、`text` 版本。API 对照实际设计模型及创作/展示策略；Agent 对照实际图片/视觉模型；双方同一文档摘要保证文本模型等绑定一致。
- 七类人工核验记录：`serviceRegistration`、`modelAuthorization`、`contentSafety`、`generatedContentLabels`、`complaints`、`privacy`、`releaseApproval`。
- 每类记录必须有 `status=verified`、非空 `reference`、安全文件名 `file`、`sha256`；真实文件位于准入文档同目录的 `evidence/`，逐一核对实际字节。

文档和附件必须是 root 所有的普通文件、单链接、0400/0444，不能用符号链接；准入文档最多 64 KiB，每份证据最多 10 MiB。实际 runtime UID 1000 必须可读，通常应安装为 root:root 0444。文件不得包含服务密钥，不放入 APP，不经公开静态路由提供。

这些检查证明“运行使用的是被人工核验、封存并指定的材料”，不代表程序能自动判断政府文件真伪、法律充分性或代替运营者批准。先完成真实登记、模型服务授权、审核、显式/隐式标识、申诉、隐私与发布验收，再制作准入文档；不得把 pending 材料改成 verified 来通过门禁。

Agent 还需相同部署值 `AI_SERVICE_RELEASE_SHA`、`AI_SERVICE_SCHEMA_VERSION`、`AI_SERVICE_APP_ORIGIN`、`AI_SERVICE_TEXT_MODEL`；实际图片和视觉模型读 `DIRECT_ARK_IMAGE_MODEL`、`DIRECT_ARK_VISION_MODEL`。API 要求阿里云内容安全、AI 运营限制、输出复核启用；Agent 要求 PostgreSQL 持久任务、受认证服务、队列、直连模型及两种视觉复核启用。真实资源、额度和审核预检仍继续执行，不因准入文件存在跳过。

## 双边合同、新受理和历史恢复

上游 manifest 新增 `managed_service_admission`，包含 mode、准入摘要、发布、截止时间和模型。保留历史 `release_scope=pre_integration_only` 作为既有协议/提交 scope 标识，避免切换公众资格改变任务归属和旧回执；公众资格以新增字段及 `real_user_traffic_allowed` 的一致性为准。

- API 启动和托管宿主必须核对同一配置，不能由只启动通用 API 的方式替代受核验宿主。
- public 每次上游新提交重新核对合同，并携带 `X-IDO-AI-Readiness-SHA256`；Python production、revision、presentation 和 raw-task HTTP 受理端独立核对该头。上游独立重启或切换配置后，旧摘要不能继续创建任务。
- 原内部调用不带该头；内部引擎拒绝带公众摘要的请求，避免一端降回内部模式后假装保持公众授权。
- 到期后拒绝新受理/新派发，且不创建新上游任务；已创建上游任务的查询、原提交对账及已完成展示结果读取继续可用。排队但尚未创建上游任务的任务仍受现有等待/失败释放策略管理，不能在过期授权下补发付费请求。
- 缺失、篡改或绑定错误仍拒绝装配；仅证据有效期已结束时，允许核验完整材料后的只读恢复。更新材料需要重新核验和受控重新装配，不动态修改运行中授权。

主要稳定错误码为 `AI_PUBLIC_READINESS_REQUIRED`、`AI_PUBLIC_EVIDENCE_REQUIRED`、`AI_PUBLIC_EVIDENCE_DIGEST_MISMATCH`、`AI_PUBLIC_READINESS_BINDING_MISMATCH`、`AI_PUBLIC_MODELS_MISMATCH`、`AI_PUBLIC_READINESS_EXPIRED`、`AI_PUBLIC_ENGINE_CONTRACT_MISMATCH`。不向调用方输出证据正文、文件路径或配置密钥。

离线可复用 `verifyAiPublicReadiness` + `assertAiServiceRuntimePair`，后者核对两端真实运行模板的模式、摘要、发布、模型、队列与复核配置；不是填完样例即可发布的工具。后续生产装配器仍需实际调用并记录结果。

## 本轮验证及发布余项

- 7 个相关 TypeScript 套件 218 项通过；独立 App API 合同 4 项通过。
- Python 准入与原移动合同共 28 项通过，使用已缓存测试镜像、network=none、只读源码挂载、无数据库和付费调用。
- 服务端与 agent-app-client-tests 严格类型、ESLint 通过；新 Python 模块另做 Ruff/mypy 检查。
- 最终全量 `tsc -b` 通过。公众准入测试复用既有 `TestFetch` 完整签名，并为 JavaScript App API 入口补精确类型声明，未增加 `any`、忽略检查或修改全局类型；该次16项准入回归与变更ESLint通过。此前218项相关套件及4项Node合同保留原批次证据，不记为本次重跑。
- 覆盖七类材料缺失/待办/字节变化、路径越界、发布/模型/域名不符、实际文件权限、两端配置漂移、上游更换摘要、到期后历史读恢复及新提交零受理。

本轮没有公众环境运行验收。发布需要 API 与 Agent 同批更新、正确安装证据文件及只读挂载、跨端预检、受控入口测试和完整本地启动演练；实际公众开放还必须完成登记等未满足事项。不能只更新 API 而沿用缺少新合同/摘要头检查的旧 Agent。
