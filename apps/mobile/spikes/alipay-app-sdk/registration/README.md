# 支付隔离应用的登录与商户登记

本目录只准备公开配置与离线核对，不创建或修改身份服务、支付宝应用、商户、账号和订单。`oidc-clients.draft.json` 的两个客户端默认禁用，`remoteVerified=false`；不能把文件存在或离线核对通过当作登录已开通。

2026-09-11 用户在 Workbench 执行只读查询，实际候选 realm 存在、两个精确 client 查询结果为空。[本次 staging Release 单客户端审核计划](staging-release-review.json) 已绑定现有 Issuer/API，仍默认禁用、未应用。当前只推进 `ido-alipay-spike-release`，Development 客户端继续留作后续；不重建 realm/用户，也不把直接数据库写入作为注册途径。管理通道尚未确认，若恢复它需要停服/bootstrap，须单独准备并协调具体维护方案。

## 身份服务登记

在已经批准使用、且保留原用户 subject/账号映射的同一身份域中，分别审查并登记两个客户端。不要把此文件当成完整 realm 导入，不要重新创建用户。

| 构建 | Android 包名 | OIDC client | 登录和退出的精确回调 |
|---|---|---|---|
| Development | `com.fcztcx.spike.alipay` | `ido-alipay-spike` | `ido-alipay-spike://oauth/callback` |
| Release 验收 | `com.fcztcx.spike.alipay.release` | `ido-alipay-spike-release` | `ido-alipay-spike-release://oauth/callback` |

客户端采用系统浏览器授权码流程、public client、强制 PKCE S256 和精确回调；关闭密码、implicit 和 service-account 流程，限制默认 scope 为 basic/profile/email，API audience 只加入 access token。关闭 full scope，保持消费者测试端不继承管理员/商户角色范围；服务端现有 subject 映射和 consumer 判定见 `server/engines/identity-provider.ts`。这些字段与 [Keycloak 官方客户端配置](https://www.keycloak.org/docs/latest/server_admin/#_oidc_clients) 对照；所用 realm 还需实际核验 profile/email/basic scope、令牌签名、刷新轮换与会话撤销。

每项 `registrations[].client` 是一个客户端的草案。管理员核对环境和回调后才启用对应客户端。随后从实际身份服务导出该客户端的**公开配置**，不要导出 secret、用户、凭据或令牌，在仓库根目录执行：

```powershell
node apps/mobile/spikes/alipay-app-sdk/scripts/oidc-registration.mjs draft
node apps/mobile/spikes/alipay-app-sdk/scripts/oidc-registration.mjs check development <公开客户端配置.json>
node apps/mobile/spikes/alipay-app-sdk/scripts/oidc-registration.mjs check release-evidence <公开客户端配置.json>
```

核对工具只读本地 JSON，不联网、不更新服务端，也不改 `spike.public.json`；返回 `configurationMatches` 只表示上述字段一致。通配或跨包回调、未强制 S256、错误 audience、密码/implicit 流程、额外角色 scope、认证流程覆盖、未经审核的 attributes 和私密字段会阻止通过。真实导出带额外默认属性时也应停下逐项审查，不能先删除这些字段再假装导出通过。

额外服务器属性只接受三个精确值：`realm_client='false'`、`backchannel.logout.session.required='true'`、`backchannel.logout.revoke.offline.tokens='false'`。第一个来自固定 [Keycloak 26.7.0 表示转换代码](https://github.com/keycloak/keycloak/blob/26.7.0/server-spi-private/src/main/java/org/keycloak/models/utils/ModelToRepresentation.java#L839)；后两个由该版 [setupClientDefaults](https://github.com/keycloak/keycloak/blob/26.7.0/services/src/main/java/org/keycloak/protocol/oidc/OIDCLoginProtocolFactory.java#L545) 在未配置 backchannel URL 时自动设置，并已在本机同版镜像创建合成客户端时观察到。它们分别控制后端退出的 session 标识要求与离线令牌撤销，本客户端仍不允许 backchannel URL 或 offline_access scope。任何不同值、布尔值代替字符串、其他额外属性仍拒绝；不将未审核属性删掉后伪装成通过。

`oidcRegistrationVerified` 只表示：通过已认证的管理通道核对了指定真实 Issuer 上的精确客户端、公开登记配置，并验证该 Issuer 的 Discovery/JWKS 与 API 地址。未完成这些检查时保持 false；草案和离线通过不能改变该值。登记核验完成后可设 true，用于准备首次可登录的独立二进制。该标志**不表示**真机登录或支付验收通过，避免先要求真机通过又禁止首次构建/登录的循环。

设备登录→刷新→退出→换号及服务端 `/api/account` 账号匹配另行记录实际二进制证据；在此之前设备验收保持未完成。构建与真实资金动作仍分别按具体授权执行。

## 支付宝登记与签名

2026-09-10 用户截图已显示主 APP 的支付宝应用「IDO定制」，AppID `2021006197615874`，密钥加签向导已完成；商家通知确认 APP 支付已开通，但单笔限额 2,000 元、每日限额 20,000 元，要求 30 天内补齐资质。用户已明确选用企业账号 `2088451735216282`，旧号不再用于配置；具体 AppID 绑定及产品权限仍待核对。桌面原私钥与生成公钥、Word 中保存的应用公钥已配对通过，RSA2 检查通过，支付宝公钥不同且格式有效。服务端密钥尚未部署，不能以本机配对通过代替平台登记核验。

上述主 APP 登记包名为 `com.fcztcx.mobile`，不是两个隔离验证包的登记证据。当前两个验证包使用 CNG 的 Android Debug 测试证书；即使 APK 签名验证通过，也不代表商户登记通过。独立签名和商户绑定均为待办，不修改主 APP 的支付宝登记来替代隔离包登记。

已新增只读离线材料检查：`node scripts/verify-alipay-merchant-material.mjs <绝对路径配置.json>`，用目标应用设置中保存的应用公钥核对本机私钥，并区分支付宝公钥。检查不会读取环境变量、联网、部署或创建订单；离线通过仍不证明平台权限。公开候选输入和操作说明见 `outputs/alipay-registration/支付开通后接入说明.md`。

待核对的公开材料：实际 applicationId、对应 APK 的签名证书指纹、支付宝 AppID、卖家 ID、服务端 HTTPS 通知地址，以及具体测试订单/金额/退款范围。不得把 APK 签名证书、支付宝应用公钥、支付宝验签公钥混为一种材料。商户私钥和支付签名在服务端，当前候选支持 public_key 模式；证书模式另行适配。

`spike.public.json` 最后填写已授权的 API/Issuer、核验过的登录标志和商户公开信息。通知路径为 `/api/payments/provider-events/alipay`；手机通过 `alipay-app-action` 读取服务端生成的订单串，不接受粘贴支付串。布尔开关本身不构成真实资金授权，实际付款与退款按具体测试范围执行。

## 公开服务检查

在仓库根目录运行以下命令，输入是与 `spike.public.json` 相同结构的独立公开 JSON；未登记商户时保留 `alipay=null` 和 `oidcRegistrationVerified=false`。不读取环境变量或自动补用主 App 地址，不修改 App 配置。

```powershell
node apps/mobile/spikes/alipay-app-sdk/scripts/verify-service-readiness.mjs <公开检查配置.json>
```

工具只做五个无凭据 GET：API health、ready、匿名 account，以及身份服务 Discovery/JWKS。检查 staging 模式、合同/受支持 schema、两个探针的一致发布标识、受保护接口匿名 401、PKCE S256、身份端点归属和实际可用的验证公钥。复用现有 HTTPS 传输的严格证书校验、8 秒整请求期限和 256 KB 响应限制；不跟随重定向，不输出密钥材料或原始错误响应。缺少地址时不发请求。

退出码 `0` 只表示这些公开检查通过；`2` 表示配置缺失或服务检查阻塞；`1` 表示输入或调用不合法。`reported-payment-and-refund-config` 检查的只是服务端通用布尔状态，不能证明支付宝商户、路由或签名器实际启用。输出始终保留 `clientRegistrationVerified=false`、`alipayRuntimeVerified=false`、`paymentAuthorized=false` 和 `productionEligible=false`，不采信输入布尔值作为授权。目标发布版本与支付路由、隔离客户端实际登记、真实登录、签名/商户绑定及真机收退款须分别核验。

2026-09-09 的历史参考服务检查：API 与身份公开探针通过，支付和退款状态均为 false，因此 CLI 返回 `2`。该地址只用于显式参考检查，未填入运行配置；详见 [本轮检查记录](../../../../../docs/parallel/2026-09-08/functional-next/B1-支付服务预检与工具环境验证.json)。

## Development 真机连接

Development APK 包含 Expo Dev Client，需要连接提供本工程 JS 的 Metro；它不是可离线直接体验完整流程的 Release 包。`debug` 与 `debugOptimized` 均禁止明文 HTTP，必须使用设备信任证书的 HTTPS 开发入口。不要为连接 Metro 将 `usesCleartextTraffic` 改回 true 或关闭证书校验。调试覆盖层所需的 `SYSTEM_ALERT_WINDOW` 仅属于 Development 包，Release 验收包继续移除该权限。

验收顺序：准备签名/登录登记与可信 HTTPS 开发入口 → Development/Release 分别安装启动 → 隐私同意前行为 → 登录和真实订单读取 → 钱包安装/未安装、取消/失败/成功 → 断网、杀进程、换号和前后台恢复 → 服务端到账及原路退款。两个包均需留下当前构建的独立证据，随后才申请 SDK 准入。
