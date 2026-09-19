# 定制购买：私有确认版本持久化候选

日期：2026-09-19；基线 `8e710776c7778482beb4fafed960ed25370a4437`，分支 `codex/mobile-ux-3-20260919`。后台汇总任务确认基线不变、相关模块无并发编辑，并核对/保留本轮候选编号 `0135_designer_purchase_versions`。

## 本轮完成什么

上轮只能从确认记录准确读取设计来源。本轮增加持久化私有版本：相同确认记录在网络重试或并发保存时得到同一 `designVersionId`；不同确认记录分别留存，不把旧设计覆盖成新设计。断开数据库连接后可按版本编号重新授权并读取。

这是一项内部候选能力，**未挂 HTTP、mobile、确认按钮或购买入口**。没有写 `creation_projects`、购物车、报价、订单或公开内容。`designVersionId` 是新版本记录主键，不是 generation、confirmation、task、session 或旧 `creationId` 的别名。

旧交易交付代码依赖 `creation_projects.id` 和通用 payload，不能直接接收 generation。此次选择建立明确的版本合同，再让后续交付适配它；没有为了复用旧接口伪造 creation 行或把作品自动发布。

## 持久化和权限合同

新增 `designer-purchase-version-repository.ts`：

- `capture(user, selection)` 在真实事务中先调用上轮来源解析，核对精确确认版本、账号和私有结果，再写入版本表。
- `(user_id, confirmation_id)` 是自然回放键。相同确认记录共享一个版本编号；同一 generation 的另一个明确 confirmation 属于另一条确认记录，不覆盖前一条。
- 并发调用沿用 private-result advisory lock。回放也重新核验来源，不直接因为数据库已有记录就返回成功。
- 保存不可变的完整来源 JSON 及其 SHA-256；读取时从保存的选择重新解析当前授权来源，并核对快照摘要。客户端额外字段不能成为价格、creationId 或公开 URL。
- `resolve(user, designVersionId)` 需要同一账号且来源仍有效。账号停用、素材撤销或到期后，这条关联不能恢复新访问/购买授权。

候选数据库表 `designer_purchase_versions`：

- 明确外键关联 owner、confirmation、Designer generation，独立 UUID 主键，唯一 owner/confirmation。
- SQL trigger 从数据库确认/来源/任务/Designer snapshot/私有结果联表核对保存字段，拒绝伪造商品、店铺、任务、身份摘要或素材。
- 更新/删除版本记录均拒绝；数据库计算 SHA-256 核对原始 JSON 文本。创建时间由数据库设置。
- RLS 限制 owner 且账号/私有结果仍有效；无 PUBLIC 表权限。测试使用 `NOSUPERUSER NOBYPASSRLS` 角色验证，不把表 owner 自动绕过 RLS 的结果当成权限证据。

这份快照只是私有来源证据，**不包含已复制的独立图片文件，不是永久订单交付副本**。将来订单要使用独立交付副本，不能依赖此处重新读取已注销账号或撤销作品。物理删除策略与既有不可变确认记录的外键限制保持一致；本轮没有变更账号注销流程。

## 候选迁移适用范围

- 新迁移：`0135_designer_purchase_versions`，SQL 文件与 checksum 独立。
- 候选完整清单：原 management App 的 **123 条原始 ID/checksum** + 本条 0135，总计 124 条。
- 0135 编号不会补造 0124–0134 账本记录，也不意味着那些功能已经安装。
- `installDesignerPurchaseVersionCandidate` 在同一事务/schema advisory lock 下，只接受**完整且精确匹配的 management 0123**或已经精确安装的本候选清单。拒绝更早的 0122 前缀，也拒绝旧 commerce、Designer draft 分叉。
- 安装与重放继续使用完整 schema gate；没有修改、删除、改名历史迁移或 checksum，没有放宽 runtime gate。
- 当前生产/运行时 `managementAppRuntimeMigrations` 仍截至 0123，未导入候选安装器。候选安装后旧运行时的 0123 gate 会拒绝它；上线前必须有独立的运行时接入与升级验收，不能直接把候选当作透明升级。

旧分叉到统一能力的完整桥接仍未实现。本轮只落实“从当前统一基线追加私有版本表”的受限候选路径。

## 实际验证

使用本任务新建的 PostgreSQL 16 容器，端口仅绑定 `127.0.0.1:56437`，合成凭据、tmpfs 数据盘，无宿主数据挂载。AI 与对象存储边界均为合成 fixture，无真实付费调用。

来源套件由 15 项增至 **22 项**，新增 7 项覆盖：

1. 六个并发捕获仅一个初次写入、一个稳定版本编号；断开重连后仍可读取。
2. 同 SKU 的两个确认版本各自保存，旧版不被覆盖，旧版重试返回原编号。
3. 跨账号、错误任务版本拒绝且不新增记录。
4. 调用方事务失败后无半条版本记录，重试正常写入。
5. 数据库拒绝修改、删除和重新计算 hash 后伪造店铺的快照。
6. 撤销素材后，已保存版本的读取和回放均失败；不会把已有记录当永久访问许可。
7. 无 RLS 绕过权限的数据库角色，只能读取自己的有效版本；跨账号和撤销后不可见。

历史迁移套件由 9 项增至 **13 项**，新增候选完整安装/回滚/重复执行、历史账本前缀不变，以及拒绝 commerce/draft/0122 三种不支持来源。实际验证了候选回滚后表不存在、账本恢复；成功安装仅新增 0135。

最终回归：

```text
tests/integration/designer-purchase-source-postgres.test.ts       22
tests/integration/custom-purchase-migration-forks-postgres.test.ts 13
tests/integration/designer-session-postgres.test.ts                9
tests/unit/postgres-migration-forks.test.ts                        12
tests/unit/runtime-schema-gate.test.ts                            16
合计：5 文件 72 项通过，0 跳过；其中真实 PostgreSQL 集成 44 项。
```

修改代码与测试的严格 TypeScript、ESLint 通过；完整服务端 tsc 使用上轮临时 paths 映射至已有同版本 xml-builder 缓存后通过，未改共享依赖或关闭检查。普通命令的本地依赖入口问题仍按前文记录，汇总任务可在其完整依赖环境独立复核。架构检查通过（427 模块），diff whitespace 检查通过。

全部临时测试数据库已清理；专用容器 `32f72d7322d64d491fbc05530afc878291d26c2ac6c6c318b2497f251907bf69` 在核对 ID、所有权标签、tmpfs 及无绑定挂载后删除。没有修改其他容器或现有服务器。

## 还没有完成

下一步基于此版本编号准备私有交付副本，验证复制失败恢复、相同版本重试以及素材到期/撤销竞态；再接自动报价、订单和付款后商家读取。下单所需的商品资格、规格、价格版本、库存及报价规则仍需要独立验证，此版本记录不替代这些凭据。

没有 UI 修改、安装包构建、部署、移动端入口开放或真机验收。商家仅付款后可见完整设计、删除原作品/注销不影响已下订单资料的业务规则保持不变，本轮不声称已实现它们的完整交付链。
