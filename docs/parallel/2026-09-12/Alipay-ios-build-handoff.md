# 真机优化窗口：支付宝合并与 iOS 构建交接

2026-09-12。用户本轮原话：

> 那现在合并给真机优化窗口，然后让那边构建苹果安装包，我去跑一下整体流程

目标工作区：`C:/Users/pp/.codex/worktrees/f53f/app-ui-opt`，分支 `codex/mobile-device-ui-20260909`。本次指令明确授权由该窗口安排一次 iOS 安装包构建；不需要再次询问同一次构建许可。本交接尚未启动 EAS 任务、上传构建源码或消耗这次构建授权。失败后新增另一构建任务仍按 AGENTS.md 处理。

## 已合入的内容

- 将支付宝分支 `codex/functional-next-c6-20260908`，截至 `c51c7d74` 的提交合入原真机分支 `93b05ec38ac03c07274aba3bb17b57d9239fa172`。
- 独立 Android/iOS 支付宝验证工程、已核验的 EAS/Ad Hoc 关联记录、服务器身份登记与恢复工具、真实服务器接入验收记录均在仓库中。
- 唯一冲突文件 `apps/mobile/src/platform/auth/mobileOidcAdapter.ts`：保留原生挑战登录流程，并将该流程改为使用实例注入的配置与凭据存储；主 App 继续绑定原配置，独立支付宝包绑定独立配置。保留撤销、取消恢复、PKCE 和原生会话退出逻辑。
- 主 App 页面、UI、主题、试穿界面、App 入口、依赖、Expo 配置与 SDK registry 均未被本次合并改动。

## 验证

在目标工作区合并结果上：主 App + 支付宝 Spike 全部契约测试通过；主 App 和 Spike TypeScript 检查通过；冲突文件及合并后的主契约文件 ESLint 通过；移动架构与 staging 绑定门禁通过；`git diff --cached --check` 通过。

登录适配器 512 行触发 500 行职责审查提示，未触发硬门禁；仍是单一 OIDC 生命周期/凭据协调所有者，新增配置注入不增加第二套状态，也不通过压缩代码绕过检查。来源服务器工具本轮另通过 Python 23 项及 Node 12 项测试。最初以沙箱身份读取目标依赖出现 EPERM，使用现有用户权限重跑后通过，未关闭校验。

## 当前服务器事实与有效期

先完整读取 `apps/mobile/spikes/alipay-app-sdk/registration/server-integration-handoff.md`、`server-maintenance-result.json`、`server-public-login-verification.json`。这些是 9 月 12 日恢复后的最新记录；9 月 11 日旧文档中的 EAS 未关联、OIDC 未登记及 503 状态是历史记录。

- 17:24 北京时间健康/就绪 200，支付宝 configured/workerReady 为 true，独立客户端登录页面和 PKCE/错误回调负例通过。
- 当前部署 revision 149，运行目录 `/srv/ido-mobile-candidate-v1/alipay-ai-review-20260912-v1`。不要直接运行绑定旧模板的 identity/try-on 切换命令。
- 审核证据有效至 **2026-09-13 17:17:31 北京时间**。构建前和交付前应再次读实时健康；不能凭历史 JSON 宣称当前可用。
- 原 AI 生成 allowance 到期为 **2026-09-12 08:00 北京时间**，这次服务器恢复没有续额。涉及 AI 生成的整体体验先核对额度，构建许可不等于新的付费调用/额度授权。

## 安装包的实际缺口，不能隐藏

用户目标是保留现有 UI 的整体流程体验，支付优先支付宝。但服务器接通并不代表 iPhone 已完成支付宝验收。目前 registry 中 `alipay-app-sdk` 仍为 `spike-required`；主 App 的 `physicalPaymentAdapter` 仍未接入获准的原生支付宝模块。因此直接重建现有主 App 不能交付可付款的整体流程，不能把禁用的支付按钮或回跳当成付款成功。

既有准入规则要求先完成独立 Release 真机验收，再晋升主 App 原生 SDK。不要为满足“全流程”字样静默关闭该门禁、改 registry 为 approved、或把用户授权的整体体验包偷偷替换为只有订单/支付页的独立包。接手时明确说明这个实际缺口，先核对是否已有新真机证据；如仍无证据，给用户明确说明需要先测独立支付宝验收包，随后再合入主 App。新构建的目标必须与用户了解的体验范围一致。

独立工程路径 `apps/mobile/spikes/alipay-app-sdk`。已准备绑定为 Bundle ID `com.fcztcx.spike.alipay.release`，EAS 项目 `2e54de31-0c1b-4e76-ac1d-a10085bd8ac2`，owner `ido_pp`，slug `ido-alipay-spike-release`，Apple Team `MGYGWUY59K`。先读该目录 `eas-association-review.json`、`ios-profile-source-review.json`、`ios-build-input-preparation.md`、`registration/staging-release-review.json`，核对所选目标的当前公开配置及远端签名关联。主 App 的已有签名守卫固定另一个 Bundle ID，不能直接用于此验证包。

私钥保持服务端独立签名服务内；不要上传服务器运行目录、outputs、.tmp、凭据或私钥。真实付款、到账、退款仍由用户具体操作与服务端权威状态验收。本轮没有发起任何支付，也没有新建 IPA。

## 接手入口

无需重新拉取或重复 cherry-pick 支付宝提交。先查看当前合并提交与本文件，核对实时服务及安装包范围，然后继续一次已获用户授权的 iOS 构建流程。构建完成后交付可安装链接、版本、包含的流程及仍未验收项。微信支付后续处理。
