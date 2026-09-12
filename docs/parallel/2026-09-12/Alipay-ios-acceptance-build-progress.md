# 支付宝独立 iPhone 验收包：已构建，待真机验收

2026-09-12。当前固定源码：`04ccd007f368308f884f49620759fbd05423036d`。本记录承接 `Alipay-ios-build-handoff.md`。

用户明确要求“按交接文件继续，先构建支付宝真机验收包，验收后再推进整体体验包”。此次目标为独立验收包，不能替换成主 App，也不能在支付宝真机验收前构建整体体验包。

## 当前结果（以本节为准）

用户最后明确回复“允许再次启动这个支付宝验收包”，已完成唯一云端作业 `1618dccd-f2af-4d7a-8770-cbd83956c0a8`，2026-09-12 18:24:23 北京时间 `FINISHED`。以下审批/零任务记录保留为历史，不能再用作未消费构建许可的证明。

- 安装页：https://expo.dev/accounts/ido_pp/projects/ido-alipay-spike-release/builds/1618dccd-f2af-4d7a-8770-cbd83956c0a8
- IPA：https://expo.dev/artifacts/eas/lIU1hfAyo3YVghj3_IKKo9vgLAOGDHdwgy8fOiS5xDE.ipa
- 本地：`.tmp/alipay-ios-20260912/ido-alipay-acceptance-0.1.0-2.ipa`；7,757,309 字节；SHA256 `709caf8cc15cbd5438e5bac87c3b7ea957c57e7b5ceeaa5e5755dfaad23dc159`。
- 原生 `IdoAlipay` 与固定 Alipay SDK 字节验证构建阶段通过、Archive 成功；实际 IPA 包含原生模块符号、SDK 资源、1,831,885 字节 Hermes、独立登录/支付回调与 HTTPS ATS。
- IPA 内实际描述文件原字节与已审核文件一致，CMS 数学签名通过；既有证书/团队/唯一 iPhone 匹配。Windows 未独立验证完整 Mach-O codesign、Apple 信任链或吊销；实际安装/支付仍由用户真机确认。
- 18:26 交付前只读复查：服务健康/就绪、Alipay worker、独立登录页及 EAS 签名关联仍通过。详见 `Alipay-ios-delivery-preflight.json` 和 `Alipay-ios-ipa-static-review.json`。
- 云端 Expo doctor 为 19/21：Metro 自定义解析路径提示与新补丁版本提示未通过；未关闭检查或顺带升级。构建使用固定旧基线通过原生编译，但这不等于生产 SDK 准入。Prebuild 报 package.json 无变化，后续依赖安装报已最新。
- 可选 fingerprint 上传被源码白名单守卫拒绝，源码及其清单元数据上传通过，实际 IPA 作业成功；没有因此发起第二个云任务。本包关闭 OTA。

下一步只接收/协助用户真机验收，不能自动新建或重试安装包。主 App 的五页 UI 与 SDK registry 保持原样，尚未合入支付宝原生模块。整体体验包待验收后推进，并按用户规则确认那一次新构建。

## 已准备的包

- 名称：IDO 支付验收；版本 `0.1.0 (2)`，iOS Release / Ad Hoc。
- Bundle ID：`com.fcztcx.spike.alipay.release`。
- EAS：`@ido_pp/ido-alipay-spike-release`，项目 `2e54de31-0c1b-4e76-ac1d-a10085bd8ac2`。
- 仅使用现有 Team `MGYGWUY59K`、既有分发证书及独立 Ad Hoc 描述文件；只含之前登记的那台 iPhone（设备尾号 `F0201E`）。没有新增/轮换证书、设备或描述文件。
- 构建源码目录：`.tmp/alipay-ios-20260912/input`；工程位于其 `apps/mobile/spikes/alipay-app-sdk`。
- 上传范围：97 个文件，541,077 字节。仅隔离 App、原生模块、配置插件与必要共享移动端代码；不含服务器、outputs、凭据、私钥、原始设备记录、node_modules 或本机缓存。
- 清单：`Alipay-ios-upload-manifest.json`，SHA256 `0e01b29783eaa998b3ce24dc3dcd623530d06dcfc1059b24f4cb22089862167f`。只在该固定来源上替换两份公开配置：核验后的独立 EAS 绑定、独立 OIDC 与公开商户绑定。
- 本机生成器/执行器在 `.tmp/alipay-ios-20260912/`。`launch.cjs --check` 只读检查；`--execute` 会上传/建包，受当前审批状态限制。

## 登录、支付与来源

实时只读检查（18:04 北京时间）通过：API 健康及就绪 200、`0119_display_try_on_candidate`、部署源 `d8a7f8118552913513b1ddb9043ed67d14c65fc0`、Alipay configured/workerReady 为 true；匿名账户 401；独立登录授权页存在表单。签名关联与唯一设备匹配。见 `Alipay-ios-build-preflight.json`。

支付任务另于 18:04 通过固定主机密钥 SSH 只读核验服务端 merchant 配置和签名服务 policy 三项完全一致，见 `Alipay-ios-merchant-verification.json`。公开配置包含 `appId=2021006197615874`、`sellerId=2088451735216282` 与既有候选通知地址。`testPaymentAuthorized=true` 仅开放用户手工验收入口；进入页面、恢复登录和恢复前台不创建新付款。仍须选择本人待付实物订单、查看服务端金额、同意隐私并主动点付款。代理未发起支付/签单/退款。

本包覆盖独立登录/会话、读取已有订单、用户操作支付宝调起/回跳、服务端订单查询。它不是包含五个主界面的整体体验包。主 App UI、布局、入口、配置、SDK registry 均未修改；支付宝仍为 `spike-required`。

## 本机检查

- 独立工程全部 81 项契约检查通过；封存组合源码 TypeScript 严格检查通过。
- 移动端架构门禁、staging 绑定、实际 Expo CNG 内省/自动链接通过；主 App 自动链接不含隔离模块。
- iOS Hermes 本机导出通过：666 模块，1.8 MB。输出在 `.tmp/alipay-ios-20260912/export-check`，不是安装包。
- 封存源码、逐文件摘要、固定 EAS CLI 21.5.0、最终配置离线执行器检查通过。
- 在线 `expo install --check` 提示新的 Expo 57 / RN 补丁版本，检查退出 1；未升级或关闭检查。固定已装 Expo 57.0.10 自带兼容清单（offline 检查）一致，但工具提示离线可靠性限制。真实 Swift/CocoaPods/签名编译仍待此验收包构建；不能把本机检查当作设备或生产发布验收。
- 现有 OIDC adapter 512 行触发既有职责审查提示，架构硬门禁通过。

## 构建状态与审批拦截

第一次启动工具在加载 EAS CLI 的 `@expo/steps` 时缺失 `fast-glob`，发生在源码上传及建云任务之前。调整了已有精确版本兼容处理的加载顺序；没有安装或升级依赖，没有改 CLI 磁盘源码。

18:13:32 北京时间重新只读确认：独立项目云任务数为 0，执行器建任务入口标记不存在，无构建回执；见 `Alipay-ios-zero-build-verification.json`。本轮尚无 IPA、无云构建额度消耗。

自动审批两次拒绝再次启动同一执行器。第二次明确承认此前未建云任务，但仍将工具重启解释为需重新授权的构建重试。未绕过审批。用户随后在本任务明确回复“允许重新启动这次支付宝验收包构建”，已经据此再次执行固定输入。若云任务一旦创建，失败后新增任务必须另获许可。

该次启动已通过真实 EAS 远端凭据流程（独立项目、单设备、既有签名关联验证通过），但上传前源码 tar 检查拒绝了 node-tar 最后一个目录条目没有尾斜杠的格式。实际 97 个文件摘要全部相符，无额外文件。独立归档校验现在接受同一个白名单目录有/无尾斜杠，仍逐项拒绝未知目录、链接、缺失/额外/改动文件，已用实际 EAS 压缩器重新验证并运行缺失/改动摘要负例，均通过。没有改动封存源码或清单摘要。

18:18:05 北京时间再次只读确认 0 个云任务、建任务入口尚未到达、无构建回执。自动审批第三次拒绝继续，将上次本地归档校验失败也视作已使用用户重启许可，要求又一次明确确认。已发送“允许再次启动这个支付宝验收包”的确认项；目前等待该回复。不得通过别的执行方式绕过。`archive-check.cjs` 可离线重复核对 EAS 原始 tar；输出已保存在 `.tmp/alipay-ios-20260912/archive-inspection.json`。

接手时先读取用户后续答复，再只读查询该独立项目实际状态，避免重复云任务。不要沿用本记录的零任务状态而不复查。执行器在建任务请求前以独占写入创建 `build-attempt.json`，成功返回 ID 保存 `build-receipt.json`，已有标记时拒绝新建。不能删除这些标记以绕过一次构建约束。

## 交付后的验收

构建完成后核对 IPA 的 Bundle ID、版本、Ad Hoc 设备/证书、回调 scheme、HTTPS ATS、原生模块/Hermes 内容，再交付安装链接。真实登录、取消/成功支付、钱包回跳、弱网/重启恢复及服务端到账均未验收。只有用户针对具体订单金额在手机操作并核对服务端权威状态后，才能推进主 App SDK 准入和整体体验包。

当前测试环境审核有效期至 2026-09-13 17:17:31 北京时间，交付前需再读实时健康。AI 生成 allowance 已于 2026-09-12 08:00 到期，本次构建不延长额度或授权新模型调用。
