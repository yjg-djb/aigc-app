# ADR-0003：React Native + Expo Development Build 移动端架构与原生 SDK 治理

- 状态：Accepted
- 日期：2026-08-03
- 决策者：产品负责人、系统架构审查
- 适用范围：面向中国大陆 ToC 市场的 iOS/Android 消费者客户端
- 关联决策：`ADR-0001-生产化分层与渐进式模块化.md`、`ADR-0002-TypeScript与PostgreSQL全功能同步.md`

## 背景

平台首版包含沉浸式图片/短视频内容流、AI 定制、参考图上传、商品市场、购物车、支付、订单、收藏、关注、消息与内容审核；后续包含语音输入、真实场景上传、AI 场景生成、物流通知、3D 预览和创作者生态。

产品需要同时覆盖中国大陆 iOS 与 Android，且由单人主要借助 AI 开发。关键风险不是普通页面能否跨端，而是：

- 微信、支付宝、StoreKit、国内推送等原生 SDK 的版本和配置兼容。
- Android 包名/签名、iOS Bundle ID/Universal Links、回调和证书的环境一致性。
- 社区插件停更、只支持旧 React Native 架构或没有 Expo config plugin。
- 视频流、相机/相册、后台任务和深链在真机与 Release 构建中的差异。
- 组件树过深或文件过大，使 AI 无法稳定定位状态和事件所有者。
- 多套全局状态、页面本地副本和分散网络请求导致购物车、登录和订单数据不同步。
- 设计 Token、屏幕适配、多语言和安全凭证没有单一来源。
- AI 生成、支付、订单、库存和通知被客户端错误地当作业务事实源。
- AI 自动引入依赖、修改生成的原生工程或用模拟成功掩盖未接通能力。

## 决策

消费者移动端采用：

- React Native + TypeScript。
- React Native New Architecture。
- Expo Development Build、Expo Prebuild/CNG 和 Expo Modules API。
- 关键中国 SDK 使用仓库自有的本地 Expo Module/typed adapter；第三方 wrapper 仅在通过准入审查后使用。
- 商家后台和平台后台继续使用 React Web；API、Worker 和共享契约继续使用 TypeScript。

明确不采用：

- Expo Go 作为生产或原生 SDK 验收环境。
- Capacitor、Cordova、整站 WebView 作为消费者主客户端。
- 在 P0 阶段同时维护 iOS/Android 双原生业务页面。
- 因单个插件缺失而整体切换 Flutter。
- 由移动端裁决支付、订单、库存、退款或 AI 任务成功。

## 原生能力边界

目标结构：

```text
apps/mobile/
  app/                         路由与页面装配
  src/features/                业务功能
  src/platform/                业务可依赖的 typed adapter
    auth/
    payments/
    push/
    media/
    sharing/
    storekit/
  modules/                     仓库自有 Expo Native Modules
    wechat/
    alipay/
    china-push/
  plugins/                     Expo config plugins
  spikes/                      不进入生产包的 SDK 验证工程/证据
```

依赖方向：

```text
feature UI/hooks
      ↓
platform typed adapter
      ↓
owned Expo Module or approved package
      ↓
official iOS/Android SDK
```

业务 Feature 不得直接导入原生 SDK、社区 wrapper 或原生模块实例。

## CNG 与原生工程所有权

默认使用 CNG：原生配置必须通过 app config、config plugin、Expo Modules lifecycle API 表达。直接修改生成的 `android/`、`ios/` 文件会在 prebuild 时丢失，因此禁止作为常规实现方式。

若某项 SDK 无法通过上述方式可靠集成，必须先建立新 ADR，明确：

1. 为什么必须接管原生工程。
2. 哪些文件成为长期维护资产。
3. Expo/RN 升级和重新生成时如何合并。
4. Android、iOS 构建与回归门禁。
5. 失败时如何回滚。

批准后才允许提交并长期维护原生工程目录。

## SDK 准入状态

每项原生能力和每个原生依赖必须登记在 `config/mobile-sdk-registry.json`，状态只能按以下顺序变化：

```text
proposed → spike-required → approved → deprecated/rejected
```

`approved` 前必须完成：

- 官方文档、许可证、隐私和数据采集审查。
- 支持的 iOS/Android、CPU 架构、React Native New Architecture 与 Expo SDK 范围确认。
- 开发、预发布、生产三环境参数确认。
- Android/iOS Release 真机最小 Demo。
- 冷启动、进程被杀、弱网、取消、失败、重试和回跳测试。
- 升级、替换、回滚与无人维护时的自有封装方案。

“npm/pub 上能搜到名字”“README 有截图”“Debug 模式能编译”均不构成批准证据。

## 支付决策

- App 只负责请求支付会话、调起 SDK、接收用户返回和展示确认中状态。
- 服务端通过签名回调和主动查单确认支付，以幂等键更新唯一订单。
- 客户端回调、URL scheme、推送或本地缓存不得直接把订单改为已支付。
- 实物商品走微信/支付宝等实物交易通道；iOS 内消费的 AI 次数、数字模板和会员权益走 StoreKit 策略。
- 商户私钥、API v3 key、App Secret、StoreKit 服务端签名材料只存在服务端密钥系统。

## 结果

正向影响：

- 保留 TypeScript 全栈和单人 AI 开发效率。
- 原生 SDK 被隔离在可替换边界，插件停更不会污染所有业务 Feature。
- Expo 工具链可用，但不受 Expo Go 和纯托管能力限制。
- 关键业务状态仍由 TypeScript API、PostgreSQL 事务和 Worker 裁决。
- 每次依赖或框架升级都有可复现的真实设备验证基线。

代价：

- 仍需具备少量 Kotlin/Swift 和 Xcode/Android Studio 排错能力。
- 原生 SDK 增加或升级不能仅靠安装包，必须经过登记、Spike 和 Release 真机验证。
- iOS Release 构建仍需要 macOS/Xcode 或受控的 macOS CI。
- CNG/config plugin 需要持续测试，不能假设 prebuild 永远无冲突。

## 验收条件

- 移动端目录建立后通过 `pnpm check:mobile-guardrails`。
- 所有 native-like 依赖均在 SDK registry 中且状态为 `approved`。
- 关键 SDK 仅通过 `src/platform` 暴露给业务层。
- 微信/支付宝、APNs/国内厂商推送、相机上传、视频流和 AI 任务恢复均有 Release 真机证据。
- 原生依赖或配置变化只通过新二进制发布，不通过 JS-only OTA 发布。
- 支付、订单、库存、退款和 AI 任务不存在客户端本地成功裁决。
