# IDO UIUX 4.3 接手交付文件

交付日期：2026年10月7日，Asia/Shanghai。来源窗口：IDO｜UI&UX 真机优化 4.2。接收人：用户及后续 4.3 窗口。

**当前结论：最新的立即购买、购物车分流与简化收银台已提交并通过本地验证，尚未部署、尚未进入新安装包。已有 iPhone 0.1.0 build 19；支付宝仅为内部候选，真实付款和退款未完成验收，不能宣称支付整体已经完成。**

本文是工程接手依据，不是部署、构建、真实交易或扩大 UI 修改范围的授权。历史记录与下方更新冲突时，先按日期、源代码提交和实际验收层级核对。

## 1 先找到正确工作目录

| 项目 | 接手时核对值 |
| --- | --- |
| 实际开发工作树 | `C:/Users/pp/.codex/worktrees/ce29/app-ui-opt` |
| 开发分支 | `codex/mobile-ux-3-20260919` |
| 最新业务代码提交 | `7458593a3167775c52c73fe6748de4526ea399f4` |
| 直接购买服务端提交 | `e564a522b2ca89f5676cc5208905852d451f1ea5` |
| 本轮修改前基线 | `4073449647f620e3bc5b24fa64d80b6210bf79d2` |
| 修改前检查点 | `checkpoint/direct-buy-before-20261007-v1` |
| 本轮交付记录 | `docs/optimizations/2026-10-07/direct-buy-checkout.md` |

桌面默认项目目录是 `C:/Users/pp/Documents/Codex/2026-07-08/new-chat/work/app-ui-opt`，但它位于旧分支 `codex/ts-postgres-dev`，有大量其他未提交修改。**不要在默认目录继续改移动端，不要把两个目录的代码混用或清理旧目录来制造干净状态。** 本文件在默认目录的 `deliverables` 下另有一份便于用户打开的副本。

交付时 ce29 的业务修改均已提交，只有原有四处未跟踪 Python 缓存：`ops/designer-workspace/__pycache__/`、`ops/display-repair/__pycache__/`、`scripts/__pycache__/`、`scripts/experience-catalog/__pycache__/`。已保留；接手时重新检查，不假设其他窗口不会继续提交。

可先只读执行：

```powershell
Set-Location 'C:/Users/pp/.codex/worktrees/ce29/app-ui-opt'
git -c safe.directory=C:/Users/pp/.codex/worktrees/ce29/app-ui-opt status --short
git -c safe.directory=C:/Users/pp/.codex/worktrees/ce29/app-ui-opt branch --show-current
git -c safe.directory=C:/Users/pp/.codex/worktrees/ce29/app-ui-opt log -5 --oneline
```

## 2 必须延续的用户规则

完整规则见实际工作树的 [AGENTS.md](C:/Users/pp/.codex/worktrees/ce29/app-ui-opt/AGENTS.md)。默认目录的 AGENTS 较旧，不能据此忽略后续用户约束。

1. **未经具体允许，不改消费者 APP 的其他 UI 布局、组件和视觉呈现。** 本次已明确授权的范围是购买流程简化、立即购买与加购分离、加号图标；前一轮已授权订单确认去重复、展示选择勾移到右下、卡片进入详情、展示浮层左滑移除。无需重复申请同一范围的许可，也不能扩展为整套 APP 重设计。
2. 店铺端和平台管理可根据 APP 业务需要配套优化；已授权的非可视控制器、接口、状态恢复、测试和文档工作继续推进。不要把消费者 UI 限制误套到所有后台工作。
3. **每一次新的安装包构建必须单独得到明确许可。** AGENTS 原文：`Every new installation-package build (including IPA, APK, and a new or retried EAS cloud build) requires explicit user approval covering that build before execution.` build 19 的许可已使用。继续优化、接手窗口、提交交付文件都不是新构建许可；不得提前上传构建源码或创建另一 EAS job。
4. 大改、部署及获准构建前核对 Git 并留检查点；分阶段提交，记录准确源码、产物摘要、验证层级和回退办法。保留用户及其他窗口修改，不做 destructive reset/clean。Git 不能回退数据库、资金、凭据或远端状态。
5. 用户不接受反复上传包、反复跑相同步骤而没有业务进展。先定位根因，说明这一步解决哪个实际问题；遇到工具失败换可行方法，不因审批服务故障继续叠加部署脚本。
6. 真实付款需确定订单、金额和执行者；退款需确定当前商户签名策略与范围。不能把“接入支付宝”扩大解释为任意资金交易。生成、公开发布和删除真实用户资源也须在明确授权范围内。
7. 不让用户重新提供已经存在的资料；优先复用并核验已有配置、回执和文件。上传文件哈希一致只证明字节一致，不证明流程正确或仍适合当前状态。

### 移动端技术约束

修改移动架构、依赖、Expo、原生 SDK、支付、推送、深链、媒体或发布行为前，完整阅读：

- [ADR 0003](C:/Users/pp/.codex/worktrees/ce29/app-ui-opt/docs/adr/ADR-0003-React-Native-Expo移动端架构与原生SDK治理.md)
- [移动端 AI 开发强制规约](C:/Users/pp/.codex/worktrees/ce29/app-ui-opt/docs/architecture/移动端AI开发强制规约.md)
- [架构策略](C:/Users/pp/.codex/worktrees/ce29/app-ui-opt/config/mobile-architecture-policy.json)
- [SDK 注册表](C:/Users/pp/.codex/worktrees/ce29/app-ui-opt/config/mobile-sdk-registry.json)

使用 React Native、TypeScript、New Architecture、Expo Development Build；Expo Go 不是真机原生验收证据。未经准入和 spike 证据不增加或升级原生依赖；业务页面通过 `src/platform/` typed adapter 调用 SDK，不直接导入。关键中国 SDK 优先自有 Expo Module 与 config plugin；不手改 CNG 生成的 ios/android。原生依赖或配置变化要新二进制，不能靠 OTA 绕过。

支付、退款、订单、库存、AI 完成状态以服务器权威回读为准，SDK 回调不等于成功。秘密不得进入 JS、app config、仓库或 OTA。页面不直接 fetch，使用单一 typed API client；不新增第二套全局状态；遵守既定状态归属。UI 使用共享 tokens、Safe Area、响应式和 i18n。不得用模拟成功、吞错、宽泛 any、关闭检查绕过失败。组件职责阈值触发审查，不机械拆分。移动修改须过 guardrails 及相关类型、行为、集成、设备、发布检查，明确哪些还没做。

## 3 当前进度与交付状态

| 范围 | 已完成 | 尚未完成或边界 |
| --- | --- | --- |
| 立即购买 | 选择规格后进入独立结算；只结算当前普通商品 SKU，不读写或清空原购物车 | 最新代码未部署，未进入 build 19；定制作品沿原有定制购买协议，不把它强塞进普通商品 direct 合同 |
| 加入购物车 | 商品详情加购按钮加 `+`；打开自己的规格选择与加购路径 | 真机显示和手势仍待验收 |
| 订单确认与收银台 | 自动读取默认地址、服务器价格；展示商品规格与金额，去支付后进入简化收银台；不再重复确认商品或绕进购物车 | 保留必要隐私授权、取消、失败、未知结果恢复；不自动发起付款 |
| 登录与恢复 | 直接购买和购物车的未决提交分开；重新登录回商品详情重新读取；旧账号回调被隔离 | 本地测试不能扩大为所有真实杀进程、设备恢复场景通过 |
| 展示页前一轮优化 | 卡片主体开详情、右下独立选择；左下商品浮层左滑显示移除按钮 | 移除只取消当前展示选择，不删除私有作品、收藏或购物车；在 build 19 的源码范围内，仍需设备验收 |
| 服务器购买服务恢复 | 用户回传 `purchase-service-live`、健康和购买结构检查通过、已开放访问 | 这是历史现场回执，不是本次实时探测，也不是业务、付款、退款验收；无需重跑恢复入口 |
| 支付宝 | 自有原生模块进入 build 19 的受限 iOS 候选；签名、通知、查单等有本地验证及历史公开就绪记录 | 当前手机真实调起、返回、到账及退款未完成验收；productionEligible=false |
| 售后 | 有资格、金额、幂等恢复和平台退款等前期实现与测试 | build 19 的消费者售后提交仍禁用；不能说退款售后链完整可用 |
| 创作和作品 | 有确认到详情、私有保存、我的作品及定制报价等实现；此前修复模板普通修改被强制多视图等问题 | 仍需准确服务版本与受控样本的全链验收；保存不是自动公开发布 |

### 最新直接购买修改的根因和实现

旧“立即购买”复用了加购及打开购物车回调，服务器结算又要求整车内容一致。现在引入显式 `source: "direct"`：`expected_cart_version: null`，恰好一个非定制商品行，有效地址和当前价格版本。服务器继续执行地址归属、SKU、金额、库存、订单事务与幂等保护，只跳过购物车归属检查及购后购物车删除。旧购物车协议不变；无数据库迁移。

关键文件相对 ce29：

- `apps/mobile/App.tsx`、`src/platform/navigation/consumerNavigationStack.ts`、`loginNavigation.ts`：路由及登录返回。
- `apps/mobile/src/features/market/PublicProductDetailScreen.tsx`、`PublicProductCartPanel.tsx`：购买与加购分流。
- `apps/mobile/src/features/commerce/DirectCheckoutScreen.tsx`、`ConnectedCheckoutScreen.tsx`、`CheckoutCashier.tsx`：地址、结算和收银台。
- 同目录 `useCheckoutController.ts`、`checkoutModel.ts`、`OrderPaymentStatusCard.tsx`：提交恢复与权威支付状态。
- `apps/mobile/src/shared/commerce/directPurchase.ts`、`commerceTypes.ts`、`commerceRepository.ts`、`commerceDecoder.ts`：typed direct 协议。
- `server/context/commerce.ts`、`server/storage/postgres/commerce-repository.ts`、`server/storage/memory/commerce-repository.ts`、`server/api/contracts.ts`：服务端合同与事务。

**发布顺序：先让匹配服务器支持 direct 合同，再让新客户端使用；不能只装新客户端而保留旧接口。** 本次没有执行远端发布。

## 4 安装包与支付验收边界

已有包：iPhone `0.1.0 (19)`，EAS job `9e7e3b0b-beab-4823-813a-2912cbb2e643`，历史记录状态 FINISHED，完成时间北京时间 2026年10月7日 08:01。固定源码 `068a443b078d025487ab97cf50bd6977528de0af`，**不包含随后 e564a522b 和 7458593a3 的直接购买修复**。

- [历史安装与构建页面](https://expo.dev/accounts/ido_pp/projects/ai-personalization-mobile/builds/9e7e3b0b-beab-4823-813a-2912cbb2e643)
- IPA：18,048,171 字节；SHA256 `9e22435b9e55a823a1995076911f1be917978f60e9c98afaccccd068b04e4ec1`。
- 证据：[构建交付记录](C:/Users/pp/.codex/worktrees/ce29/app-ui-opt/docs/optimizations/2026-10-07/ios-checkout-display-alipay-candidate.md)；同目录 `ios-checkout-display-alipay-evidence.json` 和 `ios-checkout-display-alipay-static-review.json`。

支付宝候选 `alipay-ios-internal-20261007-v1`，只限 staging / iOS / internal-release，SDK 15.8.30，`productionEligible=false`。截止为 UTC `2026-10-13T17:23:15Z`，即北京时间 **2026年10月14日 01:23:15**。接手时核对当前时间；不修改期限来绕过准入，不将本候选当正式生产批准。参考 [ADR 0006](C:/Users/pp/.codex/worktrees/ce29/app-ui-opt/docs/adr/ADR-0006-支付宝购买流程内部验收候选.md) 和 `apps/mobile/config/alipay-main-candidate.json`。

历史商户材料曾报告 `allowRefunds=false`；当前私有策略未经本轮核验。不能从通用 refundConfigured 或健康接口推断真实退款已允许。静态 IPA 检查已做，但 Windows 不能完成 Apple 全部签名及 iPhone 运行验收。build 18 保留作为历史回退材料；不得盲目让旧客户端配不兼容的新服务。

## 5 验证证据与工具问题

最新直接购买代码的验证结果：

| 检查 | 结果及适用范围 |
| --- | --- |
| 移动端交互与生命周期 | 8 个针对性文件，104 项通过 |
| 移动端合同 | 941 项通过 |
| 服务端单元与路由 | 42 项通过 |
| 隔离 PostgreSQL | 15 项通过，涵盖保留同款定制购物车、恢复、重复请求与并发库存 |
| TypeScript | mobile 与 server 正常配置通过 |
| Guardrails | `pnpm check:mobile-guardrails` 通过，既有职责阈值与 SDK 候选警告保留 |
| ESLint 与差异检查 | 改动文件 0 errors / 8 既有 warnings；提交前 diff check 通过 |
| 浏览器截图和真机 | 未完成，不算视觉验收通过 |

测试数是各套检查覆盖，不要相加声称已完成全部产品验收。详细边界见 [直接购买交付记录](C:/Users/pp/.codex/worktrees/ce29/app-ui-opt/docs/optimizations/2026-10-07/direct-buy-checkout.md)。

最近反复超时的是工具的自动权限审批服务，不能归因支付宝或线上服务器。可选预览用于检查 375/430 宽度与 200% 字体；初次临时 harness 入口相对路径多了一层，后续两次修正调用在执行前审批超时。因此既有 TSX/合同/数据库结果有效，截图仍缺。

临时预览位置为 `.tmp/direct-buy-20261007/preview/`；如需继续，`main.tsx` 到仓库 `apps` 应为 `../../../apps/`，不是 `../../../../apps/`。应先确认文件现状并修复临时入口，再运行合成预览。预览中的原生与网络替身必须保留明确边界，不连接真实付款。也可将纯预览输入放到有写权限的临时目录，或在获准的新包上做设备检查；不要以反复审批/重建安装包替代解决预览问题。

本次本地 PostgreSQL 容器 `codex-direct-buy-test-20261007-v1` 已校验身份后停止，使用 --rm 自动移除；预览进程已停止。无需再清理线上服务。根 `node_modules` 是指向 f53f 工作树的共享 Junction，**不删、不自动重装、不全局升级依赖**。仓库要求 Node 24 与 pnpm 11.9.0；此前默认工具版本或沙箱读不到共享依赖会产生环境错误，应先核实权限与路径，不把它误判成业务类型错误。

## 6 4.3 后续执行计划

| 顺序 | 目标和动作 | 完成标准及约束 |
| --- | --- | --- |
| P0 接手基线 | 读本文和实际 AGENTS，核对 ce29 分支、HEAD、未提交改动，查明手机实际版本与服务器当前部署来源 | 形成当前源码、服务、手机版本三者对应表；复用已有资料，不重跑旧安装流程 |
| P0 完成交付本次购买修复 | 补小屏、大字号视觉检查；准备 direct 合同的最小服务更新及兼容旧客户端方案 | 当前普通 SKU 直达结算；已有同款或其他购物车商品均不受影响；加购仍独立。具体部署前有可审阅范围、检查点及回退方案 |
| P0 一次统一新包 | 把已授权修改收敛，列清源码、服务版本、候选有效期和测试清单，取得该次构建明确批准后再上传 EAS | 仅创建获准的 job，记录源 SHA、包版本、摘要；不借旧许可重建，不为可选截图单独构建 |
| P0 真机支付宝 | 核对商户、签名策略和新候选有效性；指定受控订单与金额，先调起/取消/回读，再在明确授权后验证实际付款 | 服务器权威确认到账；取消不显示已支付；重复、延迟回调、冷启动和前后台恢复不多建单、不多扣库存 |
| P0 售后退款 | 复核消费者售后为何禁用、现有 typed 控制器和服务装配；提出需启用的具体 UI 范围 | 资格、申请、审核、渠道原路退款及订单/库存回读同单可追踪；当前退款权限获核实，不能只打开按钮 |
| P0 创作购买作品全链 | 用已授权样本串联创作、确认、同版本商品报价、私有保存、再次打开、展示及购买；按样本记录 | 不降低图像质量审核换成功；私有保存不自动公开；确认图、商品、规格和人物来源一致；长期保留/主动删除分别验收 |
| P1 公开发布与分享 | 先复核既有入口，明确私有源到公开草稿的映射、审核和撤回；系统分享、复制、海报单独接执行 | 不泄露私有签名 URL，不把分享面板打开当已分享；超出既有批准的 UI 先给具体方案 |
| P1 媒体和其他能力 | 依原计划推进照片、语音、视频、历史/消息/深链与账号生命周期 | 先核对实际接入和 native registry；不能因按钮存在或旧本地测试就标完成；新依赖按准入规则 |

原 4.2 总计划保留在 [full-app-optimization-plan.md](C:/Users/pp/.codex/worktrees/ce29/app-ui-opt/docs/optimizations/2026-10-04/full-app-optimization-plan.md)，全功能审查在同目录 `full-app-function-audit.md`。F01–F22、B01–B04 作为需求索引继续使用，不重新编号或把 71 批实施记录当作 71 个全部上线功能。

旧 [remaining-critical-flow-readiness.md](C:/Users/pp/.codex/worktrees/ce29/app-ui-opt/docs/optimizations/2026-10-04/remaining-critical-flow-readiness.md) 记录了公开桥、分享执行、语音、视频、照片 publishing/PUT 恢复等缺口，部分支付和服务结论早于最新恢复及 build 19。它用于定位待核查源码，**不能整篇当作当前现场状态**。先核对实际调用与后续提交，再选择一项能产出用户可见结果的工作。

每批汇报只需讲清：用户问题、根因、改动、实际验证层级、剩余事项及下一个业务结果。不要只报测试数量，也不要把大量维护工具开发替代业务完成。

## 7 历史服务器文件的处理规则

最后恢复证据见 [purchase-validation-continuation.md](C:/Users/pp/.codex/worktrees/ce29/app-ui-opt/docs/optimizations/2026-10-04/purchase-validation-continuation.md) 与同目录 `purchase-validation-server-observation.json`。用户截图中一次性校验任务正常退出，业务恢复日志 `stage=complete`、`purchase-service-live`、健康和结构通过；仍有 `paymentTested=false`、`businessFlowsTested=false`、`releaseReady=false`。不要把一次性任务 inactive/dead 当业务主服务失败。

| 历史文件 | 当前处理 |
| --- | --- |
| purchase-next.py.gz、purchase-retry.py.gz | 保留历史/依赖，不重跑旧安装恢复 |
| purchase-source-return.py.gz | 当时用于未提交迁移的旧服务恢复；当前不能照搬 |
| purchase-timing-image-inputs.tar.gz、purchase-timing-update.tar.gz | 镜像输入及已执行迁移的历史；保留 receipt、备份、记录，不重复迁移 |
| purchase-complete.py.gz、purchase-selected-resume.py.gz、purchase-edge-repair.py.gz | 保留旧源码、运行目录及启动/停止记录；失败历史不代表文件可再次适用 |
| purchase-live-validation.py.gz | 已报告成功执行；不再运行其一次性入口 |

旧包哈希完整不等于执行逻辑无缺陷；上传本身和执行产生的状态要区分。后续工具可能依赖原 completion run.py、445/447 控制器、镜像 receipt、runtime、购买日志和备份，因此不统一删除旧包/目录。要清理时先列实际引用并给可归档清单。详见 [purchase-ready-validation-incident.md](C:/Users/pp/.codex/worktrees/ce29/app-ui-opt/docs/optimizations/2026-10-04/purchase-ready-validation-incident.md)。

本次 direct 修改回退优先审阅后反向 revert 客户端提交及服务端提交；先确保已使用 direct 的客户端退出，再撤对应服务合同。不得声称 Git 回退能撤销已提交购买迁移或订单资金记录。

## 8 可复制到 4.3 的开场指令

> 你是 IDO｜UI&UX 真机优化 4.3，请接续 4.2。先完整阅读 `C:/Users/pp/Documents/Codex/2026-07-08/new-chat/work/app-ui-opt/deliverables/IDO-UIUX-4.3-handoff-20261007.md` 和实际工作树 AGENTS.md，再核对 `C:/Users/pp/.codex/worktrees/ce29/app-ui-opt` 的 `codex/mobile-ux-3-20260919` 分支、HEAD 和未提交修改。最新业务提交为 `7458593a3167775c52c73fe6748de4526ea399f4`；build 19 不含最新立即购买修复。先完成当前版本与缺口核对，然后按交付计划继续已授权的非可视和现有具体范围优化。未经我具体批准，不改其他 APP UI，不构建任何新安装包，不发起真实支付/退款，不重跑历史 purchase 包，不删除旧记录/备份。不要反复做已经完成的检查或要求重复上传；明确告诉我每一步解决什么问题、验证到了哪一层。交付文件本身不是新的部署、构建或交易许可。
