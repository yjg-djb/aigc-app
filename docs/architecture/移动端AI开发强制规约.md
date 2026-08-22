# 移动端 AI 开发强制规约

本规约把跨平台开发视频中的风险检查方法落实到本平台。它既约束人，也约束 AI；带“必须/禁止”的条目属于发布门禁，不是建议。

## 0. 视频观点的采纳边界

视频只是风险输入，不能直接覆盖本平台决策。每条观点按以下结果处理：

| 视频观点 | 本平台判断 | 处理 |
|---|---|---|
| 锁定 Flutter/Dart 版本 | 风险成立，但技术对象不适用 | 改为锁定 Expo/RN 兼容基线和 lockfile；保留受控升级窗口，不永久冻结 |
| 组件拆分、防止嵌套过深 | 适用 | 按业务职责拆分；行数只触发审查，禁止为了行数制造无意义组件 |
| Riverpod 统一状态 | 原理适用，具体库不适用 | 保留单一数据源和状态所有权；不预先锁定 Zustand/Redux 等库 |
| 统一网络请求、凭证、错误 | 高度适用 | 设为 P0 强制边界，并与现有 TypeScript API/AppError 对齐 |
| Flutter ThemeData/ScreenUtil | 具体方案不适用 | 使用共享 design tokens、RN 约束布局和 Safe Area；明确拒绝全局等比缩放 |
| 从第一天完整多语言 | 当前中国大陆首发不需要 | P0 只要求简体中文和关键文案集中管理；国际化立项后再引入完整 i18n |
| Token 放系统安全存储、API key 不进客户端 | 高度适用 | 设为 P0；同时依赖服务端撤销、轮换和会话管理，不把安全寄托在本地插件 |
| Root/越狱和鸿蒙适配 | 不是当前核心范围 | Root/越狱仅作风险信号；HarmonyOS 需单独立项，不污染 iOS/Android 首版 |
| 给 AI 一份长期项目规则 | 高度适用 | 写入仓库 `AGENTS.md`、ADR、policy、registry 和 CI 门禁，不依赖聊天记忆 |

没有列入“高度适用”的视频方案，不得仅因视频推荐就引入项目。

## 1. 固定技术基线

1. 消费者客户端必须使用 React Native、TypeScript、New Architecture 和 Expo Development Build。
2. Expo Go 只允许做无原生依赖的临时 UI 浏览，禁止作为支付、登录、推送、相机、分享、深链和 Release 验收证据。
3. 禁止使用 Capacitor、Cordova 或全站 WebView 替代原生客户端。局部 WebView 必须说明页面范围、登录传递、退出、域名白名单和失败降级。
4. 商家/平台后台保持 React Web；共享 API 契约、领域类型和设计 Token，不强行共享 DOM/RN UI 组件。
5. 首版不因为 3D 远期需求提前引入 Unity。需要真实 3D/AR 时作为独立引擎模块重新评审。
6. 当前移动端只承诺 iOS 与 Android；HarmonyOS、桌面和 Flutter Web 不得顺手加入同一生产工程，新增平台必须单独做适配器、SDK 和发布评审。

## 2. AI 修改代码的红线

AI 禁止：

- 未登记就执行 `npm/pnpm install` 添加 native-like 依赖。
- 看到插件名称后直接宣布 SDK 可用。
- 为了编译通过关闭 New Architecture、类型检查、签名校验、SSL 校验或隐私门禁。
- 用 `any`、空 catch、固定成功响应、原图冒充 AI 结果或本地订单状态掩盖未接通能力。
- 在 JS/app config 中写入商户私钥、App Secret、推送 Secret、AI Provider Key 或签名证书。
- 直接编辑 CNG 生成的 AndroidManifest、Gradle、Podfile、Info.plist、AppDelegate 或 MainApplication，再把 prebuild 后能否保留交给运气。
- 一次同时升级 Expo SDK、React Native、多个原生 SDK 和构建工具。
- 未做真机 Release 验证就把任务标记完成。

AI 必须：

- 修改前读取 ADR、规约、policy 和 SDK registry。
- 对新增能力先写 SDK 卡片和验证计划，再写生产代码。
- 把官方文档、版本范围、权限、数据采集、回调和回滚方式记录在 registry/证据中。
- 只迁移一个原生边界，保持每次变更可构建、可测试、可回滚。
- 明确区分“代码已写”“Debug 可运行”“Release 真机通过”“生产账号验证通过”。

## 3. SDK 准入十二问

每个 SDK/插件在 `approved` 前必须回答：

1. 它解决的是 P0/P1/P2 哪个真实需求？不用它的降级是什么？
2. 官方原生 SDK、官方跨平台插件、社区插件各自是谁维护？
3. 最近维护、Issue 响应和安全公告如何？停止维护后由谁接管？
4. 支持哪些 iOS/Android 版本和 CPU 架构？
5. 支持当前 Expo SDK、React Native New Architecture、Gradle、Kotlin、Xcode 和 Swift 吗？
6. 是否提供 config plugin？若没有，能否用自有 config plugin 稳定表达？
7. 需要哪些权限、后台能力、URL scheme、Universal Links、App Links、包名、签名和证书？
8. SDK 初始化前是否会采集设备信息或联网？能否在用户同意隐私政策后再初始化？
9. Debug、Release、混淆、裁剪、32/64 位和真机是否都通过？
10. 冷启动、进程被杀、重复回调、取消、弱网、超时和重试行为是什么？
11. 服务端如何验签、查单、幂等和审计？客户端哪些回调不可信？
12. 升级和替换它时，业务 Feature 是否无需修改？

任一关键问题无答案，只能保留为 `spike-required`，不得进入生产路径。

## 4. 版本与依赖规则

1. `pnpm-lock.yaml` 必须提交；CI 使用冻结锁文件。
2. Expo 官方模块使用 `expo install` 选择与当前 Expo SDK 对齐的版本。
3. 第三方原生 wrapper 必须固定到经验证版本；禁止 `latest`、`*` 或无人审查的自动大版本升级。
4. 升级顺序固定为：构建工具 → Expo/RN 基线 → 单个原生 SDK → 业务层；每一步单独提交和验证。
5. Expo/RN 每次只跨一个受支持版本区间；禁止跨多个 SDK 版本大跳并同时改业务。
6. 依赖升级必须重新运行最危险五条链路，不能只看单元测试。
7. 若社区 wrapper 停更但官方 SDK 可用，优先迁入仓库自有 local Expo Module；不得长期停留在不可控 fork 且没有升级责任。
8. 版本锁定是为了可复现，不是永久停更；至少按季度审查安全、商店要求和受支持版本，升级仍按单变量方式执行。

## 5. 组件职责与代码定位规则

1. 页面按“路由壳 → 业务区块 → 可复用组件”拆分，每层必须有明确职责；禁止把整页所有按钮、请求、状态和弹窗塞进一个组件。
2. 也禁止为了拆分而拆分：只被一个父组件使用、没有独立状态/测试价值的三五行包装层不单独建文件。
3. 单个移动端源码文件达到 500 行时必须触发职责审查；只有超过硬上限且仍混合多个职责才阻断。禁止为了行数制造无意义组件，也禁止用压缩格式规避审查。
4. 业务逻辑放 hooks/controller/model，展示组件只接收明确 props；按钮点击后的业务处理不得深埋在多层 JSX 匿名函数中。
5. AI 修改前必须先定位状态所有者、事件所有者和数据来源；找不到时先补结构说明，不得在相邻页面复制一套新逻辑。
6. 每个页面显式覆盖 loading、content、empty、error、offline、permission-denied 等适用状态，不允许只写“出错了”。
7. 可复用组件要有稳定 API、可访问名称、触控尺寸和独立测试；页面私有实现不要过早抽成“万能组件”。

## 6. 状态所有权与单一数据源规则

状态只能按以下方式归属：

| 状态类型 | 唯一所有者 |
|---|---|
| 服务端商品、购物车、订单、作品、消息 | 经过批准的唯一 server-state/query cache + 服务端 API |
| 当前路由、筛选、可分享页面位置 | Router/URL 参数 |
| 输入框、弹窗、展开收起、当前播放项 | React 局部 state/controller |
| 少量真正跨 Feature 的临时客户端状态 | 经 ADR 批准后选择的一种 global store；未证明需要前不引入 |
| 离线草稿、待恢复上传和 AI job 引用 | SQLite/repository |
| Access/refresh token | Keychain/Keystore-backed secure storage |

强制规则：

1. 不预先指定 Redux、Zustand、MobX 等具体库；任何全局状态库必须先登记用途和所有权，批准后只能保留一种。
2. 购物车数量、登录用户、订单状态等不得在两个页面各保存一份可写副本；派生值从唯一事实源计算。
3. 乐观更新必须定义失败回滚和重新同步；不能只改本地数字。
4. Production 不得从 Demo store、AsyncStorage 或页面参数恢复交易事实。
5. 新增全局状态前必须说明为什么 URL、query cache、局部 state 和持久化 repository 都不能表达。

## 7. 统一网络入口规则

1. 所有 HTTP 请求只能通过 `src/shared/api` 或 `src/platform/network` 的统一 typed client；Feature 和页面禁止直接调用 `fetch`。
2. base URL、超时、请求头、设备/版本信息和环境切换集中配置，禁止页面硬编码地址。
3. Access token 由统一拦截层附加；refresh 必须 single-flight，避免多个 401 同时刷新和覆盖凭证。
4. 网络层统一处理超时、取消、离线、HTTP 状态和服务端 `AppError`，但页面负责呈现符合业务语境的操作。
5. 自动重试只允许用于明确幂等的读取或带幂等键的写入；支付、下单、退款不得因通用拦截器无条件重发。
6. 日志必须脱敏 Authorization、Cookie、手机号、地址、支付参数、签名 URL 和上传内容。
7. 移动端只调用本平台 API；AI、支付、审核、对象存储管理和推送服务的密钥调用必须经服务端代理。

## 8. 设计 Token、屏幕适配和文案规则

1. 颜色、字体、字号、间距、圆角、阴影、层级和动效时长只有一个 design-token 来源；Feature 禁止复制主题常量和随手写品牌色。
2. 首版只实现产品确认的主题；若以后增加深色/浅色或高对比度，必须从同一 Token/Theme 生成，不能每页自建主题。
3. 布局优先使用 Flexbox、约束、Safe Area、内容尺寸和明确断点；禁止把设计稿宽度按一个比例整体缩放到所有设备。
4. 必须验证 375–430 px 主流宽度、刘海/灵动岛、底部手势区、键盘、横竖屏策略和 Android 不同字体渲染。
5. P0 默认简体中文，不强制引入完整 i18n 框架；支付、订单、权限、错误、空状态和复用组件文案必须集中管理，普通页面文案也不得重复散落。
6. 至少用最长中文、200% 字体缩放及可能出现的英文 SDK/系统文本检查按钮、价格、标签、表单和错误提示，文本不得被静默截断。
7. 核心页面和高风险状态按可交互、加载、空、失败、离线、权限拒绝和超长文案做截图/视觉验收；低风险静态页面按抽样矩阵验收。

## 9. 原生适配层规则

1. Feature 只能依赖 `src/platform` 中的 TypeScript 接口。
2. 平台接口必须使用明确的输入、成功结果、错误码和取消结果，不返回原生 SDK 的任意对象。
3. 回调必须可处理重复、乱序、App 冷启动和进程恢复。
4. 原生异常必须转为统一错误模型，保留 provider code、traceId 和 retryable，不得吞掉。
5. 平台适配器必须可替换为测试实现，但 Production 构建禁止自动降级到 Demo 实现。
6. 支付、推送、登录等模块必须有契约测试，确保 Android/iOS 对外语义一致。

示例接口：

```ts
type NativeResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string; message: string; cancelled: boolean; retryable: boolean };

interface PaymentAdapter {
  open(session: PaymentSession): Promise<NativeResult<{ returnToken?: string }>>;
}
```

返回 `ok: true` 只代表 SDK 调起流程返回，不代表服务端订单已支付。

## 10. 环境、标识和回调规则

1. `development`、`staging`、`production` 使用独立 applicationId/Bundle ID、签名、Universal Links/App Links、推送应用和 OAuth 回调。
2. 包名、Bundle ID、微信开放平台 AppID 和支付商户绑定在首次正式申请前锁定；修改必须作为迁移项目处理。
3. 所有深链必须经过允许的 scheme/host/path 白名单和登录/权限校验，禁止把任意 URL 直接交给路由。
4. 登录使用系统浏览器/OAuth PKCE或批准的原生 SDK；Token 放系统安全存储，不放 AsyncStorage 普通明文。
5. 退出登录、账号切换和注销时必须解除推送设备绑定并清理用户级缓存/草稿命名空间。

## 11. 支付与交易规则

1. 客户端生成唯一 `idempotencyKey`，服务端创建支付会话。
2. APP SDK 返回后统一进入“支付结果确认中”，立即查服务端订单。
3. 只有服务端验签回调或主动查单能够推进订单状态。
4. 回调重复、延迟、先于客户端返回或客户端永不返回都必须正确。
5. 订单、库存、优惠、退款和结算在 PostgreSQL 事务内处理；Redis/本地缓存不作唯一事实源。
6. 实物订单和数字权益订单使用不同支付策略，不得通过 SKU 文案临时判断。
7. 支付按钮防重复只能改善体验，不能替代服务端幂等。

## 12. 推送、消息和深链规则

1. iOS 使用 APNs；中国大陆 Android 必须覆盖计划首发品牌的厂商通道，不能只验证自建长连接。
2. Device Token/Registration ID 必须绑定环境、设备、用户和版本，并处理刷新、失效、退出和换号。
3. 推送只负责提醒和导航；点击后必须按 ID 从服务端获取最新订单、AI 任务或消息状态。
4. 通知 payload 不携带隐私内容、完整订单对象或授权凭据。
5. 必须验证前台、后台、冷启动、进程被杀、通知权限拒绝和重复点击。

## 13. 视频与媒体规则

1. 视频流默认只保留当前、上一条、下一条播放器，其他项显示封面并释放解码资源。
2. 预加载下一条但限制并发、内存和蜂窝流量；弱网回退到封面和手动重试。
3. 视频离屏立即暂停；页面离开、锁屏、来电和前后台切换必须处理音频焦点。
4. JS 层禁止高频传输视频帧或大块二进制；使用原生播放器、文件 URI 和签名直传。
5. 图片/视频不得 Base64 放入 API JSON、AsyncStorage 或全局状态。
6. 上传使用服务端签名 URL、断点/重试策略和对象校验；最终素材状态由服务端确认。
7. 必须在中低端 Android 真机测首帧、连续滑动、内存、发热、切后台和长时间播放。

## 14. AI 任务与离线恢复规则

1. 客户端提交后保存 `jobId`、输入摘要、素材引用和草稿版本，不保存 Provider 密钥。
2. AI 任务由服务端 Worker 执行；客户端轮询采用退避，退后台后可停止活跃轮询。
3. 推送到达只触发重新查询，不直接把任务标记完成。
4. APP 被杀、升级、重新登录后可按账号恢复未完成任务和草稿。
5. 超时表示客户端停止等待，不表示服务端任务失败；状态机必须区分 queued/running/succeeded/failed/cancelled。
6. 生成结果必须保存模型版本、输入、时间、审核状态和显式/隐式 AI 标识证据。

## 15. 权限、隐私和 SDK 初始化规则

1. 相机、相册、麦克风、通知等权限在用户触发对应功能时申请，先解释用途，再显示系统弹窗。
2. 用户拒绝后提供可用降级和设置入口；禁止循环弹权限框。
3. 非必要第三方 SDK 在隐私同意前不得初始化、联网或读取设备标识。
4. 每个 SDK 登记采集字段、目的、接收方、触发时机、权限和隐私政策披露位置。
5. 删除账号后清理服务端账号数据、设备绑定、私有对象访问和本地安全存储。
6. Access token 使用短有效期，refresh token 采用服务端可撤销/轮换策略；两者只进入 Keychain/Keystore-backed secure storage，绝不进入 AsyncStorage、日志、截图或 crash breadcrumb。
7. 安全存储丢失或不可读时默认重新登录，不用弱加密、本地硬编码密钥或设备指纹“修复”凭证。
8. Root/越狱检测只能作为风险信号，不能替代服务端鉴权、Token 撤销、设备会话管理和敏感操作二次验证。
9. 任何能代表平台账户调用第三方服务的 API key 都不得交给客户端；所谓“公开 key”也必须先确认供应商明确允许且已限制域、包名、签名、额度和能力。

## 16. Expo OTA 更新规则

JS-only OTA 只允许在以下条件全部满足时发布：

- 不新增、删除或升级原生依赖。
- 不改变权限、Entitlement、Manifest、Info.plist、URL scheme、证书或 config plugin 输出。
- JS bundle 与目标二进制 runtimeVersion 明确兼容。
- 有回滚更新和启动失败恢复方案。

涉及任何原生变化时必须发布新的 iOS/Android 二进制。禁止用 OTA 规避应用商店审核或修补不兼容原生 SDK。

## 17. 最小真机矩阵

每次原生基线升级至少覆盖：

- iPhone：最低支持 iOS、一个当前主流版本、一个最新系统版本。
- Android：最低支持 Android 10、一个中端机、一个低内存机、一个最新系统版本。
- 中国厂商：华为/荣耀、小米、OPPO、vivo 中与首发用户匹配的真实设备；不能全部用模拟器替代。
- 构建类型：Debug Development Build、Staging Release、Production Release 候选包。

必须回归的最危险五条链路：

1. 微信登录/分享/支付回跳和服务端查单。
2. 支付宝调起、取消、成功、重复回调和订单幂等。
3. 30 条视频连续滑动、评论抽屉、前后台、弱网和内存。
4. 相机/相册上传、进程被杀、重启后恢复 AI 任务。
5. APNs及国内厂商推送从通知打开指定订单/任务并重新拉取状态。

## 18. 发布门禁

移动端发布候选必须满足：

- `pnpm check:mobile-guardrails` 通过。
- TypeScript strict、lint、单元和契约测试通过。
- `expo-doctor` 和依赖兼容检查通过。
- clean prebuild 可重复，config plugin 输出稳定。
- Android Release 构建、签名、混淆/裁剪和安装通过。
- iOS Archive、签名、Entitlement 和真机安装通过。
- SDK registry、隐私清单、权限说明和第三方信息共享清单同步更新。
- 五条危险链路有本次版本的证据，不沿用不兼容旧证据。
- 崩溃、支付失败、AI 失败、推送打开和视频首帧指标可观测。
- 除逐项功能验证外，至少完成一次“登录 → 浏览 → AI创作 → 加购 → 支付 → 订单 → 退出/重登恢复”的端到端全流程审计，防止局部都通过但组合状态失效。

## 19. 例外流程

任何违反本规约的实现都不能以“赶进度”“AI 建议”“插件文档如此”直接放行。必须新增 ADR，写明必要性、风险、影响范围、替代方案、回滚方式和到期复审时间。没有可回滚方案的例外不得批准。
