# 6.3-B：AI 任务控制与恢复合同

2026-09-06，北京时间。基于 6.3-A 提交 `221f7d8a46d6613ea4b6ff69504d200ae60bf321`，本批完成 **AI 任务控制层的本地实现与合成合同验收**。它是 P3 中“AI 任务与恢复”的第一个子阶段，不代表该板块、当前主 App 或真实 AI 服务已验收。

## 1. 本批交付

- `aiTaskController` 通过已有 typed repository 管理提交、读取、退避观察、暂停、取消、原键重试及按引用恢复。状态只保存最后一次通过校验的服务端事实；观察暂停/超时/离线不修改任务为失败或已取消。
- 一个控制器绑定一个会话和一个任务。提交期间阻止重复命令，原键和深拷贝输入留在该实例中；新表单编辑不会改变待确认请求。未确认任务不允许通过 reset 获得新键，避免重复生成/计费。
- 提交链仍须验证幂等回执并 GET 权威状态。`restore` / `resume` 只读取，不自动 POST。即使 POST 已成功而后续 GET 返回 404，也保留原命令。明确的读取失败不能证明原写入没有发生。
- 取消携带已读取的状态、代次和独立幂等键。取消超时保留原请求；409 先重读；权威代次变化后才允许新的取消意图。`cancelling` 保持待确认，只有服务端终态才显示 cancelled；客户端不承诺 Provider 停止运行或停止计费。
- `aiSessionRepository` 检查每个 POST/GET 前后；统一 client 的可选本地 `assertSessionBinding` 在获取令牌后、每次实际发送前及首次响应后检查。换号期间不使用新账号令牌重发旧请求；同会话 401 刷新继续使用原键和原 body。此检查不进入 HTTP 请求头或 body。
- 暂停清理退避定时器，迟到轮询不能覆盖新一轮恢复。dispose 清空实例并阻止后续请求链。未登录、换号、目标错配、demo、倒退代次/时间、变化的终态继续失败关闭。
- 轮询新增已校验进度回调并拒绝非有限次数限制；保留既有 30 次默认、最多 120 次和退避表。服务端重排队与代次仍按已有协议处理。

## 2. 状态与所有权

控制器是页面未来使用的局部命令/观察状态，不是全局 store、server-state cache 或离线存储。返回结果来自经过鉴权和解码的 GET；不会使用本地图片冒充结果，也没有新增 Provider 路线。

`restore(generationId)` 仅实现“给定引用后重新读取”的合同。本批**没有实现 SQLite 草稿/任务引用持久化、进程被杀后的自动发现、设计会话 UI 接线、私有结果对象访问或真机恢复**。后续由批准的 repository 持有离线草稿/引用，不能把本实例或 imageUrl 写进 AsyncStorage，也不能把此处合成 HTTPS 引用当成私有对象能力已完成。

本批未接入 `CreateScreen`、`StudioScreen` 或任何生产按钮。既有演示页面也没有被替换为已上线的创作流程。页面、输入/预算/设计会话和持久化接入需要独立阶段及相应证据；不能把本批的 standalone generation 合同当成既定 Creative Agent 路线已经打通。

## 3. 本机验证

新测试在 `apps/mobile/scripts/ai-task-controller.test.mjs`，由既有 `mobile-contracts.test.mjs` 导入，因此正式合同命令会执行，不依赖人工额外运行。34 项新测试覆盖提交到终态、重复提交、网络/超时/取消/协议/503 不明结果、输入修改隔离、原键恢复、404、缺回执、错目标、demo、退避上限、迟到响应、运行中取消、取消超时/409/代次变化、换号/卸载、终态失败，以及 typed client + repository 的合成 HTTP 响应合同。

新网络负例覆盖取 token、401 响应和 refresh 期间换号，并验证同会话刷新仍沿用原键。测试只注入合成响应，不建立 HTTP 服务器、不连接 Provider、远端服务或数据库。

| 检查 | 结果 |
| --- | --- |
| 新任务控制合同 | 34/34 通过 |
| 移动完整合同（最终代码） | 170/170 通过 |
| 根 Vitest | 206 suites / 1649 tests 通过；16 PG suites / 175 tests 未配置数据库而跳过 |
| 根及移动 TypeScript | 通过；网络会话边界补充后再次通过 |
| 全库 ESLint | 0 errors / 38 个既有 warnings；最终改动文件再次 lint 通过 |
| App API 合同 / 架构 / runtime lock | 通过（4 / 128 / 40） |
| mobile guardrails / config | 通过；最终代码 guardrails 再验通过 |
| Web 构建 / bundle / media budget | 通过；不等同于 RN 二进制构建 |

本机日志：`.tmp/verification-6.3-B/`，全量结果为 `results.json`，最终网络边界增量复验为 `results-final.json`。根 Vitest 命令使用 `--cache=false --exclude .tmp/**`，仅排除归档迁移临时副本，不改变正式测试范围。依赖复用既有已安装工具，本轮未安装或升级。

## 4. 边界与下一阶段

代码已写、合成合同与静态检查通过；当前主 App Development/Release 双平台和真实账号 AI 验收仍待完成。无新二进制、EAS、部署、远端数据库修改、真实素材或 Provider 调用。`AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED=false`；真实 AI、支付、退款、上传、分享举报、推送与 Internal Release 准入未改变。

CB03 来源的 50 个 WIP 文件保留原身份，不纳入本批提交；`RECOVERY_RPO_RTO_NOT_ACCEPTED` 和三个 false 门禁保持不变。本批不移动固定分支。

下一阶段先完成创作页面和设计会话的局部接入方案与实现，继续使用同一 API/client/controller 边界并隔离演示入口；持久化和私有结果的缺口必须显式处理后才能宣称完整恢复。支付 typed adapter 无原生合同随后独立提交。阶段交付更新 P3，不将未完成项计作完成，也不要求用户再次授权已批准的本地开发。
