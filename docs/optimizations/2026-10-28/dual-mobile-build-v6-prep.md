# iOS build 26 / 安卓 versionCode 18（v6）：两轮审查 + 剩余页面审查

状态：源码已封存、离线检查通过。2026-10-28 用户在对话中要求“把安装包也构建给我”，即批准本次构建，iOS 和安卓各一次。每个平台只建一个云任务，失败不自动重试。本次取代 v5（44e248fbf，未构建）。候选沿用 ADR-0012（截止 2026-11-02T11:00:00Z）。

## 封存输入
- 源码提交 988a6de9c7580092566fa731d737f6ab804612bd：869 个文件，13592438 字节。
- input.zip 的 sha256 为 a6eb70211174243bcf16adddff459e8858b235890751904fbc71972ff75f745a，Git blob 已逐个复核。
- 上传清单 dual-mobile-build-v6-upload-manifest.json，sha256 7bf2b8464e47fbeac1ba77878d841d5d83ee8f5cd235cf9ce1ea0c626a1719d2。EAS NoVcs 副本与封存输入逐字节一致。
- 启动器 scripts/eas-dual-mobile-build-20261028-v1.cjs：回归测试 5/5；两端 --check 结果均为 offline-source-verified。
- 与 v5、build 25/17 相比没有原生依赖或配置变化：package.json、app.config、plugins、modules 都没改。只有 config/video-main-source-audit.json 里的 App.tsx 哈希按 ADR-0012 补充说明更新过（E6）。

## 本包内容（在 v5 基础上）
- v5 的全部内容：真机修复，以及主界面、子页面两轮审查。
- 剩余页面审查 G1–G9、E1–E5（10-27 批准）。
- 头像可从相册选择（S2）。
- 收货地址改为省 / 市 / 区三级选择（G6，用户选了方案 A）。
- 删除本地预览演示创作流程（E6，10-28 批准）。
- 依赖的服务端功能都已上线：规格名称、订单筛选和数量、相册头像在 review14 上线；店铺头像进店铺页在 review13 上线。

## 已通过的检查（2026-10-28）
- 构建前检查：verify-display-images 30/30；check-mobile-checkout-readiness 结果 passed（commerce-checkout-v2，只读，没有验证登录后的下单和支付）。
- 代码检查：check-mobile-guardrails、check-mobile-staging-build-binding、移动端 typecheck 都通过。
- 测试：APP 测试 1405/1405；APP 脚本测试（在提交树上运行）1838/1838；启动器回归 5/5；两端启动器 --check 都通过。
- 未在真机上验证。

## 执行（每个平台一次，使用含 node 目录的完整 PATH 和 HOME）
```
node scripts/eas-dual-mobile-build-20261028-v1.cjs --execute ios
node scripts/eas-dual-mobile-build-20261028-v1.cjs --execute android
```

## 构建结果（2026-10-28）
| 平台 | EAS 构建 ID | 版本 | 结果 | 产物 |
| --- | --- | --- | --- | --- |
| iOS | f10aa10b-4691-43b0-914f-c9d5fe9208ea | buildNumber 26 | FINISHED | https://expo.dev/artifacts/eas/2rkAQqOSabrW9RZ8m0KFsMHuOzcvJV7D_QeMDCyjkiY.ipa |
| 安卓 | 2074bc88-6159-4af8-a095-bb1849db3f3c | versionCode 18 | FINISHED | https://expo.dev/artifacts/eas/iplfyVdFh7953QIDIiF0wK9KBUAzzTODsU6VsxjDbF4.apk |

每个平台只建了一个云任务，没有重试。输出里的“Failed to upload fingerprint … EAS_CANDIDATE_UPLOAD_TYPE_DENIED”是上传保护按设计拒绝了可选的指纹附件，不影响构建。尚未真机验收，测试清单见 真机测试清单-iOS26-安卓18.md。
