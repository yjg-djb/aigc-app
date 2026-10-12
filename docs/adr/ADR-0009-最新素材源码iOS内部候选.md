# ADR-0009 最新素材源码 iOS 内部候选

- 状态：Accepted，仅当前源码 iOS 内部素材候选。
- 日期：2026-10-12。
- 用户同意建立新候选，并授权一个 iOS 内部构建。用户原话为“我同意”，承接建立新 iOS 内测候选并构建最新包的明确提议。
- 基线：76ae386a4ec065de8799207ba4b2e79e7d3eed3e；检查点：checkpoint/materials-renewal-before-20261012-76ae386。

## 必要性和已审阅差异

旧候选 creation-materials-internal-20261007-v1 的 albumPicker.ts 摘要只覆盖最初的相册选择实现。提交 db6926ddaf905958a9560e9569ccf073a7b0b9e8 增加了售后图片读取：从已选中的本地图片读取 16 字节至 8 MiB、允许的 JPEG/PNG/WebP 文件；通过 platform 适配层返回二进制，并交由服务端验证私有凭证。源码审阅确认没有增加 SDK 版本、相机/麦克风权限或自动公开动作。该变化仍需本次 iPhone Release 真机验收，源码审阅不等于原生批准。

## 固定范围

候选 creation-materials-ios-internal-20261012-v1 固定开始 2026-10-12T03:56:06.000Z、截止 2026-10-19T03:56:06.000Z；这是本次复核和构建窗口，不添加已安装相册功能的运行时倒计时。只准入 iOS 内部候选；profiles 为 development（本地配置校验）和 internal-release（本次包），禁止 Android 云构建、production、OTA、相机、录音和后台上传。

依赖继续固定 expo-image-picker 57.0.7、expo-file-system 57.0.1、expo-image-loader 57.0.1，完整性值沿用逐项核验的旧清单；注册状态维持 spike-required，productionEligible=false。所有文件使用精确摘要，修改内容、依赖、日期、候选 ID 或删除清单条目仍必须拒绝；不删除任何门禁。

用户仅授权一个 iOS internal-release 云构建；source manifest 的 buildAuthorized=false 表示清单本身不能重复授权新任务，本次人的授权以此记录和单次构建回执为准。构建前必须通过架构、负向准入、合同、类型、配置/插件、源码打包和公开 checkout readiness 检查，并复用现有注册设备和有效签名。未通过不得上传；失败不自动创建第二个云任务。

本候选不修改支付宝或视频的现有期限。支付宝现有候选将在北京时间 2026-10-14 01:23:15 停止新唤起；不能把本次内部包称为长期生产支付版本。无真实资金操作或生产部署授权。

## 证据和回滚

新的 materials-main-source-audit.json 固定当前八个文件的 LF 归一化 SHA-256。旧 manifest 和摘要保存在 config/history/materials-20261007-v1；原 ADR-0008 保留，不改旧截止日期。

本次补充负向测试，验证 Android、生产环境、错误日期、错误 ID、改动源文件和缺失摘要均不能进入候选。构建后还需 iPhone 安装、有限相册权限、取消/拒绝、售后私有凭证上传、切后台和账号切换验收；未完成不得登记 approved。

回滚采用对本次提交的 reviewed revert；不执行 reset/clean，不修改用户现有未提交测试，不删除订单、上传材料或服务器数据。该回滚只影响源码，不能远程撤销已安装原生包。
