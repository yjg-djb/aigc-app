# 登录保持与创作展示修复 iPhone 体验包

用户明确要求“现在构建一次苹果安装包给我”，授权本次一份 iOS internal/ad-hoc 包及必要源码上传；不含 Android、额外重试任务或商店提交。当前状态：**0.1.0 (14) 已完成构建、下载及静态核验，等待原登记 iPhone 真机验收。**

## 固定来源

- 分支 `codex/mobile-ux-3-20260919`，起始工作区干净，源码 `12c8bb59b0058a1bb9e0b5821c86dcaefadbcaea`。
- 标签 `checkpoint/ios-device-build-v3-before-20260923-12c8bb59b`。
- 隔离目录 `.tmp/ios-device-build-20260923-v3`；`source.zip` 9,910,848 字节，SHA256 `e94e7f1ecffea200a9dc3790c7a56be5746e3c446227353697d5b510c0b3e334`。
- 720 文件，12,117,394 源码字节，已逐 Git blob 验证并对照 EAS 实际复制目录。
- 清单 `ios-device-build-v3-upload-manifest.json`，SHA256 `bd520dc76b2014a62585f4dc26b8524d3a19806a895d6a775b27d684171863f7`。
- 固定启动器 `scripts/eas-ios-device-build-20260923-v3.cjs`，仅创建一次 iOS 任务，沿用项目 `ido_pp/ai-personalization-mobile`（`e7b675bc-a14b-4ff1-9f91-4cfaf08562d3`）及已登记 iPhone 签名，不新增设备或更换凭据。
- 上传范围只有移动端源码、资源及所需共享客户端；不包含后端、环境文件、凭据、私钥或独立 Spike。

## 本次内容与检查

包含 `ios13-creation-display-feedback.md` 的发送收键盘、对话等待提示、确认保存停留、非服装本人作品展示加载及收藏实心状态修复；包含 `consumer-login-persistence.md` 的访问令牌提前续期与回前台恢复。服务端 30 天闲置 / 90 天最长策略已独立上线并回读通过。

本轮 TypeScript、移动端守卫、staging binding、Expo 原生配置与 autolinking、固定启动器离线检查通过；iOS Metro/Hermes 导出成功（约 3.1 MB）。保留原有 OIDC adapter 行数审查提醒，不增加豁免。相关业务回归此前通过且源码未再变更，未无理由重复；本次未新增依赖或改动原生配置。

当前构建仍为内部体验包，静态检查及构建成功不能替代真机运行。验收重点：重新登录后放置再打开、前后台和断网恢复，创作发送收键盘、保存停留、作品展示缩略图和选中、收藏实心切换。真实 AI 生成质量和支付全链路不因本次构建自动判定通过。

保留 build 13 及此前全部归档。源码回退采用审阅后的 revert；重新构建回退包需要该次明确许可。Git 不回退已上线数据库会话策略。

## 唯一云任务

- 固定启动器执行一次，ID `d7d98312-7e19-4391-b901-5873b571e0f0`，创建 `2026-09-23T12:30:16.532Z`。
- 版本 `0.1.0 (14)`，`IOS` / `INTERNAL` / `internal-release`；权威首次查询 `IN_PROGRESS`。
- 原 AD_HOC 签名元数据核验匹配，仍只覆盖此前登记的 1 台 iPhone；未登录 Apple 门户或替换签名。
- 源码上传及建单成功。可选 fingerprint 附件被现有类型守卫拒绝，未放宽守卫、未重试建单；不等同编译失败。
- attempt/receipt 已保存至本目录。[构建与安装页](https://expo.dev/accounts/ido_pp/projects/ai-personalization-mobile/builds/d7d98312-7e19-4391-b901-5873b571e0f0)。

## 完成交付

- 同一任务最终 `FINISHED`，完成时间 `2026-09-23T12:34:13.746Z`，没有创建第二个任务或重试。
- [安装页](https://expo.dev/accounts/ido_pp/projects/ai-personalization-mobile/builds/d7d98312-7e19-4391-b901-5873b571e0f0)，原登记 iPhone 用 Safari 打开；[IPA 文件](https://expo.dev/artifacts/eas/HDfuZzuk5FKujfDZ09X23x8iJJ0E2izVq_G-dfBkc_E.ipa)。
- IPA 16,759,224 字节，SHA256 `adea63ea73d58dec976ceea241bc31f3825d9797c6732ee37e199d99e98f7fc2`；本地 `.tmp/ios-device-build-20260923-v3/ido-0.1.0-14.ipa`。
- 源码仍固定为 `12c8bb59b0058a1bb9e0b5821c86dcaefadbcaea`，后续构建准备及记录提交未混入上传源码。
- 静态核验通过版本、包标识、单设备 AD_HOC 描述文件、Hermes、API/OIDC 地址、回调 scheme 和图标；描述文件与上一包字节一致，CMS 数学签名通过。
- 本目录 `ios-device-build-v3-result.json`、`ios-device-build-v3-download.json`、`ios-device-build-v3-static-review.json` 留存依据。静态核验回执 SHA256 `5d64cb591cec9dbf706b9d4d3f525e24d55eb67d3d2b4cdba9d3bb1185ad5fd5`。
- Windows 检查不等于完整 macOS 代码签名/Apple 信任链验证或真实设备安装运行；用户手机上的长时间会话保持、键盘行为及真实展示仍待体验反馈。旧服务端会话若已过期需登录一次，不代表新 30/90 天策略失效。
