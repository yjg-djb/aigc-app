# B1 支付宝 Android 独立验证工程

状态：`spike-required`，`productionEligible=false`。这是首批 Android 自有 Expo Module，iOS 后续单独实现。主 App 的支付适配器继续禁用；本工程不作为真实付款、退款或 Release 真机验收证据。

## SDK 卡片（2026-09-09）

- 需求：已有实物订单在手机调起支付宝，返回后复用服务端查单；不处理 AI 数字权益。
- 维护方：支付宝官方 SDK；本仓库维护 Expo Module、CNG plugin 与 typed adapter，不依赖社区支付 wrapper。
- 官方 [下载页](https://opendocs.alipay.com/common/02km9l) 当前列出 15.8.42，页面更新时间 2026-05-20。页面建议的动态版本在本工程改为固定 Maven 坐标 `com.alipay.sdk:alipaysdk-android:15.8.42`。
- 已核对官方发布的 AAR 与 POM；AAR SHA-256：`a6c301708b59a3a7cda843cf02e7b3b0b44afd96819f0a18890322e9868abf28`。POM 指向上述官方页，许可证名称为 Alipay Sdk，不视为开源许可批准。
- 官方示例压缩包 `AlipaySDK-standard-15.8.42.1.zip` SHA-256：`92789f819b7e136a39755c5736c09c170fedd8e3626baa4b4e378e539ff21339`。只读核对 `PayTask.payV2` 调用，不复制示例中的客户端签名、密钥或旧构建配置。
- AAR 声明最低 Android 21；最终 App 沿用 Expo 57.0.10 / RN 0.86.2 的更高基线。AAR 没有 `jni/` 库。当前 RN New Architecture、Release/R8、目标 Android 及厂商设备兼容性仍待构建和真机验证。
- AAR 自带 INTERNET、ACCESS_NETWORK_STATE、ACCESS_WIFI_STATE、钱包包可见性与支付 Activity；保留官方 Manifest 合并，不手写生成工程、不增加读取电话/存储权限、不关闭 TLS。
- 依据官方 [隐私说明](https://opendocs.alipay.com/common/02kiq3) 完成逐字段披露与初始化前采集实测后才能准入。当前封装不在启动、查询可用性或隐私同意前创建 PayTask；隐私完整审查及抓包证据尚缺，不能据此声称 SDK 内部无采集。
- 构建隔离：只允许包含 `.spike.` 的 Android 包名，禁用 OTA、禁止 production profile。主 App 的依赖、配置与 registry 准入状态不改变。
- 回调：只输出有限状态码和返回观察；9000 不转成已付款；所有返回均交给原支付控制器读取服务端。JS 等待超时不会释放仍在运行的原生支付锁。杀进程后回到订单重新查单，不重放 SDK。
- 升级/替换：单独升级固定坐标与校验和，重跑契约、CNG、Development/Release、真实设备矩阵；失败回滚整个独立包和适配器，主 App 不受影响。

## 使用边界

`src/platform/payments/createAlipaySpikeAdapter.ts` 实现现有 `PhysicalPaymentAdapter`，仅由独立工程装配。生产文件不得导入本目录。调用方继续用现有 `createPaymentConfirmationController`，由原 action repository 从认证 API 读取并校验订单串。封装拒绝仅凭订单引用调起、过期数据、不同订单/账号及没有隐私同意的调用；不接收用户粘贴的支付串。

后续设备工程需要：专用包名和签名、已登记的独立 OIDC 回调、已授权测试商户公开 AppID/卖家 ID/通知 URL、配套支付候选 API，以及具体可履约订单和金额。商户私钥只进入服务端密钥环境。当前没有商户资料、设备构建及实际付款授权，不能自动提交真实资金动作。

## 验证与剩余工作

- 本地契约：`node --test apps/mobile/spikes/alipay-app-sdk/tests/adapter.test.mjs apps/mobile/spikes/alipay-app-sdk/tests/config.test.mjs apps/mobile/spikes/alipay-app-sdk/tests/cng.test.mjs`。共 26 项通过，其中 CNG 为已安装 Expo 编译器的只读 introspection，不代替 native build。
- 类型：`node node_modules/typescript/bin/tsc -p apps/mobile/spikes/alipay-app-sdk/tsconfig.json`。
- 原生模块位于 `modules/alipay`；CNG plugin 只在独立 app config 中注册。不得移动到主 App `modules/` 以绕过 registry。
- 本目录复用父工程已安装且锁定的 Expo 依赖做类型/CNG 验证，不新增 npm 包或独立的未锁定依赖集合。设备工程装配时需保留独立依赖锁、原生二进制和环境证据。
- 待验收：Android Development / Release 构建、R8 后安装、已安装/未安装钱包、取消/失败/成功、冷启动/杀进程、重复点击、弱网、超时、换号与后台恢复、无敏感日志、服务端到账/退款事实；然后补 iOS 同等证据并申请 SDK 准入。
