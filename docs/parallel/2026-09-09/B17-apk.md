# Android 0.1.0 (9) · B17 已交付

[下载 APK](https://expo.dev/artifacts/eas/ijsvosJU_Sp8Ehw6XudAUf4lxOGjWkvxfU_AI78w7ZA.apk) · [EAS 构建详情](https://expo.dev/accounts/ido_pp/projects/ai-personalization-mobile/builds/2745db33-6938-4a89-8704-cd83ff4c9817)

包名 `com.fcztcx.mobile`，版本 `0.1.0 (9)`。安装包 76,193,663 字节，签名与 B16 一致，可覆盖安装。已通过官方工具静态核验，尚未安装到用户手机；真机复核待完成。

本包包含用户最后五张截图对应的修改：键盘出现时收起画布和底部导航，给输入区留出空间；视角选项缩小并从左侧出现；两处关闭按钮放大、对齐标题；展示页去掉冗余说明与图片品类标签，页签改为“我的作品／我的收藏”，多件商品以紧凑矩形行纵向显示；个人页头像区域调整、消息使用空心图标。完整范围和已有检查见 [B17 UI 记录](B17-ui-review.md)。

## 已有构建与查询恢复

- 仅交付已有构建 `2745db33-6938-4a89-8704-cd83ff4c9817`，项目 `ido_pp/ai-personalization-mobile`，`internal-release` / ANDROID / INTERNAL。
- 源提交 `53b7854ca66bbf6f7ffdf3837143eb4f2686b527`；清单为 588 文件、10,527,596 字节。[固定上传清单](B17-mobile-upload-manifest.json)。
- 清单 SHA-256：`0dbd5a6a893b4f14c8cdfb87cb2319e8cf68fa34efcb8ad10cbb15226a170ab0`。
- 云端创建 `2026-09-09T14:46:40.540Z`，成功完成 `2026-09-09T14:53:10.304Z`（北京时间 9 月 9 日 22:53）。
- 本次在 `2026-09-09T16:00:19.435Z`（北京时间 9 月 10 日 00:00）通过固定 buildId 的只读 GraphQL 查询确认 `FINISHED`。包名、版本、项目、分发方式和 profile 均匹配。
- 原 `read-build.cjs` 依赖的固定 EAS CLI 路径已消失，导致本地 `EAS_ANDROID_CREDENTIAL_SOURCE_MISMATCH`。这是本地查询工具失效，不是云端构建失败。恢复查询使用现有 Expo 会话，仅查询指定任务，没有打印或保存会话凭据。
- 保留全部构建与签名守护、固定清单和原脚本。恢复过程未重新上传、未提交第二次构建、未执行远端 mutation，未额外使用构建额度。原任务只提交一次，版本 8→9；参见 [提交回执](B17-submission-receipt.json)。
- 查询及下载恢复脚本的 SHA-256 记录于 [恢复核验记录](B17-recovery-record.json)。没有修改源码或重做 UI。

## APK 核验

- 官方 aapt2 和 apksigner：包名、版本、签名通过；非 debug、无 DevLauncher、OTA 关闭，Hermes 和既有 API/OIDC/callback 绑定符合候选配置。
- APK SHA-256：`e7997c90dee3a365f95ea77df2dd43c62a0c5ace73b17e379ad0c587e118e332`。
- 签名证书 SHA-256：`53d355c6a907865fd6bffec1a8ac18d8c192f1cd90329a1e09cb4fc0bc9d42ba`。
- 签名核验使用已有固定镜像，容器断网、文件只读，容器清理已验证；未读取签名私钥、安装或运行应用。
- [完整 APK 核验记录](B17-android-artifact-review.json) · [云端最终状态](B17-cloud-build.json)。

## 真机复核

1. 覆盖安装后，创作页点输入框：输入区应完整露在键盘上方，首页等五个导航入口隐藏；关闭键盘后画布、导航恢复，输入保留。
2. 打开视角选项，检查左侧动画、字号与遮挡范围；样式参考和属性设置的关闭按钮与标题对齐且避开状态栏。
3. 展示页检查两项页签名称、图片标签去除；选择多件商品后检查浮卡所有商品纵向可见、可滚动。
4. 个人页检查头像、姓名、右侧操作对齐和空心消息图标。

作品接口拒绝当前登录会话的问题尚未确定根因。本版修复“已登录”与作品需登录之间的提示冲突，提供“重新验证”，不宣称服务端鉴权已经修好。此前 9 月 9 日 22:47 的只读检查显示 AI 真实流量仍被 `AI_REAL_USER_TRAFFIC_DISABLED` 拦截；本次恢复仅查询和核验已有构建，没有重新检查或修改服务端，也未执行真实生成。

构建额度未在本次恢复中重新查询；B16 的剩余 30 美元记录属于旧快照，不能当作 B17 构建后的余额。
