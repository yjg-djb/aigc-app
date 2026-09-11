# 支付宝独立 iPhone 验证包输入准备

2026-09-11。本记录是源码与公开登记准备，不是 IPA、真机支付或资金验收。

## 当前登记证据

- 用户在 Apple 团队 `MGYGWUY59K` 的 Identifiers 列表确认新建 `IDO Alipay Release Test`，Bundle ID 精确为 `com.fcztcx.spike.alipay.release`。
- 用户正在为其创建 Ad Hoc 描述文件，Offline support 选择 No。仍需核对最终下载文件里的 App ID、证书和目标设备；Apple 门户有三个设备名，不能根据名称猜测 UDID。主包现有描述文件只包括一个设备。
- UI/UX 任务对已安装 B30 IPA 的公开证书核对：Portal ID `ST9A6B7KK5`，序列号 `05124298A73CDDE2819C98B3490FCE67`，SHA-256 `D80D8EB4C715C65475E5F00863D103A087D8F34FB89E55AFA732730985D3E2DF`。私钥未读取；真正用于打包前仍需核对当前证书及匹配描述文件。
- EAS 18:21 的只读记录：`@ido_pp/ido-alipay-spike-release` 项目和对应 Apple identity 尚不存在。Apple 用户后来创建 App ID，不代表 EAS 已关联该身份；`eas.project.json` 仍保留 null。
- Workbench 只读查询确认目标 realm 存在，但 `ido-alipay-spike` / `ido-alipay-spike-release` 均不存在。见 [单客户端公开审核计划](registration/staging-release-review.json)。没有服务端写入。

## 组合源码输入

`scripts/alipay-ios-build-input.py` 从两个精确 Git 提交生成一个全新的本机目录：支付提交负责独立 App/native module/config plugin；消费者共享模块固定取 `05582f80e0e60cde09dc7d303db281baa1ea48f1`，包含 schema `0119_display_try_on_candidate` 支持。主消费者工作区不改变。

共享 OIDC 适配器的两个路径作为明确例外取支付提交：`mobileOidcAdapter.ts` 与 `oidcAdapterContract.ts`。前者在独立 registration/credential factory 上保留 `05582f80` 已有的手机号 challenge 登录、取消恢复和免浏览器退出逻辑，避免旧接口与当前 `MobileSessionProvider` 不匹配。新增回归使用真实已安装 Expo PKCE 实现与本机合成身份服务；不把合成授权码当作部署/真机证据。

OIDC 文件 512 行触发 500 行职责审查提示；本次人工审查确认其仍统一负责 OIDC 会话编排，凭据存储、并发协调及 token 撤销分别由既有模块负责。保留当前边界，不为行数做机械拆分。

生成器逐项记录来源提交与 SHA-256；仅生成 workspace/冻结 lockfile 的三个相同 importer、公开 staging 配置和排除规则。不会读取本机密钥/.env、安装依赖、上传源码或调用构建。登录标志保持 false、商户配置 null，EAS ID null。后续绑定修改后需重新形成最终可审阅清单。

## 必须分别完成

1. 验证对应 Ad Hoc 描述文件与 EAS 项目/现有证书关联。
2. 通过现有身份服务的已认证管理通道登记并核验精确 Release client；保留现有用户和主客户端。
3. 本机最终输入的类型、依赖、配置和清单检查完成后，按用户逐次许可执行那一次独立 IPA 构建。现有主包守卫不可用于此 Bundle ID。
4. 真机登录/退出/换号、钱包回跳与服务端查单；真实付款须单独明确订单和金额。

参考：[Apple Ad Hoc 描述文件](https://developer.apple.com/help/account/provisioning-profiles/create-an-ad-hoc-provisioning-profile/)、[Expo monorepo 构建](https://docs.expo.dev/build-reference/build-with-monorepos/)。
