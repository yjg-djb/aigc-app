# 支付宝独立 iPhone 验证包：既有设备与签名核对

2026-09-11，只读接续「IDO｜后续功能开发」的签名条件查询。本次未修改移动源码、Apple/EAS 配置或签名，未上传、未创建构建。

## 结论

既有 iPhone 登记可供后续独立验证包选择，但现有主 App 的 AD_HOC 描述文件不能直接签署 `com.fcztcx.spike.alipay.release`。目前没有已核验的隔离 Bundle ID/App ID、对应描述文件与 EAS 凭据关联，因此还不能认定隔离包的签名条件齐备。此结论不是断言 Apple 门户不存在该 App ID：本次没有登录或修改 Apple 门户。

## 已有证据

- 本次运行既有 `.tmp/b33-eas-read.cjs devices`，仅执行 `eas device:list`：团队 `MGYGWUY59K` 下登记设备 1 台、启用 1 台。没有重新登记设备或在公开记录中写入 UDID。用户已确认目标为之前安装过 IDO 测试包的 iPhone。
- 现有 EAS 项目为 `@ido_pp/ai-personalization-mobile`，projectId `e7b675bc-a14b-4ff1-9f91-4cfaf08562d3`。主 App 最近已完成的验收产物记录见 [B30-ios-artifact-completion.json](B30-ios-artifact-completion.json)：build `541fa3b3-5c09-4dda-8458-854618d91ff3`，`0.1.0 (5)`，`com.fcztcx.mobile`。
- 对该 IPA 的本地静态记录 `.tmp/b30/ios-artifacts/windows-static-review.json` 中，内嵌描述文件的 applicationIdentifier 为 `MGYGWUY59K.com.fcztcx.mobile`，不是通配符或隔离测试 Bundle ID；包含 1 台已登记设备，截止日期 `2027-08-18T03:18:10+00:00`。该静态记录没有验证当前吊销状态或完整 Apple 信任链，不能据此保证新包安装成功。
- 同一记录中，内嵌分发证书有效期截止 `2027-08-18T03:18:10+00:00`。可将既有团队证书作为后续复用候选；本次没有导出私钥、验证其当前可用性，或建立隔离 App 的关联。
- 主包构建守卫 `scripts/eas-ios-existing-credentials.cjs` 及对应 pins 严格绑定 `com.fcztcx.mobile`、主项目和既有描述文件。不能原样执行它来构建不同 Bundle ID，也不能仅为绕过检查而改守卫。
- 支付工作区 `C:/Users/pp/.codex/worktrees/0d1f/app-ui-opt/apps/mobile/spikes/alipay-app-sdk/app.config.mjs` 声明独立 slug / Bundle ID，当前未声明 EAS projectId；该目录当前没有 `eas.json`。它尚不能视为已关联现有主项目的云构建输入。

## 交给支付任务的剩余条件

继续准备独立 EAS 项目绑定/构建配置、隔离 Apple App ID 和匹配 AD_HOC 描述文件的具体方案，描述文件须包含上述目标 iPhone。对应凭据是否已经存在仍需只读核对；若要创建或修改，在实际执行前获得该操作所需授权。不要复用主包专用上传清单/签名守卫。

Swift/Archive、签名后的 IPA 与真机支付验证仍未完成；主 App 保持 `05582f80` UI/试穿基线。本记录不是构建、签名变更或真实支付许可。

## 支付任务后续固定候选

支付任务回传提交 `819d2a66`，位于 `C:/Users/pp/.codex/worktrees/0d1f/app-ui-opt`，范围仅 `apps/mobile/spikes/alipay-app-sdk/` 的 17 个文件。其 `ios-acceptance.md` 与 `ios-local-verification.json` 记录 72 项本机契约/配置测试、TypeScript、ESLint、CNG/autolinking 通过，主 App 自动链接排除隔离模块；这是来源任务报告，本任务未重复执行验证。该候选尚未 Swift 编译、IPA 构建或真机支付验收，不合入消费者主包。

后续独立验证目标为 `com.fcztcx.spike.alipay.release`。先补齐隔离 Apple/EAS 身份与测试登录登记，形成可审阅的固定构建输入，再按用户逐次许可规则办理该次独立验证包构建。首期仅支付宝，微信和其他支付不作为前置；本条候选登记不改变主包源码、签名或构建状态，不重复查询设备。

## 18:21 EAS 身份专项只读查询

2026-09-11 18:21:48（北京时间），通过已安装 EAS CLI 的现有认证会话，仅向 Expo GraphQL 发出身份元数据 query。结果保存在 [B33-Alipay-eas-identity-read.json](B33-Alipay-eas-identity-read.json)：

- `ido_pp` 账户内主包 `com.fcztcx.mobile` 登记存在，作为同账户查询对照。
- 对 `com.fcztcx.spike.alipay.release` 的精确 Bundle ID 查询成功返回空数组；EAS 账户尚无这个 Apple App Identifier 登记，不能取得该身份的已关联构建描述文件。
- `@ido_pp/ai-personalization-mobile` 项目存在；按隔离候选两个 slug 精确查询 `@ido_pp/ido-alipay-spike-release` 与 `@ido_pp/ido-alipay-spike`，均返回 `EXPERIENCE_NOT_FOUND`。未枚举其他任意项目名。
- 以上是 EAS 记录，不证明 Apple Developer Portal 内 App ID 或描述文件不存在。尝试只读浏览器访问标识符页面时超时，恢复后也未取得 Apple 页面；本次未获得可用的 Apple 门户会话。公开读取两个资源入口均重定向至 Apple 登录。

需用户在 [Apple Identifiers](https://developer.apple.com/account/resources/identifiers/list) 登录并选择团队 `MGYGWUY59K`，只读搜索 `com.fcztcx.spike.alipay.release`；再在 [Apple Profiles](https://developer.apple.com/account/resources/profiles/list) 核对是否已有绑定该 App ID、包含原 iPhone 的有效 AD_HOC 描述文件。先核对存在性，当前不创建或修改。支付任务可据结果明确后续仅需关联既有记录，还是另行申请创建隔离 App ID/描述文件及 EAS 项目。

本轮没有导出证书、私钥或设备 UDID，没有 Apple/EAS 身份写入、源码上传或构建；主移动基线继续为 `05582f80`。
