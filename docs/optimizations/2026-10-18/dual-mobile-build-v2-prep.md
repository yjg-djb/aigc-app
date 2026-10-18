# iOS build 24 + 安卓 versionCode 16：组合创作真机验收包

用户 2026-10-18 批准构建两端（"构建安装包给我，我去真机验证"；平台选择"iOS 和安卓都构建"）。每个平台只一个云构建任务，失败不自动重试。

## 封存输入
- 源码提交 bbafb5f571dc5b9d4df9cc07247473e66d246d9b，843 个文件，13490386 字节；input.zip sha256 6313d16649ba56f796dcbc69d8a5ac6840047cbe70b12ee4156f90a1acf7ac13（Git blob 已复核）。
- 上传清单 dual-mobile-build-v2-upload-manifest.json，sha256 75962e650bf39d2390a5e24a1a37f9e3aa272a278ada551137f2da006ba73adf；EAS NoVcs 副本逐字节一致。
- 与 build 23 源码相比只改 src 下 15 个文件（商品详情可选店铺定制项、设计会话属性解码修复、展示大图、创作进度 2 秒刷新）；package.json、app.config、plugins、modules、config 字节一致，无原生依赖或配置变化。微信支付 spike 在 spikes/ 下，不进入构建。
- 候选沿用 2026-10-15：alipay-ios-internal-20261014-v1（截止 2026-10-21T14:46:12Z）、alipay-android-internal-20261015-v1、素材/视频 20261015-v1（截止 2026-10-22T03:21:08Z）。

## 已通过的检查（2026-10-18）
check-mobile-checkout-readiness（passed，commerce-checkout-v2，只读）、verify-display-images（display-images-ready 30/30）、check-mobile-guardrails、staging build binding、apps/mobile check-config、移动端 typecheck、APP 测试 1360/1360、APP 脚本测试（提交树）941/941、launcher 回归 5/5、两端 launcher --check。

工作区中 Codex 未提交的微信支付服务端改动会让工作区内的一个脚本测试失败；按提交树运行全部通过，构建只用提交树。

## 构建结果（2026-10-18）
| 平台 | EAS 构建 ID | 版本 | 结果 | 产物 |
| --- | --- | --- | --- | --- |
| iOS | 35a8d8d2-ac96-4667-9269-bed45181c74b | buildNumber 24 | FINISHED | https://expo.dev/artifacts/eas/w9ZpxCXkTq4ZgwkLASriEyoGmcQrH-flkUb8oF_MONY.ipa |
| 安卓 | fae5a5ad-4e67-41d0-ac37-a6369df787d5 | versionCode 16 | FINISHED | https://expo.dev/artifacts/eas/aw_8hpJ315djt20LwsUzNolheWli4K4qTIZUSSWdX8A.apk |

每个平台一个任务，无重试。"Failed to upload fingerprint … EAS_CANDIDATE_UPLOAD_TYPE_DENIED"为上传保护按设计拒绝可选指纹附件，与 10-15 相同。尚未真机验收。
