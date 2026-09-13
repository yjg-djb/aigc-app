# IDO 店铺管理与平台管理：实施与验证

日期：2026-09-13。状态：已补充第二批用户、AI 配额及作品监管实现；详见 ADMIN-platform-supervision-audit.md，**全量后台任务尚未完成，未部署**。

## 基线与范围

- 独立工作区：`C:/Users/pp/.codex/worktrees/24d1/app-ui-opt`，分支 `codex/admin-management-20260913`。
- 初始默认分支为旧 `a7d69d2f4`，与 B37 相差 3395 文件。阅读 ADR-0001/0002 后，从指定 `51fd051e26082201d6fc9ce829488518868426a7` 新建分支，没有合并整条其他任务分支。
- 遵守 AGENTS.md、五层架构与已有 TypeScript/PostgreSQL、OIDC、平台 RBAC。消费端页面与 `apps/mobile` 源码未修改。
- 阅读 B37 交付及 f45d AI 修复证据。未将本分支视作最新 staging AI runtime 的替代版本；未移植或回退 `77dca4f0c` 及 `6d16b6771` 后端修复。
- 没有生产数据库变更、真实资金操作、付费 AI 调用、IPA/APK/EAS/OTA 构建。

## 功能与数据映射

| APP 业务 | 店铺管理 | 平台管理 | 共用接口/事实源与当前证据 |
| --- | --- | --- | --- |
| 商品、规格、价格、库存、上下架 | 复用 StoreProductManagerPage、规格管理、库存中心、批量导入 | 复用商品审核 | `/api/products`、merchant catalog、product governance；products / product_variants，无第二套商品数据 |
| 模板、定制属性、制造限制、元素 | 商品管理已有制造配置、模板及产品资源类型 | 商品审核、品牌/IP 登记与审核 | `/api/merchant/manufacturing-profile`、商品 template；产品资源与制造配置继续由原服务裁决 |
| 品牌、IP 范围与有效期 | 现有商品授权选择；看板仅统计本店有效授权 | 新增登记、分页查看、审核通过、驳回、停用品牌、撤销授权 | `/api/admin/policy-governance`、policy_governance_resources/events；APP 公共目录直接读取同一授权数据 |
| 订单、支付、履约、售后 | 复用订单履约和结算页 | 复用全平台订单、已有治理中心退款面板 | 原 commerce / after-sales / settlements 服务；未增加“标记支付成功”或直接改生成状态接口 |
| 创作与试穿 | 不暴露跨账号私有生成资源 | 新增分页生成状态查看；复用原 AI 复核入口 | `/api/admin/operations/ai/generations`；ai_generation_jobs，显示预估积分及定价版本，不展示提示词、图片密钥、签名材料 |
| 店铺与平台看板 | 新增数据库当前状态聚合，仅当前所有者的活动店铺 | 使用原平台 overview，补充中文指标口径 | `/api/merchant/overview?store_id=…` 和 `/api/admin/overview`；范围与统计时间明确，无演示营收 |
| 测试额度、材料授权、确认设计、两件套试穿 | 不增加会绕过原有效期的编辑器 | 仍需与当前 staging candidate runtime 的策略接线 | 当前 AI grant / credit reservation / private-result / source-grant 是独立受控服务；本轮不复制状态表或提供通用 SQL 编辑器 |

## 本轮新增

1. 独立入口 `/manage/store`、`/manage/platform`；对应导航、看板、登录提示及权限失败页。消费端原入口保持原样。
2. 店铺页必须通过 `getMerchantStore` 返回活动店铺，空结果不挂载管理功能；平台必须通过 `/api/admin/access`。角色变化/账号切换按账号和 MFA 状态重置界面，子功能深链也检查授权。
3. 新店铺看板服务使用当前认证账号，在数据库中按 `owner_id`、`status='active'` 以及可选店铺 ID 解析范围。持有店铺行共享锁后聚合；即使身份角色为 admin，也不能在店铺接口任意指定别人的店铺。
4. 六项店铺指标：商品总数、active 商品、pending_review 商品、低库存规格、未完结本店履约、当前有效 IP 授权。全部是当前状态快照，不是今日新增、营收或到账；有效授权不等于特定商品已经满足所有购买条件。
5. 原 AI 运营路由之前仅检查身份管理员和 MFA；在正常 `bootstrap.mjs` 的路由队列前补充数据库 `platform.ai.read/manage` 授权。原服务的身份管理员/MFA要求继续执行。该改动不自动覆盖独立 candidate host。
6. IP 登记服务端新增必填权利主体、IP 名称、证明编号、私有证据路径；拒绝签名 URL、外部链接、路径穿越、非法范围列表。不再让无效分类输入被静默过滤成“全部分类”。保存复用原幂等、治理审核及审计链。
7. 授权登记与审核列表可分页；启用/撤销必须有操作原因；状态和有效期由已有服务核验。平台任务页只读取任务，无生成、重试或伪造成功操作。

## 验证证据

本机专用 PostgreSQL 16 容器 `ido-management-24d1-test`，仅绑定 `127.0.0.1:56441`。测试数据库 `management_test` 和 `management_catalog_test` 与其他任务、staging、生产隔离；测试后停止容器，保留本机数据供复核。

- 新集成 `management-dashboard-postgres.test.ts`：7 项通过。覆盖空店铺真实零值、两个店铺不同商品/规格计数、跨店 ID、admin 身份不能跨店、consumer 拒绝、商家 MFA 后仍不能访问平台看板/角色/规则、库存变化、正式店铺治理停用及审计。
- 其中授权联动测试通过平台服务创建、启用、撤销授权；APP 公共 catalog repository 先可见后隐藏；店铺有效授权计数从 1 回到 0；三条治理事件存在。不会用单纯界面刷新替代这一数据库证据。
- 原公共目录 PostgreSQL suite：12 项通过，含授权撤销/到期、搜索、分页、分类和公开字段边界。
- 管理入口/看板、AI 授权 guard、原 merchant catalog/route、platform governance、product authorization：7 文件 25 项通过。
- 新 IP 服务端登记校验：11 项通过，含证据必填、外链/签名路径拒绝、非法分类与范围拒绝。
- Web 源码类型检查、后端类型检查、新文件 ESLint 零警告、架构门禁通过；Web `vite build` 通过。这是 Web 静态产物，不是移动安装包。
- 全仓 `tsc -b` 未通过：既有移动客户端测试混入 Web 测试类型图，`tests/fixtures/display-agent-submission.ts`、`agent-app-client`、`try-on-mobile-client` 等出现 React Native 与 DOM 的 fetch/RequestInfo 类型冲突。没有关闭校验或修改消费端来掩盖失败；单独检查全部 Web src 以及 server。
- Playwright 本地测试夹具：1440px 店铺看板、390px 窄屏、平台 IP 表单通过；无页面异常、无窄屏横向溢出，并目视检查截图。**截图为明确标记的测试数据，只是布局证据，不是生产登录/业务验收。** 本地脚本和截图位于 `.tmp/management-check/`，不进入部署产物。

## 使用入口与部署接线

- 本机 Web 预览可用 Vite；正常入口为 `http://127.0.0.1:5186/manage/store`、`http://127.0.0.1:5186/manage/platform`。未配置身份服务时如实显示配置缺失，不自动进入测试身份。
- 真实使用需配置已有 `VITE_OIDC_*`、API 同源代理、OIDC 回跳允许列表以及标准 PostgreSQL API；平台需要当前数据库角色赋权及 MFA。不要复制其他工作区的凭据到浏览器。
- SPA 服务器须对 `/manage/*` 回退到 index.html，并将 `/api/*` 转发到对应服务。新看板路由装配在标准 `server/bootstrap.mjs` 中。
- 第一批无迁移；第二批增加显式启用的 `0122_platform_supervision`。默认稳定/候选 schema 清单保持原样。启用方法及限制见新监管核查文档；不能直接升级当前 staging candidate host。
- 合入最新工作线时选择性应用本轮文件，保留当前 AI、试穿、支付候选 runtime 的已验证修复，不能用整份 B37 bootstrap 覆盖线上新文件。

## 尚未完成与接续顺序

本轮不是“以后所有数据和规则都能直接在后台操作”的全量交付。

1. **运行时接线**：B37 staging 已使用更新的 AI/candidate 网关。需将后台服务与该 host 的认证、路由和 schema 逐项对齐，再完成真实账号店主/平台角色的只读验收。当前没有部署授权或生产接线验收。
2. **额度与材料管理**：第二批已提供个人 AI 每日/并发上限、可用积分调整和额度到期时间的审计编辑器。材料/模特 grant、生成成本政策编辑器仍未补齐。需复用现有额度预留和 grant 生命周期，不能把修改账本余额或延期所有材料当作快捷实现。
3. **素材全流程**：现有商品素材上传已复用，但私有授权证明上传/选择、验证对象实际存在、授权文件预览及模板/IP 元素专用工作流仍未补齐。现在登记表接收已上传私有对象路径，不能把路径校验等同于凭证真实性验收。
4. **平台运营深度**：第二批已增加作品发布配置与售后队列入口；分类编辑、完整财务、AI人工任务处理、时间段趋势看板仍需补齐。当前看板只提供明确口径的状态快照；没有伪造营收曲线。
5. **权限全覆盖**：新店铺读模型和既有商品治理进行了隔离测试，但未完成所有历史退款、结算、candidate route 的逐接口 RBAC 审计。部分旧服务仍附加粗粒度身份管理员条件，平台角色分配与身份角色组合需联调。
6. **验收**：真实后台账号登录/MFA、真实文件上传、APP 真机配置响应未验收；支付宝仍限内部体验，不声称真实到账/上线验收通过。

建议后续先完成 1 和 2，随后补齐 3/4，再进行多角色真实会话、跨店读写及 APP 真机回归。新增加的独立入口和安全校验可单独评审，不能据此将整个后台项目标记完成。
