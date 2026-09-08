# C 第二轮：C3 管理员存储归属只读诊断

2026-09-08。分支 `codex/parallel-c-round2-20260908`，公共基线 `95c62c1227bc3ae1a92344e6472f736068531cce`。旧分支及第一轮提交保持。本轮提交为本文件所在的 `feat(ai): expose paginated ownership diagnostics to administrators`。

## 行为

新增候选 `GET /api/admin/ai-private-recovery/ownership-blocks?limit=20&after=<generationId>`。候选库内的有效管理员在AAL2下可读，不按当前Agent scope过滤。诊断以原cleanup sources/publication/result为起点，Agent submission仅用于存在性标识，因此没有submission的历史结果仍完整可见。

专用DTO只有 `generationId / state=needs_review / reason / agentScope`，reason为 `original_identity_missing` 或 `cleanup_identity_mismatch`，agentScope为 `missing` 或 `recorded`。不输出账号ID、scope哈希、endpoint、bucket、owner、objectKey或凭据。`items / nextCursor`用UUID升序keyset分页，limit为1–50（页面固定20），读limit+1判定下一页；不使用offset或候选25项窗口。新记录插入或旧记录条件变化时遵循普通keyset实时列表语义，刷新首页可重新扫描；不声称跨请求数据库快照。

候选路由和服务均检查管理员/AAL2，仓库在同一事务中锁定并检查profiles活跃状态及account_roles中当前有效admin角色，再SELECT诊断。DB撤权后原token不能继续读取。新路径只接受GET，拒绝多余/重复查询参数，没有写入、补绑、删除或重新生成接口。原恢复snapshot/revision/审核备注行为和所有迁移checksum不变。

管理员“私有任务复核”页增加“存储归属待核对”分区，独立加载、错误/空态、重新读取首页及下一页。无submission行标识“缺少 Agent 范围记录（历史任务）”。归属分区没有表单或逐条操作。AAL2/DB权限失效后隐藏原任务及诊断内容，保留重新登录提示；换页或卸载取消请求并拒绝迟到旧页。

## 技能与界面约束

已宣布并完整读取ui-ux-pro-max SKILL，搜索UX `pagination loading feedback`，读取quick-reference的可访问性/交互/性能条目。React查询返回的19.2 Actions建议与项目React18不符，未采用；保留当前组件模式。沿现有卡片、字体、slate/amber语义颜色、focus-visible与min-h-11按钮，不引入依赖/设计系统或动画。ID使用break-all，容器flex-wrap和响应式两列，加载区具有aria-busy/status，原因不只靠颜色。已通过实际React DOM页面装配验证；未开展独立浏览器像素/设备视觉验收。

## 修改文件

- `server/context/ai-private-operations.ts`：专用DTO与仓库只读接口。
- `server/storage/postgres/ai-private-cleanup-repository.ts`：有界分页查询，复用原归属source规则。
- `server/storage/postgres/ai-private-operations-repository.ts`：当前DB管理员授权后的诊断读取。
- `server/orchestration/ai-private-operations-service.ts`、`server/api/routes/ai-private-operations-candidate-routes.ts`：服务与专属候选GET路径。
- `src/app/features/admin/privateRecoveryApi.ts`、`usePrivateRecovery.ts`、`PrivateRecoveryPanel.tsx`：typed解码/会话请求、分页hook和页面装配。
- 专属测试：`tests/integration/ai-private-ownership-operations-postgres.test.ts`、`tests/unit/usePrivateOwnershipBlocks.test.tsx`，适配/扩充`ai-private-operations.test.ts`、`privateRecoveryApi.test.ts`、`usePrivateRecovery.test.tsx`。
- 本文。没有修改主API登记/bootstrap/worker、移动代码、主schema、迁移SQL/checksum、共享runner/policy或依赖锁。

## 实际验证

- 严格TypeScript：生产依赖链、React页面、新PG和相关单元通过；lint最终0错误/0警告。
- `ai-private-operations`、`privateRecoveryApi`、`usePrivateRecovery`三个单元文件67项通过；新`usePrivateOwnershipBlocks`3项通过。合计70项覆盖：只读路由/AAL2/参数约束、DTO敏感字段及不合法分页拒绝、迟到响应、卸载取消与撤权清理。
- 新专属PG suite **3项通过**，实际67.98秒（用例65.72秒），无失败/跳过：
  1. 0102前创建26条无submission的合成历史NULL归属结果，迁移后通过真实HTTP候选路由→服务→PG仓库→typed API→PrivateRecoveryPage，两页20+6条全部可见且不重不漏；响应只有4个准许字段，private/no-store；读前后5张任务/私有结果/意图/清理/复核表数据完全一致，零对象IO。
  2. 页面已加载后真实数据库撤销admin角色，刷新被HTTP403拒绝且页面移除诊断；原client再次读取仍403；数据/对象IO不变。
  3. 正常有归属对象通过真实发布链路创建并撤权；实际等待60秒宽限后仍能清理，26条旧记录没有对象IO。
- 数据库/事务/触发器/仓库、候选loopback HTTP、共享HTTP client和React DOM组件均真实运行；认证token→合成admin principal映射、迁移前已完成任务状态、Agent/文件/审核/S3 HTTP数据是显式合成边界。没有真实AI或桶调用。
- 首次严格类型需导入已有jest-dom匹配器类型，旧服务精确键清单需加入新只读方法；修正测试后通过。初次lint指出新增effect直接使用ref的清理提示，改为稳定invalidate回调后零警告。未弱化检查。

## PG登记与交付

新文件 `tests/integration/ai-private-ownership-operations-postgres.test.ts`，**3项**，需总控登记根隔离PG inventory。当前专属执行变量 `C_OWNERSHIP_TEST_DATABASE_URL`，严格允许 `postgresql://c_storage:c_synthetic_only@127.0.0.1:56433/<空库>`。命令：`node node_modules/vitest/vitest.mjs run tests/integration/ai-private-ownership-operations-postgres.test.ts`。必须空库，因为先建立0102前历史行再迁移。未设置专属变量时跳过，未自行更改共享runner或TEST_DATABASE_URL入口；总控可按既有安全规则适配。

本轮唯一PG容器 `ido-c3-ownership-5682-20260908` / `d97b077b5dd681527bdfac9c0ff6b282f8a80ab6dc6a1b58fc6898dcb1975286`，回环56433，数据库c3_ownership，已核验并移除。依赖只复用既有node_modules，未安装、升级或复制凭据。50项冻结WIP在切分支前/后及提交前逐项状态、字节、SHA256通过，index未包含WIP。

真实管理员OIDC环境/真实历史来源证据、主API启用与部署、浏览器/设备视觉验收仍未做；未将合成测试作为生产或真实上游验收。总控在合并后统一运行完整回归，本线未重复CX/根全量。
