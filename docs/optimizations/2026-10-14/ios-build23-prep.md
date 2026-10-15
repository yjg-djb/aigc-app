# build 23（iOS 内部候选）准备记录

状态：**已作废（2026-10-15）**，被 [双平台构建记录](../2026-10-15/dual-mobile-build-v1-prep.md) 取代；该 launcher 现在直接拒绝执行。原记录保留如下，供追溯。

## 内容

- APP：订单详情“确认收货”（c930ab952，用户批准沿用现有 APP 组件样式）。
- 准入：ADR-0010 续期支付宝 alipay-ios-internal-20261014-v1 和视频 feed-video-internal-20261014-v1，窗口 2026-10-14T14:46:12Z 至 2026-10-21T14:46:12Z（be24c6bb3）。素材候选沿用 ADR-0009，至 2026-10-19T03:56:06Z。
- 服务端：确认收货接口已随 mainline v2 上线（切换时 mainline_route_health 已探测）。

## 封存输入

- 源码提交 2131ac5191e56e0bba492cb636fb33a7826bf6f2，827 个文件，13456506 字节。
- mobile-build-input 压缩包 sha256 d861b2255511d57233d9d995d564cbad7d72fd0240c0a7bca8680d85e0638bae，已按 Git blob 复核。
- 上传清单 ios-build23-upload-manifest.json，sha256 58b3daea999f3ead938381fa29b719a081951a26464deb7ebefc46c6a8172364；EAS CLI 21.5.0 NoVcs 副本与清单逐字节一致。
- 依赖：apps/mobile/node_modules 与 build 22 为同一依赖树；签名沿用现有 iOS 凭证（--freeze-credentials），单任务保护阻止重试和第二个任务。

## 已通过的检查（2026-10-14）

check-mobile-guardrails（仅警告）、staging build binding、build profiles（离线解析配置）、apps/mobile check-config、支付宝候选 4/4、视频准入 4/4、build input 14/14、支付/视频/确认收货测试 13/13、移动端 typecheck、launcher 回归 3/3、launcher --check，以及公开只读的 check-mobile-checkout-readiness（commerce-checkout-v2，passed）。

## 限制

- 必须在 2026-10-19T03:56:06Z（北京时间 10-19 11:56）之前启动；该时间后素材候选到期，launcher 拒绝执行。
- 已安装的 build 23 在 2026-10-21T14:46:12Z 后停止新的支付宝唤起。
- 构建成功不代表真机验收；真实付款、退款和自动确认收货仍需真机和真实数据验证。

## 获批后执行（仅一次）

在干净环境中运行（launcher 拒绝 NODE_/EXPO_/EAS_ 等覆盖变量，包括本机的 NODE_USE_SYSTEM_CA）：

    env -i SystemRoot="$SYSTEMROOT" WINDIR="$WINDIR" PATH="$PATH" USERPROFILE="$USERPROFILE" APPDATA="$APPDATA" LOCALAPPDATA="$LOCALAPPDATA" HOME="$HOME" TEMP="$TEMP" TMP="$TMP" C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe scripts/eas-ios-build23-20261014.cjs --execute

回执写入 .tmp/ios-build23-20261014/ios-receipt.json；失败不自动重试。
