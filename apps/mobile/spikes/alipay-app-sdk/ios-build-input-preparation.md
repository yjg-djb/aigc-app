# 支付宝独立 iPhone 验证包输入准备

2026-09-11。本记录是源码与公开登记准备，不是 IPA、真机支付或资金验收。

## 当前登记证据

- 用户在 Apple 团队 `MGYGWUY59K` 的 Identifiers 列表确认新建 `IDO Alipay Release Test`，Bundle ID 精确为 `com.fcztcx.spike.alipay.release`。
- 用户已将 `IDO_Alipay_Release_AdHoc.mobileprovision` 下载到桌面。实际文件的 Team、完整 application-identifier、唯一设备与唯一分发证书均匹配；设备完整值仅在本机与 B30/EAS 记录比较，不写入公开回执。`get-task-allow=false`，有效期至 `2027-08-18T03:18:10Z`。见 [本机检查回执](ios-profile-source-review.json)。
- CMS 内容签名已验证。独立 Apple 根证书下载返回 HTTP 403，故完整 Apple 信任链与吊销状态尚未验证；此项本机检查不等于新 IPA 安装或真机验收。
- UI/UX 任务对已安装 B30 IPA 的公开证书核对：Portal ID `ST9A6B7KK5`，序列号 `05124298A73CDDE2819C98B3490FCE67`，SHA-256 `D80D8EB4C715C65475E5F00863D103A087D8F34FB89E55AFA732730985D3E2DF`。新描述文件中的分发证书已匹配该指纹。私钥未读取；后续 EAS 关联仍需核对云端记录。
- EAS 独立项目 `2e54de31-0c1b-4e76-ac1d-a10085bd8ac2`、匹配 Bundle ID/Team 的身份、新描述文件与已有分发证书关联均已完成并读回。用户已明确允许该 profile 上传至 `ido_pp`。云端文件 SHA-256 与本机原件相同，详见 [EAS 关联回执](eas-association-review.json)。仓库默认 Development 的 `eas.project.json` 保留 null；后续 Release 源码输入使用本次核验项目 ID。
- Workbench 只读查询确认目标 realm 存在，但 `ido-alipay-spike` / `ido-alipay-spike-release` 均不存在。见 [单客户端公开审核计划](registration/staging-release-review.json)。没有服务端写入。
- 20:10–20:14 CST 已恢复 SSH 并重新只读确认客户端仍不存在；同版本机管理恢复、单 client 登记和立即撤销演练完成。现行共享源码的公开服务预检通过，但服务器维护包和真实 client 登记仍未完成，见 [现场检查与演练边界](registration/management-recovery-preparation.md)。

## 组合源码输入

`scripts/alipay-ios-build-input.py` 从两个精确 Git 提交生成一个全新的本机目录：支付提交负责独立 App/native module/config plugin；消费者共享模块固定取 `05582f80e0e60cde09dc7d303db281baa1ea48f1`，包含 schema `0119_display_try_on_candidate` 支持。主消费者工作区不改变。

共享 OIDC 适配器的两个路径作为明确例外取支付提交：`mobileOidcAdapter.ts` 与 `oidcAdapterContract.ts`。前者在独立 registration/credential factory 上保留 `05582f80` 已有的手机号 challenge 登录、取消恢复和免浏览器退出逻辑，避免旧接口与当前 `MobileSessionProvider` 不匹配。新增回归使用真实已安装 Expo PKCE 实现与本机合成身份服务；不把合成授权码当作部署/真机证据。

OIDC 文件 512 行触发 500 行职责审查提示；本次人工审查确认其仍统一负责 OIDC 会话编排，凭据存储、并发协调及 token 撤销分别由既有模块负责。保留当前边界，不为行数做机械拆分。

生成器逐项记录来源提交与 SHA-256；仅生成 workspace/冻结 lockfile 的三个相同 importer、公开 staging 配置和排除规则。不会读取本机密钥/.env、安装依赖、上传源码或调用构建。登录标志保持 false、商户配置 null，EAS ID null。后续绑定修改后需重新形成最终可审阅清单。

支付提交 `77a24817860d2d75e61ee601eb24ea4c5eb0604b` 与上述共享提交已生成 97 文件输入；全部逐文件摘要匹配，三个冻结 importer 内容完全相同，组合输入严格 TypeScript 检查通过。源码清单 SHA-256 为 `4b87382311234936fe18553aecd5acfebffa05f6751c0b2fb68624379963eb21`。工作树相关回归合计 138 项通过。所有这些都是本机源码检查，不包含 Swift 编译、EAS 上传或设备运行。

独立云项目与描述文件的关联已经完成，范围与证据见 [EAS 关联记录](eas-association-preparation.md)。上面的 97 文件输入仍是关联前历史快照；后续加入 Release 项目绑定和已核验登录配置时，需生成新目录、新清单，不能复用旧摘要作为最终构建证据。

## 必须分别完成

1. 已完成：本地已核对 Ad Hoc 描述文件与独立 EAS 项目/现有证书的云端关联。
2. 通过现有身份服务的已认证管理通道登记并核验精确 Release client；保留现有用户和主客户端。
3. 本机最终输入的类型、依赖、配置和清单检查完成后，按用户逐次许可执行那一次独立 IPA 构建。现有主包守卫不可用于此 Bundle ID。
4. 真机登录/退出/换号、钱包回跳与服务端查单；真实付款须单独明确订单和金额。

参考：[Apple Ad Hoc 描述文件](https://developer.apple.com/help/account/provisioning-profiles/create-an-ad-hoc-provisioning-profile/)、[Expo monorepo 构建](https://docs.expo.dev/build-reference/build-with-monorepos/)。
