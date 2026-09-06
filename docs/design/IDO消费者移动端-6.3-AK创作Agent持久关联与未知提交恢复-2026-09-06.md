# 6.3-AK 创作 Agent 持久关联与未知提交恢复

2026-09-06，北京时间。接续 AJ `35349b8`，按用户“继续”指示完成当前任务内的下一阶段。自动化不重新开启，真实能力继续关闭。

## 范围与迁移边界

实现服务端提交记录、PostgreSQL repository 和编排服务；它们在独占测试库真实写入并通过新连接读取。主 worker / bootstrap / API 路由没有接入本服务，当前线上能力不变。

原始 CB03 恢复验收固定在 0001–0093，50 个源文件必须维持内容和未提交身份。本批采用独立 `0094_creative_agent_submission_candidate` 候选迁移，仅由固定 AI PostgreSQL 套件末尾的候选合同显式应用；没有加入 `postgresSchemaMigrations`，没有修改旧恢复验收或掩盖实际 schema 差异。正式迁移清单仍为 93 项，隔离 AI 测试库额外应用候选第 94 项。后续接入前必须将候选提升、升级/回滚与兼容验收作为独立变更，不直接在旧环境执行。

AJ 的任务类型和原命令捕获移至 context，原 integration 文件保留兼容导出。编排和存储依赖同一业务合同，未引入另一套状态所有权。

## 持久化行为

每个本地 GenerationJob 只对应一条记录，保存账号、项目、受控端点/合同/release scope 的摘要、原幂等键、精确 JSON 字节及 SHA-256。幂等键和外部 taskId 在同一 scope 内分别唯一，防止跨本地任务或账号重复绑定。scope 不包含服务密钥；同一端点凭据轮换保留关联，端点或合同范围变化拒绝套用旧记录。

| 状态 | 含义 | 允许的下一步 |
| --- | --- | --- |
| prepared | 原命令已提交到数据库，尚无发送标识 | 在当前合法 attempt/worker/未过期租约下，原子领取一次发送权 |
| dispatching | 发送标识已先于外部调用持久化 | 接收原发送回执，或明确记为结果未知；重启和重复调用不重新发送 |
| outcome_unknown | 外部调用或绑定写入失败，无法证明上游未创建 | 保留原命令/键/发送标识；只接受原发送标识对应的迟到回执 |
| bound | 外部 taskId 已与原提交绑定 | 本人按绑定 ID 查询；相同回执重放只读，拒绝换 ID、改命令或回退状态 |

prepare 和 claim 两次核对本地任务 owner、项目、attempt、worker 及数据库租约时间。并发实例由数据库行锁和唯一约束协调。捕获的命令在第一个 await 前固定，实际发送从已提交的请求体重建；外部对象后续编辑不改变原提交。

外部请求成功但绑定落库失败，同样保持未知；若记录未知本身也失败，持久化的 dispatching 标识仍阻止重发，并向调用方暴露失败。迟到的原回执允许在租约过期后补存外部 ID，便于后续核对，但不复活本地任务、不完成任务、不结算额度。

数据库约束和触发器保护身份/命令、一次性发送标识、合法状态推进和删除。校验显式处理 SQL NULL，缺失 owner/project/creative 字段不能因 CHECK 的 NULL 语义而被接受。候选记录包含私有请求内容，正式启用前还需按账号删除与法定保留方案设计受控清理；本批不可删除的证据约束不能代替完整隐私生命周期。

## 未知结果的恢复边界

`recover` 先按本人账号读取持久记录。已绑定记录只查询同一 taskId，并验证响应 ID；未绑定的 prepared/dispatching/outcome_unknown 返回原状态及空 task，不创建新任务。

现有 Agent 只有按 taskId 的 GET，未提供已验证的“按原幂等键查回 taskId”接口。因此，**创建响应丢失且原 taskId 未保存时，本批能恢复原命令身份和明确未知状态，不能自动找回上游任务结果**。不能为了表现为成功而重发 POST、指定任意外部 taskId 或改用直连 Provider。原键查询/可核验回执的上游合同仍需下一阶段推进。

查询返回的 completed 只是外部观察，opaque result 仍未通过私有对象/来源/归属验证；本服务不调用本地 complete、额度结算或媒体导入。当前 worker 路由、计费、取消/停止上游算力语义均未改变。

## 验证

新增 10 项单元测试，加上 AJ 的 46 项合同，共 56 项定向检查通过。覆盖命令/代次捕获、无效 attempt、scope 差异和凭据轮换。类型检查曾发现候选迁移对象的回调未取得上下文类型，已显式标注 QueryExecutor。

新增 22 项实际 PostgreSQL 合同追加在既有 `ai-generation-postgres.test.ts` 的末尾；固定 16 套清单不变，AI 套件预期由 20 更新为 42，整体预期由 208 更新为 230，同时更新 runner 计数合同。覆盖迁移重放、新连接恢复、8 个并发实例只发一次、跨账号/项目/键/任务冲突、两次租约检查、响应丢失、发送后崩溃、迟到回执、数据库约束、事务回滚和持久化失败。

最终 `.tmp/verification-6.3-AK/results.json` 的 13 项检查全部 exit 0：根 Vitest 217 文件 / 1,885 项通过，常规运行按规则跳过固定 PG 16 文件 / 230 项；移动合同 669、API 合同 4、架构 137 模块、runtime lock 40 包、类型/移动规约/config/构建/资源预算通过。lint 0 错误、46 条既有警告。

第一轮独占 PG 16 套 / 230 项全部通过，报告 `.tmp/postgres-verification/3dcd147e-44c3-4103-a81d-598056f3bf1a/report.json`，容器已核验清理。随后将未知和已绑定恢复用例加强为全新数据库连接、全新 repository/service/Agent adapter，确认未知状态不发起任何外部请求、已绑定状态只做 manifest＋原 ID GET；这是本机进程重启行为的实例/连接模拟，不是移动 App 真机杀进程验收。

加强后再次完整检查，并串行重跑固定 PG 16 套 / 230 项：全部通过，0 跳过、无错误。最终报告 `.tmp/postgres-verification/86f28df5-5676-420c-8d1b-dd2071d385d8/report.json`；容器 `bf41121278c4b921a5d281a2ef27a0ed79f42ae7faac297bc77e16e31810ed68` 已删除且 verifiedAbsent=true，deploymentReady=false。两轮都没有修改测试超时或减少清单；首轮索引/日志保留为 `results-before-reconnection.json` / `postgres-before-reconnection.log`。

原始 50 个 WIP 与固定引用保持不变；未变更依赖、SDK、原生配置、真实环境或发布状态。主迁移清单维持 0093；报告中的 baseline schema 不代表候选表已在主环境部署。
