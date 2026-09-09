# 安卓界面复核修复包 · B11

源码提交：`104748cdcc4039d4eb5ee5a74bcb765ccc1f8399`。

包含用户 5 张截图中的主页面修复，以及评论、分享、模板、属性、展示人物/照片/搭配、搜索筛选、售后、历史和设置等同类子页面问题。详见 [主页面修复](../../design/device-ui-2026-09-09/README.md) 与 [子页面修复](../../design/subpage-ui-2026-09-09/README.md)。

## 验证

- TypeScript、移动端架构门禁、staging 绑定检查通过。
- 101 项组件交互、892 项契约测试通过。
- 构建源码和现有签名守卫的 69 项测试通过；官方 aapt2、apksigner 文件摘要与本机 Java 核验镜像已核对。
- 本轮 54 组子页面布局检查通过，9 类子页面 × 375/390/430 宽度 × 普通/双倍字号；双倍字号同时使用短屏。
- 浏览器检查为实际 TSX 的 DOM 适配预览，不能代替原生真机验收。

## 固定构建输入

- EAS 项目 `ido_pp/ai-personalization-mobile`，项目 ID `e7b675bc-a14b-4ff1-9f91-4cfaf08562d3`。
- Android 应用 ID `com.fcztcx.mobile`；`internal-release` APK，沿用现有签名，远端版本递增。
- [上传清单](B11-mobile-upload-manifest.json)：495 文件、10,382,720 字节，清单 SHA256 `6174a0d59f1f3cd37990f9659ab7136e6a5de5c6afa6cd4c8b47e61a55301747`。
- 封装 ZIP：8,612,773 字节，SHA256 `d3070d353bb4e87d56c7d71a5eb34ca28087ad0f1cb30e4a60a7f2a2906567b0`。
- 原始 Git、提取目录和 EAS CLI 实际复制目录已逐文件一致核对；固定 CLI/源码/签名守卫离线检查通过。
- 封装输入不包含服务器源码、环境文件、凭据、私钥、签名文件或日志。

## 当前交付状态

用户随后明确回复“允许上传”。经正常审批，已成功上传固定输入并仅提交一次安卓构建：`669787e2-4ee7-41bf-a781-2528189f79b4`，远端版本已从 5 递增为 6，使用既有签名。构建开始于北京时间 2026-09-09 14:30，14:37 完成；APK 已下载并通过签名、版本和打包配置核验。前一次自动审批拒绝发生在命令启动前，没有上传或消耗构建额度。

构建守卫保留了对额外 fingerprint 上传的禁止；CLI 因此显示 fingerprint 上传警告，但固定源码包上传成功且云构建已启动。此警告不是 APK 构建失败，也没有因此重提任务。

[本轮构建页面](https://expo.dev/accounts/ido_pp/projects/ai-personalization-mobile/builds/669787e2-4ee7-41bf-a781-2528189f79b4)。

## 可安装 APK

- [下载 Android APK](https://expo.dev/artifacts/eas/MGWVG-fufstdaEUh7ywA5ZS4JdB6HpQF4FPtksiFSmA.apk)，版本 `0.1.0 (6)`，应用 ID `com.fcztcx.mobile`，76,222,585 字节。
- 本地：`.tmp/device-ui-build-104748c/android-artifacts/ido-ui-review-0.1.0-6.apk`。
- 文件 SHA256：`46b24a79601d04b26230198d24d21ed533647fe8257960395eb6610a78d74e14`。
- 签名证书 SHA256：`53d355c6a907865fd6bffec1a8ac18d8c192f1cd90329a1e09cb4fc0bc9d42ba`，与旧包一致；官方 apksigner 验证通过，可覆盖旧包。
- 非 debug、无 DevLauncher activities、OTA 关闭；打包的 API/issuer/client/callback 字节和 Android 回调 scheme 已核对。
- [核验摘要](B11-android-artifact-review.json)。只运行官方静态核验工具，没有安装/运行 APK，没有读取私钥。真机视觉、键盘、安全区、登录返回与业务交互仍需使用本轮版本复核。

## 已读取的账户构建额度

2026-09-09 通过固定 EAS CLI `account:usage ido_pp --json --non-interactive` 只读查询：

- 构建前：Starter，构建额度 45 美元，已用 12 美元，剩余 33 美元。
- 构建后：北京时间 14:39 再次读取，已用 13 美元，剩余 **32 美元**；本次实际消耗 1 美元，超额费用 0。详见 [额度摘要](B11-quota-after-build.json)。
- 账期截至 `2026-09-25T11:46:16Z`（北京时间 9 月 25 日 19:46）。
- 当前共用 1 个并发构建位；安卓中型构建记录计价为 1 美元/次，构建后约可再构建 32 次（不同机器、iOS、其他并行用量会改变余量）。
- 同一 APK 的反复下载安装和界面复核不触发新构建。生成新的二进制包会消耗构建额度。
- 官方说明：[套餐](https://expo.dev/pricing)、[按量计费](https://docs.expo.dev/billing/usage-based-pricing/)。超过套餐额度可能按量计费；本次不购买或升级套餐。
- App 内 AI 内容生成另有余额、每日次数与同时运行上限，由登录账号的服务端预算返回；未将构建余额当成 AI 生成余额，也没有触发 AI 生成。

## 真机复核重点

登录前先卸载名称带“Spike”的旧安全凭据测试应用，保留 `AI 个性化平台`（`com.fcztcx.mobile`）。旧 Spike 和主应用共用回调地址，会导致浏览器登录后进入 Spike、主应用仍未登录。卸载后从主应用重新发起登录，现有 `0.1.0 (6)` 不需要为此重新构建。诊断依据和验证范围见 [登录回调排查](B12-android-login-callback.md)。

1. 覆盖安装本轮 `0.1.0 (6)`，再检查原 5 张截图对应页面；旧包 `0.1.0 (5)` 不包含本轮修复。
2. 评论发送、分享、属性长标题、模板、人物选择、照片说明、商品小卡的关闭和返回。
3. 搜索/店铺/售后筛选的扁平外观与点击；历史大字体标题是否避开按钮。
4. 默认字号和大字号、键盘展开、系统返回、底部手势区与滚动内容。构建成功和静态签名通过均不等同于真机验收通过。
