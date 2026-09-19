# 定制购买：准确来源解析与 PostgreSQL 历史演练

日期：2026-09-19。基线 `ba7a1e0528cb0806778f6cb4c63bf6c2b04881ec`；分支 `codex/mobile-ux-3-20260919`。已与后台汇总任务核对基线和无并发编辑。

## 用户问题和本轮进度

同一件商品可以生成多份设计，继续修改会话后，购买旧作品仍必须取旧作品那一版，不能读最新会话覆盖它。服务器还必须拒绝别人的确认编号、未确认作品及已撤销的图片。

本轮新增服务端内部 `resolveDesignerPurchaseSource`，完成上述来源解析，并在真实、可丢弃 PostgreSQL 中验证。它尚未挂到 HTTP 或移动端购买入口，也不是 creation 保存、报价、订单或商家交付能力。

上一轮只有合成账本测试，本轮补上三份历史清单的真实 DDL 重放、分叉拒绝、重复执行及失败回滚。**没有实现分叉之间的升级桥接，也没有修改任何运行时迁移清单。** 不把“各分支可以独立重放”表述为“各分支已合并”。

没有 UI、依赖、原生配置、管理账号授权或历史迁移 SQL/checksum 修改；没有安装包构建、部署、服务器变更、真实 AI/支付调用。

## 来源解析合同

新增 `server/storage/postgres/designer-purchase-source.ts`：

1. 调用方提供经过认证的 user 及确认编号、generation、task、taskVersion、identity 摘要。只捕获这些明确字段，不把额外 JSON 中的 creationId、price 或 URL 回传成服务端事实。
2. 从 confirmation → reviewed source → Designer generation 读取，按同一 user、session/project 联结生成任务和 App creative task；不查询最新 session。
3. 核对 snapshot 内 command、template、designer_origin 与持久化任务输入/请求摘要，确认商品、店铺、模板、sessionVersion 均来自该 generation。再核对确认请求摘要、设计 identity 与 brief identity。
4. 检查账号 active、任务 completed、私有结果 active 且未过期，素材摘要/对象键与生成任务绑定相同；校验 storage identity 和私有对象键形状。没有真实对象存储读写。
5. 使用和撤销操作相同的 `ai-private-result:<generation>` 事务 advisory lock，并持有相关记录的共享锁。调用方必须拥有真实事务；后续换事务或异步复制完成后必须重新核验，不能把这次读取当成永久访问凭据。
6. 返回同一确认版本的 session/version、product/store、task/version、设计 JSON 和内部私有素材描述。不会生成 creationId、公开 URL、报价或订单；无商家来源的本地模板明确拒绝，不选择默认商品/店铺。

这里解决的是历史来源准确性。商品/店铺当前是否仍可售、SKU 是否可用、自动计价规则、库存、报价版本、最终交付副本仍须在后续交易流程分别核验；当前来源记录不授权下单。

## 实际 PostgreSQL 演练

专用临时容器使用本机已有 `postgres:16`，仅绑定 `127.0.0.1:56437`，合成账号 `agent_app_test`，数据目录使用 tmpfs、无宿主数据挂载。没有拉取镜像、访问旧服务器或其他业务数据库。

| 历史 | 精确来源 | 清单项数 / 最后 ID | 本轮实跑 |
| --- | --- | --- | --- |
| 当前统一版本 | `ba7a1e0528cb0806778f6cb4c63bf6c2b04881ec` managementAppRuntimeMigrations | 123 / `0123_management_account_domains` | 全量重放、重复执行、账本及账号不变、独立管理账号保护 |
| 旧交易 runtime | `ef2adace11d66c73fed461c524aafdec6326e512` agentAppRuntimeMigrations | 123 / `0134_graphic_publication` | 按实际有间隔的清单重放、重复执行、拒绝草稿 0124 |
| Designer 草稿 runtime | `c7cb0512973411da4f8d3c9fc0f0a5e8de688468` designerDraftAppRuntimeMigrations | 124 / `0124_designer_draft_workspace` | 全量重放、重复执行、拒绝购物车 0124、独立管理账号保护 |

旧交易 runtime 的 123 条不是连续 1–123，也不是包含全部 C18–C44 可选迁移。本轮只重放该提交实际导出的 runtime 清单，未声称私有交付 0126、订单绑定 0127 等全部附加能力已安装或验收。

历史夹具 `tests/fixtures/custom-purchase-histories.json` 从上述精确提交的归档源码中提取 `up` SQL 和 checksum。与当前完全相同的步骤只保存 ID/hash，测试必须先核对两者相同才复用当前定义；差异 SQL 保存在夹具内，并在执行前计算 SHA-256 核对。此夹具不加入运行时迁移。

当前/草稿的 0120 需要 `ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql`。首轮来源测试初始化因缺少 `agent_runtime_tasks` 失败，随后按现有 held 集成测试的真实前置顺序补齐。没有篡改 0120、添加空壳表或放宽约束。

迁移套件的 9 项覆盖：三份清单重放后重复执行保持每条 ID/checksum/applied_at 及既有账号不变；两个 0124 的双向混合同时被 generic executor 和完整 schema gate 拒绝；后一条追加迁移执行失败时前一条 DDL 和账本写入均回滚；历史 checksum 变化在缺失的前序迁移正文执行前被拒绝；当前/草稿环境中 consumer 不能插入 active 平台管理员角色，管理账号表仍启用 RLS。未做完整商家/平台权限矩阵。

## 来源集成测试与检查

新增来源套件 15 项，使用真实 Designer service、生成 admission、确认 repository 与 PostgreSQL；AI、图片与对象存储边界沿用合成 fixture：

- 原商品/店铺/版本/私有对象准确读取，重复读取稳定，不写 creation、购物车或订单。
- 同 SKU 的两个 generation 保持各自 sessionVersion；后续会话修改、混搭另一确认编号不能替换旧版本。
- 换账号、未确认 generation、错误 task/version/identity、无商家本地模板、非 Designer generation 均拒绝。
- 素材撤销、账号停用后拒绝访问。
- 事务持有来源锁时，另一个连接的撤销操作遇到受控 lock timeout；释放事务后撤销成功，随后读取失败。
- 注入不一致的 template/version/command fingerprint/brief 数据时拒绝。这四项是数据库返回边界故障注入，不是绕过不可变触发器篡改真实历史。

最终执行：

```text
node node_modules/vitest/vitest.mjs run
  tests/integration/designer-purchase-source-postgres.test.ts
  tests/integration/custom-purchase-migration-forks-postgres.test.ts
  tests/integration/designer-session-postgres.test.ts
  tests/unit/postgres-migration-forks.test.ts
  tests/unit/runtime-schema-gate.test.ts
```

在专用容器对应的 `DESIGNER_TEST_DATABASE_URL` 下：**5 文件、61 项通过，0 跳过**。其中真实 PostgreSQL 集成测试 **33 项**（15 + 9 + 既有 Designer 9）；迁移单元/边界测试 28 项。此处不是全仓 PostgreSQL suite、真实 S3/OSS 或真机验收。

修改源码与新增测试严格 TypeScript、ESLint 均通过。架构检查通过（424 个服务端模块）；diff whitespace 检查通过。

当前工作树复用依赖仍缺顶层 `@aws-sdk/xml-builder` 解析入口，普通完整服务端 tsc 报该既有 TS2307。另用临时 tsconfig，仅将该模块映射到已有缓存的同版本 `3.972.37`（没有改源码、共享依赖或关闭任何检查），**完整服务端 tsc 通过**。此前汇总环境已对上一提交运行普通完整 tsc 通过；本轮仍交由其独立复核普通命令。

全部测试数据库已清理；容器 `abca4f04fe00e21ceba7f3cf6ef53a8443682178df661785ba90c24f9f782618` 经 ID、专用所有权标签和 tmpfs/无绑定挂载核对后删除。没有停止 Docker 或修改其他容器。

## 尚未接通

下一步是明确的追加迁移与持久化作品版本关联，然后接私有交付复制、自动报价和订单留存。本轮没有把 generation/confirmation 当 creationId，也没有开放作品购买、收费、下单、公开发布或商家读取设计。

商家付款后才能看完整设计、删除原作品/注销不影响订单资料的规则仍保留，但本轮来源解析不承担订单留存：账号或素材不可用时会拒绝新读取；将来的订单履约必须使用已完成的独立订单交付副本。

自动报价公式、图案权威面积与真实厘米换算没有新增假设。UI、安装包、部署和真机验收继续遵循用户逐项授权规则。

后续进度：[私有确认版本持久化候选](custom-purchase-version-persistence.md) 已增加独立 designVersionId、0135 受限候选迁移及真实 PostgreSQL 并发/回滚/RLS 证据；私有交付复制及购买闭环仍未接通。
