# B38 iOS 统一审查与安装包交付

2026-09-16：本次唯一 EAS 任务 **FINISHED**，交付 **0.1.0（9）**，internal-release / INTERNAL / AD_HOC，已有 1 台登记 iPhone，最低 iOS 16.4。

- 安装页：https://expo.dev/accounts/ido_pp/projects/ai-personalization-mobile/builds/b11a29af-a8bb-4d48-8bb0-1ae337246b4b
- IPA：https://expo.dev/artifacts/eas/w1to7_siEcGNH6v_MxGcNFhITaNnWYfBX7v9qi1O9yk.ipa
- 本地：`.tmp/b38/ido-main-0.1.0-9.ipa`
- buildId：`b11a29af-a8bb-4d48-8bb0-1ae337246b4b`
- 固定手机源码：`a84e5ca0ada6bef73771961af0ad0494da7c9f45`
- 创建：2026-09-16 05:21:12 UTC；完成：05:25:07 UTC。原 buildNumber 8 自动递增到 9。
- 文件：16,942,113 字节；SHA-256：`ead40e7a615b55dcdf8fa113453b47320bef852f926e8b9e43c0143610a8137a`。

## 源码与授权

范围、暂缓功能和测试边界见 [统一审查](B38-consolidation-review.md)。已接收 cf6a 与 f45d 的冻结清单，保存于 `handoff/`；这些交接不代表其全部后端依赖已部署。

本次用户“先审查一遍，然后进行 APP 苹果安装包构建”授权已经使用。共创建 1 个云任务，没有重试/追加安装包。启动器 `scripts/eas-ios-main-candidate-b38.cjs` 绑定新清单，`.tmp/b38/build-attempt.json` 在远端创建前持久化；不可重跑旧 B36/B37 或本次启动器来另开任务。

上传 697 文件、11,947,220 源码字节；ZIP 9,854,923 字节，SHA-256 `802ac0c4ae085dd39852a9ffb1ecc7ec831234784d5137d7149ccd7b07f7b8c9`。EAS 上传清单 SHA-256 `1a5d46bb5b86c40a891900d37a79f0a84295521d6ce6ef7fc7fe48fee9319094`。仅允许同提交的 3 个手机号共享模块确定性重定位，详情见审查记录；无密钥、环境文件、服务端、商品素材目录或其它任务工作区进入上传。

EAS 的可选 fingerprint 附加上传被既有文件范围保护拒绝，源码归档/清单上传已成功，云端本次任务正常完成；没有放宽保护或再次上传源码。此为本地工具限制，不是自动审批拒绝。

## 验证结果

- 252 项移动组件、574 项移动单元、958 项 Node 合同、13 项 Python 封包测试通过；移动 TypeScript、架构约束和环境绑定通过。修改代码 lint 0 错误、7 个 Hooks 警告；未关闭规则。
- 封存源码 Expo iOS 配置解析、两次原生配置 introspection 一致、8 种错误配置拒绝检查通过。
- 同一上传源码本地 iOS Metro/Hermes export 成功。导出只新增 `.expo/dev/logs/export.log`，清除此生成缓存后重新逐文件核对，无源码漂移。
- 云端原生编译/签名成功，IPA 下载哈希固定。静态读取确认版本 9、bundle `com.fcztcx.mobile`、正确登录/支付回调、Hermes、支付宝本地模块、0123 兼容和手机号注册路径。
- 嵌入描述文件 CMS 数学签名通过；原团队、证书序列号和已登记设备集合一致且未过期。未调用 Apple 门户改证书，也未读取私钥。
- 静态检查不是 macOS 完整 codesign 验签或真机运行；未验证 Apple 信任链/吊销、安装/登录/支付/AI 成功。原支付宝 SDK 仍仅内部候选例外，未授予生产准入。

## 安装后体验

用原已登记 iPhone 打开安装页，安装本版。先走首页店铺分享 → 关联商品 → 市场商品详情 → 账号登录 → 购物车/订单。测试环境已有 3 家店铺、30 件商品和对应分享。短信服务仍未开通；云端草稿、新交易/作者作品等依赖未部署部分不在本包中，见审查表。后台账号体系仍独立，平台内部登录不开放注册。

证据：`B38-local-checks.json`、`B38-public-staging.json`、`B38-mobile-upload-manifest.json`、`B38-expo-introspection.json`、`B38-build-attempt.json`、`B38-build-receipt.json`、`B38-build-result.json`、`B38-download-receipt.json`、`B38-ipa-static-review.json`。
