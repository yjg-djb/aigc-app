# 下一个 iOS / 安卓安装包：真机测试包（已封存，待批准）

状态：用户 2026-10-26 批准两端各构建一次（“我批准本次 iOS 和 Android 两个平台的测试安装包构建…严格使用…8a902b31e”）；两端均已完成，见文末。每个平台需要用户单独批准；每个平台只允许一个云构建任务，失败不自动重试。版本号由 EAS 远端自增（预计 iOS build 25、安卓 versionCode 17）。

## 封存输入
- 源码提交 8a902b31edc4bd085aac62bdea29a1f51c3189a2，859 个文件，13527467 字节；input.zip sha256 5884ffb2d4111c6e4a702bc68766db43dec7eb910eb1c60e3d65c38c15298d43（Git blob 已复核）。
- 上传清单 dual-mobile-build-v3-upload-manifest.json，sha256 d5a5e5b267098623da371d75727290d586681fa6e49e46b719ec3e742bc5f796；EAS NoVcs 副本逐字节一致。
- 启动器 scripts/eas-dual-mobile-build-20261026-v1.cjs（由 10-18 启动器派生，只换候选 ID、清单和目录），回归 5/5。
- 与 build 24 / 16 源码（bbafb5f5）相比：package.json、app.config.mjs、plugins 字节一致，无新原生依赖；modules 只改候选 ID、截止时间和起始时刻（Swift、podspec、Kotlin），config 换成 ADR-0012 新候选。
- 候选：ADR-0012，alipay-ios-internal-20261026-v1、alipay-android-internal-20261026-v1、素材/视频 20261026-v1，窗口 2026-10-26T11:00:00Z 至 2026-11-02T11:00:00Z。**必须在截止前构建**，否则需要再次续期。

## 本包新增（自 build 24 / 16）
- 展示场景单行方形卡片；画布加载展示大图，状态行显示模型步骤与耗时；系统模型卡加载小图。
- 设计方向卡片：从设计师给出的方向中选一个（批准项 B，服务端 review-10 起已上线）。
- 店铺页改为商城双列网格并去掉重复店名；商品详情加独立店铺条“进店逛逛”（批准项 D）。
- 浏览记录接入真实账号记录，隐藏未看完/已看完与创作者标签（批准项 C，服务端已上线）。
- 支付宝入口：候选续期后恢复可唤起，但支付宝额度为 0，真实付款仍不可完成；微信支付不在本包。

## 已通过的检查（2026-10-26）
check-mobile-checkout-readiness（passed，commerce-checkout-v2，只读）、verify-display-images（display-images-ready 30/30）、check-mobile-guardrails（仅警告）、staging build binding、apps/mobile check-config、移动端 typecheck、APP 测试 1381/1381、APP 脚本测试（提交树）1836/1836、候选准入与门禁 54/54、build input 15/15、launcher 回归 5/5、两端 launcher --check（offline-source-verified）。

工作区中 Codex 未提交的微信支付服务端改动会让工作区内 3 个脚本测试文件失败；按提交树运行全部通过，构建只用封存的提交树。tests/unit/eas-android-candidate-build.test.ts 的 3 个失败来自旧 B8 夹具指向已删除的 Codex 目录，与本包无关。

## 批准后执行（每个平台一次）
```
node scripts/eas-dual-mobile-build-20261026-v1.cjs --execute ios
node scripts/eas-dual-mobile-build-20261026-v1.cjs --execute android
```
由 Claude 在获得对应平台的明确批准后执行；单次构建守卫拒绝同一平台的第二个任务或重试。

## 构建结果（2026-10-26）
| 平台 | EAS 构建 ID | 版本 | 结果 | 产物 |
| --- | --- | --- | --- | --- |
| iOS | baee2e72-b0ee-47ef-a822-3faa94163189 | buildNumber 25 | FINISHED | https://expo.dev/artifacts/eas/J0SKpw0nbgsMUiIzThJcRQLt-aX-LashlVnc6-rvJQ0.ipa |
| 安卓 | 21b0e17e-fc3a-40d9-b75d-311324c30ede | versionCode 17 | FINISHED | https://expo.dev/artifacts/eas/LAp0emb2FglUEJgpXVN-w1zgkCoJP0lbobg2PSkErmo.apk |

每个平台一个云任务。iOS 第一次本地启动因启动环境 PATH 只含系统目录（缺 node）在读取配置时失败，未到达云端请求、无尝试记录、未消耗额度；向用户报告并获批准后，以与 10-18 相同的环境启动一次成功。“Failed to upload fingerprint … EAS_CANDIDATE_UPLOAD_TYPE_DENIED”为上传保护按设计拒绝可选指纹附件。尚未真机验收；测试清单见 真机测试清单-iOS25-安卓17.md。
