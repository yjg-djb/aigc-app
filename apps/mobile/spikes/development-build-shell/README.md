# Development Build Shell Spike

状态：**代码骨架已创建；依赖未安装；Debug/Release 真机未验证。**

这个目录只验证 `development-build-shell` capability 的第一个原生边界：`expo-dev-client`。它不是消费者 App，不包含业务 API、登录、媒体、支付、推送或生产数据。

## 当前阻塞

2026-08-07 复核时，官方当前 Expo/RN/Dev Client Patch 尚未全部满足仓库 `minimumReleaseAge: 10080` 的七天隔离期。因此：

- 不降低或排除七天隔离规则；
- 不执行 `pnpm install`；
- `package.json` 中版本只是当前官方兼容候选，安装前必须重新核对发布时间和 Expo 兼容矩阵；
- 首次真实安装后才生成并提交精确 `pnpm-lock.yaml`。

当前最晚满足隔离期的直接候选是 `expo@57.0.10`：发布时间为
`2026-08-04T07:40:42.922Z`，最早允许时间为
`2026-08-11T07:40:42.922Z`。可运行 `pnpm check:release-age` 重新查询 npm
官方注册表；该检查只审查直接候选，安装时仍必须由 pnpm 对完整传递依赖执行
`minimumReleaseAge` 门禁。

隔离标识已由用户确认并固定为：

```text
iOS Bundle ID: com.fcztcx.spike.devbuild
Android applicationId: com.fcztcx.spike.devbuild
```

该标识只用于 M1 Spike，不是生产 App 标识，不连接生产写接口，也不用于商店提交。

仍有外部阻塞：

- 公司控制的 Expo/EAS 账号状态尚未确认；
- Apple Developer 公司账号与 iOS 签名路径尚未确认；
- Android Spike keystore 尚未通过 EAS 生成；
- iPhone 和 Android 10+ 真机。

账号、签名和设备的准备顺序见
`docs/mobile/evidence/M1-development-build-shell/readiness-checklist.md`。当前工作站没有
EAS CLI、Android SDK/JDK/adb 或 iOS 构建环境，因此保持 EAS 云构建路径，不在依赖
隔离期内提前安装工具链。

## 标识规则

本地未提交的 `.env` 与 EAS Profile 已统一使用两个**仅用于 Spike** 的公开标识。它们基于用户控制的反向域名，并包含 `.spike.` 段：

```text
<用户控制的反向域名>.spike.<用途>
```

配置缺失、格式错误、没有 `.spike.` 或偏离已确认标识时，`app.config.mjs` 会显式失败。不得使用生产 Bundle ID/applicationId，也不得把证书、密码或密钥写进 `.env`。

## 默认构建路径

由于当前工作区是 Windows 且没有 Android JDK/SDK/adb，M1 初始默认使用 EAS 云构建：

- `development`：内部 Development Build；
- `release-evidence`：内部签名 Release 证据包；
- 没有 submit Profile，Spike 不允许提交商店；
- OTA 被禁用。

## 获准安装后的顺序

以下命令本轮均未执行：

```text
pnpm install
pnpm check:release-age
pnpm check:config
pnpm typecheck
pnpm exec expo-doctor
pnpm prebuild:clean
eas build --platform android --profile development
eas build --platform ios --profile development
eas build --platform android --profile release-evidence
eas build --platform ios --profile release-evidence
```

每一步的期望/实际结果、构建 ID、设备、签名形态和脱敏日志写入 `docs/mobile/evidence/M1-development-build-shell/report.md`。只有两个平台的签名 Release 真机证据完成，相关 package 才能申请 `approved`。

## 回滚

删除本目录及对应未完成证据报告即可回滚。生成的 `ios/`、`android/`、`.expo/` 和 `node_modules/` 不提交；不允许通过手改生成文件修复构建。
