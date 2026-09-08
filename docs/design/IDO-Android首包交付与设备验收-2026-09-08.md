# IDO Android 首包交付与设备验收

**17:40 用户设备反馈后的状态更正：当前包存在 UI 偏差，首页/市场不可读，候选登录服务 404，产品体验验收未通过。** 以下构建与验签事实仍有效，但不再将其推荐为可正常使用的内测产品。用户已回传进入五个页面的截图，完整安装/登录用例尚未通过；详见 [问题核对与界面恢复](./IDO首包问题核对与界面恢复-2026-09-08.md)。

2026-09-08，北京时间。用户已明确授权“启动开发包和内测 APK”。两个真实云构建均已完成，实际 APK 已下载，包名、版本号及既有签名证书核验通过。构建完成时进入安装包交付准备；实机反馈后的当前阶段为 **首包体验缺陷修复**。

## 安装包交付

| 安装包 | 实际版本 | 大小 | 构建完成时间 | 获取入口 |
| --- | --- | --- | --- | --- |
| 开发包 development | 0.1.0 / versionCode 2 | 167,559,605 字节，约 160 MiB | 17:12:32 | [EAS 开发包](https://expo.dev/accounts/ido_pp/projects/ai-personalization-mobile/builds/5dd3df4c-b722-47d0-82a3-79d449990202) |
| 内测包 internal-release | 0.1.0 / versionCode 3 | 75,099,298 字节，约 72 MiB | 17:14:28 | [EAS 内测 APK](https://expo.dev/accounts/ido_pp/projects/ai-personalization-mobile/builds/2d0f5345-be7a-40fc-98f8-8178617f109d) |

以上两包目前保留为工程验包和问题复现制品，等待 UI 与环境修正后重新交付。两者包名均为 `com.fcztcx.mobile`，使用同一签名证书，不能作为两个独立 App 并排安装。用户已回传进入五个页面的截图；覆盖升级、回退、完整安装与业务验收未完成。

本地副本位于仓库 `.tmp/android-artifacts-20260908/`，分别为 `ido-development-0.1.0-2.apk` 和 `ido-internal-release-0.1.0-3.apk`。APK 不加入 Git；公开证据、精确 build ID、下载与验签回执摘要见 [B7 制品回执](../parallel/2026-09-08/B7-android-artifacts.json)。

| 制品 | SHA-256 |
| --- | --- |
| 开发 APK | `4d784158bf73538952eacf6d7f72f7fdc822b2af68fc1da01825a0d3241dff1d` |
| 内测 APK | `8f20a64ed0b71f5a7c6b7525767536fdcbfa073113bef08924fc05e98f541758` |

## 已完成的本批小阶段

| 小阶段 | 状态与证据 |
| --- | --- |
| 候选地址和源码固定 | 308 文件，来源 `c001db231d7b2406f6b9094ccf3b7a34a1df2fa0`；清单、ZIP、实际上传链核对通过 |
| 既有签名与构建入口 | 用户授权后使用原 EAS 项目与既有凭据；精确兼容修复 `ab3325f80bad7706d30881e2ff329fde72e0af4a`，15 项入口检查通过 |
| 真实 Android 云构建 | 2/2 FINISHED，原始源码上传成功；远端版本号分别增加至 2 和 3 |
| 真实制品下载与验签 | 2/2 通过；AAPT2 核对包名/版本；官方 apksigner 完整验签，唯一签名证书符合预期 |
| 安装包静态配置 | 两包实际 Manifest 与内测包 Hermes 代码检查完成，候选地址完整字节匹配；不代替实际安装或联网验收 |
| 本人设备安装与登录 | 尚未执行；候选服务器仍未部署 |

公开证书 SHA-256：`53d355c6a907865fd6bffec1a8ac18d8c192f1cd90329a1e09cb4fc0bc9d42ba`。两包实际 APK Signature Scheme v2 均有效；本次工具对 v1/v3/v3.1/v4/SourceStamp 未给出验证通过结果，不将其记为通过，也不据此统一断言未启用。验签工具来自已校验官方 Android Build Tools 36.0.0；Java 在无网络、只读挂载的临时容器中执行，所属容器均确认清理，未安装 App 或访问私钥。

首次本地调用遇到 EAS `@expo/steps` 对 `fast-glob` 的未声明引用，在源码上传和云构建前停止。随后以精确 caller/版本/摘要限定的进程内解析修复完成命令加载，没有改动全局依赖或冻结 App 输入。两个后续实际提交均成功。源码之外的可选 fingerprint 附件被预期阻断，原 CLI 警告后继续，未影响两项 FINISHED 结果。

## 实际安装包静态检查

| 项目 | 开发包 | 内测 APK |
| --- | --- | --- |
| Android debuggable | 显式 true | 未声明，Manifest 默认 false |
| DevLauncher / DevSettings activity | 存在开发入口 | 未发现这些开发 activity |
| 内嵌业务代码 | 无 `assets/index.android.bundle` | Hermes v98，2,316,164 字节 |
| 主 activity 回调 scheme | 包含 `fcztcx` | 包含 `fcztcx` |
| Expo Updates | ENABLED=false | ENABLED=false |
| 候选地址 | 实际 Metro 代码加载后另验 | API、issuer、client ID、回调完整 UTF-8 字节各匹配 1 次；旧 API/issuer 完整字串均未匹配 |

内测业务 bundle SHA-256 为 `8ceb4b17804d61236fd27eba3871756b4b34e0978d3c56aa459dac6a80ed95ee`。上述地址证据来自 APK 内 Hermes 文件的精确字节检查，未反汇编控制流或运行应用，不能表述为已完成真实联网、深链投递或登录。内测 Manifest 仍保留 `exp+ai-personalization-mobile` scheme 和 `SYSTEM_ALERT_WINDOW` 权限；此次只确认没有上述开发 activity，不能称所有开发相关原生配置均已移除。权限及 scheme 的发布前复审保留为后续项。

独立静态回执为 `.tmp/android-artifacts-20260908/static-review-b/receipt.json`，SHA-256 `6f5d19b6e4ad82813c1439c328957d10be9d7ac8df8898f928c2eda2bb033637`；公开汇总已写入 B7。两包内 Expo app config 的 Android versionCode 仍为源码静态值 1，实际原生 Manifest 分别为 2 和 3，设备验收应记录原生版本。

## 设备验收顺序

1. **先检查安装与启动。** 使用内测 APK，记录机型、Android 版本、包版本、安装结果、冷启动和页面表现。当前尚无真实设备结果；已有草稿或旧包数据时先保留，不自动卸载或清除。
2. **候选服务器可用后检查业务。** 确认候选 health/readiness、HTTPS 和独立 realm，再按既有记录表验证系统浏览器登录、`fcztcx://oauth/callback` 回调、安全存储、重启恢复、退出/换号隔离、购物与订单权威状态。
3. **能力接通后检查 AI 和交易。** 私有存储语义、真实 AI 来源及支付商户/原生 SDK 准入分别验收后，才执行真实输出、收款和退款用例。

需要在同一设备验两个 profile 时，按开发包 2 → 内测包 3 留证；开发包必须加载审定的 Metro 源码才能验主 App，单独出现开发启动器不算业务启动通过。内测包再独立验证无 Metro 启动及相应用例，不复制开发包结果。3 → 2 不按正常覆盖升级安排，也不自动卸载或清除本地数据；覆盖升级与清洁安装应分别记录。本人先查看内测包的离线启动与界面，不等于已经完成上述双 profile 正式验收。

当前 APK 指向 `https://staging.fcztcx.com/mobile-candidate/app-api` 和独立候选 realm `ido-candidate-34bcd68236c945dcaa6c181b1d505867`。仓库绑定仍为 `prepared-not-deployed` / `remoteVerified=false`。远端未部署时不把登录失败当作已确认的客户端缺陷，也不改回旧环境来制造验收通过。

## 大规划与后续分工

| 大阶段 | 当前状态 | 下一项实际成果 |
| --- | --- | --- |
| 主 App 工程候选 | 当前 Android 输入已构建并产出真实 APK | 后续变更继续关联精确源码与制品 |
| Android / iOS 设备验收 | Android 两包可交付；设备未验，iOS 本版本尚无 IPA | 候选 ECS 部署与本人 Android 安装、登录记录；随后 iOS 构建条件 |
| AI 与实物交易 | 本地模块已有；实际存储不兼容，真实 AI/商户与原生准入未闭环 | 兼容私有存储与真实来源、商户/SDK 联调 |
| 商店候选和有限公开 | 尚未进入 | 前述设备与真实业务验收通过后推进 |

四条线继续按 **A 候选服务器交付、B 当前包设备验收、C 私有存储与真实 AI、D 商户及支付原生接入** 分工。设备操作、外部服务材料和服务器实际部署分别保留真实缺项；不再用工程批次数或测试数替代整体产品进度。

[构建执行单](./IDO-Android首包构建执行单-2026-09-08.md) · [原设备验收用例与记录表](./IDO消费者移动端-CY设备验收用例与记录表-2026-09-07.md) · [总进度看板](./IDO项目总进度看板-2026-09-06.md)
