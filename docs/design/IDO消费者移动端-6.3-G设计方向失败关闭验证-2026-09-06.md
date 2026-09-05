# 6.3-G 设计方向失败关闭验证

2026-09-06，北京时间。在继续设计会话 controller 前发现并修复一个服务端来源边界：`createStrategies` 只拼接三组固定方向，却依据图片 Provider 的 configured 状态标注 live，并无实际模板匹配；`applyDesign` 也直接返回制造验证通过。

## 修复

- 新增服务内部 `designDemoAllowed`，只有 provider engine 的显式 `allowDemo=true` 才开启。图片或文字 Provider 是否已配置，均不能证明 Creative Agent 方向能力可用。
- 非显式 Demo 环境的方向生成返回 503 `AI_DESIGN_STRATEGIES_NOT_CONFIGURED`，在写入方向、预留生成任务或调用 Provider 前停止。历史静态方向不能通过 generate/retry 绕过这一边界。
- 显式演示的方向始终标记 `mode=demo`、`strategySource=static_demo`，不再伪装成 live。`templateMatch=null` 明确未进行模板匹配。
- 关闭 Demo 后，含历史静态方向的设计会话 GET、创建同键回放均返回 `AI_DESIGN_STRATEGIES_DEMO_DISABLED`。原始记录不删除、不改写。
- “analyzeIntent” 现有实现只是保存用户文字；返回 `intentSource=user_input`，去掉由图片配置推断出的 AI mode。空方向的会话仍可进行账号隔离的输入保存和读取。
- 取消与应用的返回附带静态方向来源，保持已有账号、版本、回执校验。应用图片只代表设计状态更新，`manufacturingValidation=null`，不能据此裁决生产可行性。
- 既有合成服务和 PG 生命周期 fixture 显式允许静态 Demo 以继续测试状态、原键和收据；新增默认关闭负例验证没有将生产默认放宽。

## 本轮验证

| 检查 | 结果 |
| --- | --- |
| 新运行时负例与语义合同 | 12/12 通过；覆盖无配置/图片已配置、原键回放、历史读取、生成/重试防绕过、账号隔离及无依据评估 |
| 新合同＋已有 AI 服务生命周期 | 36/36 通过 |
| 根 Vitest | 207 文件通过、16 文件跳过；1661 测试通过、175 数据库测试跳过 |
| 完整移动合同 | 286/286 通过 |
| 根/移动 TypeScript、App API 合同、架构、runtime lock、mobile guardrails、配置、构建与体积检查 | 最终全部通过 |
| 全源码 ESLint | 0 error / 38 条原有 warning |

日志 `.tmp/verification-6.3-G/`；最终汇总 `results-final.json`。初次根类型检查发现新测试读取通用 Record 返回字段的断言类型问题，修正后单独重跑通过。初次全量 lint 扫入 `.tmp` 中临时 DOM 预览工具和第三方生成 bundle；最终只排除 `.tmp/**`，检查全部业务源码和迁移 WIP，未改仓库 ESLint 规则；原始失败日志保留。标准复跑脚本 `.tmp/handoff-6.3-receive/verify-g.ps1` 已记录该临时目录边界。

本批未改数据库 schema，也未连接本机或远程数据库；PG fixture 的变更不是本批真实 PG 通过证据。未发生真实 Provider/支付/退款/上传调用，未改依赖、Expo、registry、native 或现有环境。

## 继续项

设计方向仍没有真实 Creative Agent 生产实现，本批只修正失败关闭与来源描述，没有将其替换成通用图片 Provider。后续推进设计会话版本/输入/方向/候选的本地控制合同；真实方向接入须具有可验证来源和独立准入，不能仅翻转 Demo 标志后签署上线。

CB-03 的 50 原未提交文件、固定引用与恢复准入结论保持不变。
