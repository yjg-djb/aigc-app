# 定制购买服务端整合：分叉预检与首轮保护

日期：2026-09-19；任务：IDO｜UI&UX 真机优化 3.0。

## 基线与本轮边界

新工作树 `ce29/app-ui-opt` 初始为干净的 detached `a7d69d2f433fcb9b6d32a4152a674c0ca2a0f35e`。已从用户指定的统一提交 `9919602a9e6a23b8b01c825ed519930115c94c05` 建立 `codex/mobile-ux-3-20260919`，没有把旧默认分支合进来。与后台汇总任务确认：本轮服务端身份、交付、报价订单和迁移审查没有并发编辑。

**本轮完成的是迁移分叉预检保护及来源审查，不是定制购买闭环。** 没有修改 mobile、UI、管理账号授权、历史迁移 SQL/checksum、价格公式或运行时迁移清单。没有构建、部署、服务器访问、真实 AI/支付调用。

## 用户会遇到的问题与本次修复

旧交易分支和 Designer 草稿分支都占用了 0124。把它们直接拼接，数据库升级工具此前会因为名称不同而接受两条同号迁移。之后即使运行时清单校验拒绝启动，也不能把这次混合升级当作兼容完成。

`server/storage/postgres/migrations.ts` 现在在执行任何迁移正文前检查：

- 输入清单内，同一个四位编号只能对应一个完整名称；否则连事务都不开始。
- 在原有事务锁下核对已安装账本和待执行清单；同号异名、已经混合的账本均拒绝继续。
- 提前检查本次清单中所有已安装迁移的 checksum，避免执行了前面的迁移正文之后才发现后面的历史变化。
- 不更新、删除、重编号任何账本记录，不添加豁免入口。原有不冲突的迁移切片调用仍可用；完整清单的顺序/前缀校验仍由现有 schema gate 负责。

兼容影响：已经带同号异名记录的数据库现在会明确失败，不能继续自动执行迁移。这是保护措施，需要经过独立审查的分叉升级方案；不要删除历史记录或禁用检查来通过。

## 两条历史的实际差异

只读核对以下提交，未运行其中任何迁移：

| 来源 | 已核对内容 | 整合约束 |
| --- | --- | --- |
| 当前 `9919602a9` | management App 清单截至 `0123_management_account_domains`；包含 Designer、试穿及独立管理账号 | 保留当前完整清单及 checksum，不能用旧交易分支的 composition root 替换 |
| 旧交易 `ef2adace11d66c73fed461c524aafdec6326e512` | `0124_cart_design_selection` 按 customization 摘要区分同 SKU 购物车行，并增加订单 purchase_rules；候选 shipping 使用 `0125_order_shipping_snapshot`；私有交付另有 `0126_merchant_design_delivery` | 这些表结构不等于已经核验作品权属或价格；后续交付、订单与图案迁移也要逐个核对依赖 |
| Designer 草稿 `c7cb05129` | `0124_designer_draft_workspace` 创建 `ai_designer_editors`，关联 session/user，带 RLS owner policy | 不能将该历史迁移直接改名后覆盖已经执行过它的环境 |
| 旧 standalone shipping 与当前 AI 候选 | 旧 `0094_order_shipping_snapshot` 与当前 `0094_creative_agent_submission_candidate` 也占用相同编号 | 不限于修复一个 0124 名称；standalone 和 App 账本必须分开核验 |

### 后续隔离数据库的分叉方案

不能靠把两个 0124 都装进同一清单来合并，也不能改历史 checksum。下一轮需要为来源账本分别定义明确的升级路径：

1. 当前统一 0123：保留 1–123 的原始历史，追加经过依赖审查的新整合迁移。
2. 已安装 Designer 0124：保留草稿 0124，使用新的追加迁移补交易能力，不再执行购物车 0124。
3. 已安装交易 0124 及其后续迁移：保留该交易分支的完整原始历史，核对其缺少的 Designer/管理域前置结构，用显式桥接迁移补齐；不能将其伪装成当前 0123 的普通前缀升级。

这是**分支专用升级清单**方案：历史账本可以不同，最终结构及权限合同必须一致。新增编号须在全量审查后统一分配；本轮不预占编号。运行时如需接受多个历史账本，必须逐一列出已演练的完整清单/hash，不能改成“仅看最高版本”或忽略额外记录。当前严格 runtime gate 保持原样。

每条路径均需在可丢弃的本地 PostgreSQL 数据库验证：升级/回滚、重复执行、历史行和 checksum 未变、RLS/独立管理账号未扩权、原款及同 SKU 两份设计可分别保留、最终 runtime gate 精确匹配。缺少任何一路证据时不能宣称兼容完成。

## 作品来源与私有交付的审查结果

`designer-session-repository.ts` 已有以下源码依据：

- 创建会话时根据数据库中的商品、店铺、分类和资格解析 template，不信客户端商品名/店铺名。
- generate 时再次核对商品资格、店铺和商品类型，并把当次 template、attributes、design、command 写入 `ai_designer_generations.snapshot`；generation 关联 user/session/session_version。
- `confirmed-design-repository.ts` 的确认记录关联 generation/user；来源记录保留 project/task/task_version、设计摘要和素材摘要。确认时检查所属用户及结果有效性。

后续桥接必须从指定 confirmation → 指定 generation → 该 generation 的 snapshot 读取来源，核对 user、session/project、session_version、task_version、identity 与资产摘要，不能读取会话最新内容替代已确认版本。没有商家来源的模板不能补一个默认商品或店铺。

旧 `merchant-design-delivery-repository.ts` 仍以 `creation_projects.id` 为入口，调用 `assertConfirmedCreation`，读取 payload 内的 confirmationId/baseProductId/baseStoreId 并创建交付记录。当前展示 work 的 ID 是 generation UUID。**没有现成的等价 ID 转换**；还需受控保存的 creation/版本关联及不可变副本，不得把 generation/confirmation/task ID 填入 creationId。

本轮仅源码审查，尚未新增上述桥接、对象存储复制、报价或订单读取接口；不开放移动端作品购买。任意 customization JSON、购物车摘要键或原款价格均不能替代权属、报价和私有交付凭据。

## 本地检查证据

- 新增 `tests/unit/postgres-migration-forks.test.ts`：首批 9 项修复前 6 失败、3 通过；包括两个 0124 双向分叉、0094 分叉、输入混合、已安装混合、提前 checksum 检查、合法切片及重复执行。
- 另补当前 standalone / Agent App / management App 三份真实迁移清单的兼容检查。最终新增 12 项全部通过。
- 与 `runtime-schema-gate`、`postgres-bootstrap`、`private-operations-entry` 合计 **4 文件、57 项通过**。数据库边界使用合成账本；这不是 PostgreSQL DDL 或事务回滚验证。
- 修改源码与测试的独立严格 TypeScript 检查通过；ESLint 0 错误/警告；`git diff --check` 通过。
- 完整 `tsc -p tsconfig.server.json --noEmit --incremental false` 未通过：复用依赖的顶层缺少 `@aws-sdk/xml-builder` 解析入口，报 `oss-private-transport.ts:2 TS2307`。本轮未修改该文件或依赖，不绕过类型检查，也未修改共享 node_modules。
- `docker ps` 显示 Docker engine pipe 不存在；没有启动共享服务或连接其他数据库。**隔离 PostgreSQL 演练仍未完成。** 没有运行会跳过数据库用例的集成套件来充当通过证据。

下一步仍是隔离数据库的分支升级演练，然后实现准确作品版本到私有交付的桥接；自动报价、订单留存与付款后商家读取继续列为未完成。源码完成、安装包交付、真机验收必须分开记录。

后续进度：汇总任务已对 `ba7a1e052` 独立运行普通完整 server tsc 通过。3.0 随后补充了[真实 PostgreSQL 历史重放、分叉拒绝与准确来源解析](custom-purchase-source-and-postgres-rehearsal.md)；各分支间升级桥接及购买/交付闭环仍未完成。
