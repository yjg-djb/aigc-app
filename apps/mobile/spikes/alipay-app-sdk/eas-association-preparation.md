# 支付宝独立 EAS 关联准备

2026-09-11。用户明确允许描述文件上传至 `ido_pp` 并关联既有证书后，云端关联已完成并独立读回核验。累计完成五项 EAS 对象创建（包括一次描述文件上传），源码上传和构建均为 0。最新证据见 [关联回执](eas-association-review.json)。此前桌面文件本地检查 `ios-profile-source-review.json` 是上传前历史记录。

## 本轮已完成

- 现有 EAS 会话实时核对账户 `ido_pp`、Team 与分发证书公开元数据成功；未请求 P12、证书密码或私有签名字段。
- 新项目 ID：`2e54de31-0c1b-4e76-ac1d-a10085bd8ac2`，精确 fullName `@ido_pp/ido-alipay-spike-release`，归属原账户。
- EAS Apple App Identifier ID：`794de908-ef95-46b4-a57b-a29ea2b618b6`，精确 Bundle ID 与 Team 匹配。未修改 Apple 门户。
- 新 profile ID `fb7be4d6-bf4e-40de-8862-fae3e1ca0cfe`；iOS credentials ID `f40c2c5f-bfac-4e0f-9a36-cb2fe4cb015c`；Ad Hoc build credentials ID `b8f04365-b8c4-4a67-a5f0-02f6e690f142`。绑定指定 Team、Bundle ID 和已有分发证书。
- 云端 profile 字节的 SHA-256 与桌面已核对原件完全相同，覆盖文件中 UUID、目标设备、分发证书和 entitlement 的一致性；原件与云端内容均未写入 Git。EAS GraphQL 返回状态为小写 `active`，与 Apple 门户另一接口的大写 `ACTIVE` 有别，执行器按实际接口精确核对。
- 关联执行器：`ops/mobile-candidate/alipay-eas-association.cjs`，默认 `read`，每次只执行指定步骤；每项创建后重新查询核验，独立 `verify` 模式已通过。首次上传后的状态格式检查失败时仅只读定位，未重复上传；最终关联请求的自动审批超时后重试一次成功。
- 本轮再次尝试已有固定主机密钥的 SSH 连接，22 端口仍超时。服务器维护任务也确认没有新增的已核验管理通道；不将公开 Discovery 就绪或历史用户计数当作管理授权。服务器未修改。

## 精确对象

| 对象 | 目标 |
| --- | --- |
| EAS 账户 | `ido_pp` |
| 独立项目 | `@ido_pp/ido-alipay-spike-release` |
| Bundle ID | `com.fcztcx.spike.alipay.release` |
| Apple Team | `MGYGWUY59K`；既有 EAS Team ID `98b46bfb-08c4-4e5d-a8bd-bedb810abfc9` |
| 描述文件 | `IDO_Alipay_Release_AdHoc.mobileprovision`，UUID `cccb3773-c097-4fea-963b-fc1ad74a229c` |
| 文件 SHA-256 | `b481dc838e74fba167d84cbe54709eff568a15e52f05672a0c88b16d0b3e51b5` |
| 复用分发证书 | EAS ID `0eb37d46-bb00-423e-8741-1f2dd7d811ad`，Apple Portal ID `ST9A6B7KK5` |
| 分发类型 | `AD_HOC`，仅描述文件内已选的一台 iPhone |

描述文件本体包含设备标识，属于单独的凭据上传输入，不进入 Git、源码压缩包或公开日志。分发证书采用现有云端 ID 关联，不导出其 P12 或密码，不读取/上传支付宝私钥。

## 已执行的关联顺序

1. 使用现有 EAS 登录会话，只读重查精确账户、项目名、Bundle ID、Apple Team 和证书公开元数据。18:21 的“尚不存在”只是历史记录，不作为直接创建依据。
2. 独立项目不存在时创建；若已存在，只在核对 owner/name/ID 完全一致后使用。EAS Apple App Identifier 同理；Apple 门户 App ID 已由用户创建，不再次创建或修改 Apple 对象。
3. 创建仅绑定此项目/Bundle ID/Apple Team 的 iOS App Credentials。上传上述精确哈希的描述文件到 `ido_pp` 的该身份。不得把 profile UUID 当作 Apple Portal resource ID；未知 Portal ID 时按 API 的可选字段省略，不能编造。
4. 创建或核对该身份的 `AD_HOC` build credentials，绑定新 profile 与既有证书 ID；不修改主包 `com.fcztcx.mobile` 的关联，不新增/撤销分发证书，不关联 Push Key 或 App Store Connect 提交密钥。
5. 已读回验证项目、Bundle ID、Team、证书 ID/序列号、描述文件 UUID/哈希/设备与分发类型。后续生成 Release 输入时使用本回执的项目 ID 写入其 `eas.project.json` 并形成新清单；仓库默认 Development 输入继续保留 null，避免把 Release 项目错误绑定给 Development 包。任何超时先重查；冲突配置保持原样，不覆盖并发变更。

## 已核对的实现接口与边界

本机现有 EAS CLI `21.5.0` 的 GraphQL 类型和实现支持上述分开的对象操作：`createApp`、`createAppleAppIdentifier`、`createIosAppCredentials`、`createAppleProvisioningProfile`、`createIosAppBuildCredentials`。这五项均已调用并读回，所有 mutation 均只返回新对象 ID。

后续请求与响应只选择必要字段。CLI 通用 `AppleDistributionCertificateFragment` 包含 `certificateP12` 和 `certificatePassword`，不能将其用于本次只需 ID 关联的元数据检查，也不能用包含它的通用构建凭据返回片段。本次准备已发现该行为，实际关联实现应使用最小字段 projection。

远端账户检查与 profile 上传通过 EAS 现有认证通道；认证值不进入命令参数、日志或回执。执行时保留每个已创建对象的公开 ID 和归属，以便响应丢失后精确续接。部分失败不自动删除共享对象或吊销证书。

## 打包条件

此关联操作不启动 IPA/APK 构建、不上传源码、不触发 App Store 提交。真正构建前还需通过已认证管理通道核验 `ido-alipay-spike-release` 的实时登录登记，并取得用户对该次构建的明确许可。现有主包专用构建守卫继续保持原绑定。
