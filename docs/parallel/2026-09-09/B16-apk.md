# Android 0.1.0 (8) · 已构建与静态核验

[下载 APK](https://expo.dev/artifacts/eas/jjaGvSX0ExvKrYcqdVAgo3ZOZEhxn9st9QHJyqSgYBE.apk) · [EAS 构建页面](https://expo.dev/accounts/ido_pp/projects/ai-personalization-mobile/builds/46b638d6-c004-4649-b849-08936f7341b6)

应用 ID：`com.fcztcx.mobile`。安装包 76,186,615 字节，版本 `0.1.0 (8)`；与之前安装包签名一致，支持覆盖安装。尚未在用户安卓手机上安装运行，真机复核待用户完成。

本包包含本轮清晰裸图标、无暗色遮罩的关联商品独立上滑面板、历史标题左对齐、搜索图形修正，以及创作/展示 Agent 页面和账号会话隔离修复。保留展示左下商品缩略图。详细范围及验证见 [B16 交付记录](B16-device-delivery.md)。

## 构建与核验

- 源码 `7fb4c9f5cca3a5d09e14080dcfec456d01689ce7`，固定上传 579 文件、10,517,465 字节，不含服务器源码、凭据、环境文件或签名私钥。
- 用户明确批准本次上传后，只提交一次构建，Android 版本从 7 递增为 8，使用原有签名。B14、B15 未上传。
- 云端构建创建于 `2026-09-09T12:21:13.648Z`，完成于 `2026-09-09T12:27:47.103Z`。
- 官方 aapt2 与 apksigner 核验通过：包名、版本、签名、非 debug、无 DevLauncher、OTA 关闭、Hermes 与 API/OIDC/callback 绑定正确。
- APK SHA-256：`d370efb719e2cea4a3a8dadb9eebcba3438cc8c1215e6b9ab47e4c6dde95e4bf`。
- 签名证书 SHA-256：`53d355c6a907865fd6bffec1a8ac18d8c192f1cd90329a1e09cb4fc0bc9d42ba`。
- 本地文件：`.tmp/device-ui-build-b16/android-artifacts/ido-ui-review-0.1.0-8.apk`。
- [静态核验摘要](B16-android-artifact-review.json)。未读取签名私钥、安装或运行 APK；静态检查不能代替登录、原生动画和真机功能验收。

## 本次复核顺序

1. 覆盖安装后检查“我的订单”的五个状态图标、观看历史标题/搜索/删除，以及首页搜索图形。
2. 打开、展开、收起关联商品，确认只有商品面板移动、背景无变暗，关闭与系统返回正常。
3. 检查创作四角、发送按钮和展示三个角落均无圆形包裹；展示左下商品缩略图保持原样。
4. 从创作发送或“草稿与任务”进入 AI 工作区；展示右下魔棒进入展示 Agent。检查标题安全区、键盘、返回与大字体。
5. 验证退出/重登与切换账号时不残留旧输入/任务。服务开通后再做真实生成、设计确认、独立展示与重启恢复；当前检查不是付费生图授权。

## 额度与服务限制

EAS 最新查询 `2026-09-09T12:28:58.315Z`：Starter 构建额度剩 **30 美元 / 45 美元**，已用 15 美元，超额费用 0 美元；并发 1。[额度记录](B16-quota-after-build.json)。重复安装已生成 APK 不重新消耗构建额度。

App 内 AI 积分独立于 EAS。交付前只读复核仍收到 `AI_REAL_USER_TRAFFIC_DISABLED`；普通健康检查正常，但真实 AI 流量未开放。新包不会绕过门禁或伪造生成结果；本次无真实 AI 生成、支付或后台部署。[检查记录](B16-service-readiness.json)。
