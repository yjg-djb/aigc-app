# 双端内部安装包 v8（2026-11-03）

当前状态：两端云构建成功，安装包已下载并核对包名、版本、CRC 和 SHA-256；真机验收未完成。

用户批准账号页方案时说明“后续一并构建新的安装包给我”，并对 ADR-0013 续期回复“同意续期”。沿用 iOS internal-release 与安卓 internal-video-android，各批准一个云任务；不自动重试。

## 已提交的输入

- APP 源码基线：ed9fc37db704a26b13e0f6f29c5b1ebed6ca63d6；Git 检查点：checkpoint/mobile-build-20261103-ed9fc37db。
- 887 个构建文件，13707349 字节；input.zip 11375831 字节，SHA-256 ec00833c5b40756de578faf1d013c9079ed3461150ae35bed3896ccc2f4fe759。
- 从 Git 提交提取并逐文件复核 Git blob；工作区未提交的微信支付改动不进入安装包。
- 相对 v7（ea271e551）的移动端提交：deb73c1f5、b6b99f06e（登录页排版、标语、logo）、b3cebda8f（切后台保留验证码和倒计时）、47920d31e（注销申请受服务端能力控制）、7d3a275da（账号、隐私与安全页改版）、a85dc0b5f（标准商品不显示定制）、ed9fc37db（ADR-0013 候选续期）。依赖、锁文件、app.config 和插件不变；eas.json 只改候选 ID。

## 功能范围

- 登录页：享你所想 / Make ideas real、无光条 logo、+86 输入行；切到后台后已发送的验证码和 60 秒倒计时保留。
- 账号、隐私与安全：个人信息副本、注销账号独立页面；注销须服务端报告 deletion_request_available（review24 已上线）才可申请，有阅读确认和二次确认，7 天内可撤销；隐私开关拨动即保存，被拒绝时恢复。
- 不新增依赖或原生配置；ADR-0013 候选为内部测试用途，截止 2026-11-10T03:00:00Z。

## 构建检查与边界

- 2026-11-03T03:42:34Z 线上下单准备检查 passed（commerce-checkout-v2，只读，releaseSha a203f32d）；未验证登录后购买或真实支付。
- verify-display-images：display-images-ready 30/30。
- check-mobile-guardrails、check-mobile-staging-build-binding、check-config 通过；APP 测试 1445/1445；候选脚本 39/39；准入测试 54/54；启动器回归 5/5；iOS、安卓离线检查均为 offline-source-verified。
- 上传清单 SHA-256：02f2f663779c0c54717a93d6498304de41d850191b7829b2d70a12932283038f；EAS NoVcs 副本复核通过。
- 无真实支付、付费 AI 或短信发送由本次构建触发；不发布到应用商店，不改动服务器服务。新包不代表真机验收完成。

## 构建产物

| 平台 | 版本 | 构建 ID | 安装文件 SHA-256 |
| --- | --- | --- | --- |
| ios | 28 | 1a4e574f-aab6-4428-bbe0-92fc9079d9ef | 952dcfd818d4670b64898c327e20d25392a785481057f064f78aebc0ac3876bb |
| android | 20 | bd2153d2-d3b5-4704-83d0-f2177f72e8d2 | 81886c46cf15b06261f80dd305d106f83fa8397badb6a58c87e5a8cc6ddbc4dc |

两个任务均为 FINISHED，每个平台一个任务，没有重试。iOS 第一次启动在本机读取 Expo 配置时失败（node 不在 PATH），未上传、未创建任务；补上 PATH 后创建唯一的 iOS 任务。云构建日志中的 EAS_CANDIDATE_UPLOAD_TYPE_DENIED 为既有保护拒绝可选指纹附件，不是安装包失败。详细信息见 dual-mobile-build-v8-result.json。

安装时覆盖更新已有 APP，不要先卸载，以免清除本机草稿和登录状态。iOS 仅已登记设备可装。
