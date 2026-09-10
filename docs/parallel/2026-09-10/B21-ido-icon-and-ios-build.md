# B21 IDO 正式图标与 iPhone 测试包

日期：2026-09-10。移动端固定源码：`4e036e67bf77abfe0c0a43a10c905ea59902c7e0`。

## 本轮变更

- 用户确认的 `C:/Users/pp/Desktop/ido-app-icon-v1.png` 原样复制到 `apps/mobile/assets/ido-app-icon-v1.png`，通过 Expo 全局 `icon` 配置用于启动器图标。没有重绘、裁切或替换标识。
- 原图与仓库图 SHA-256 相同：`1f3b833d76e81e50357948a20cf5671feb1cc9ce32c618fde52fe3020e37b990`。
- PNG 为 1254×1254、不透明 RGB；Expo 在原生构建时生成平台图标尺寸。增加配置校验，检查路径、PNG、正方形、至少 1024 像素及无透明通道。
- 固定源码包含 B20 商品详情操作栏和创作键盘布局修复。本轮没有修改认证、AI 服务、原生依赖或签名。

## 构建输入与目标

- Expo EAS：`@ido_pp/ai-personalization-mobile`，项目 ID `e7b675bc-a14b-4ff1-9f91-4cfaf08562d3`。
- 目标为 `ios` / `internal-release` / 内部分发 IPA；使用既有 `com.fcztcx.mobile` 标识、公司签名和已登记设备。
- 用户已明确确认安装到之前使用 IDO 测试包的那台 iPhone。EAS 只读查询发现一台启用的 iPhone；没有新增设备或修改签名。
- 上传清单：`B21-mobile-upload-manifest.json`，611 个移动端文件，11,557,679 字节；封装 ZIP 为 9,708,906 字节。不含服务器源码、凭据、签名文件、缓存或本地测试记录。
- 清单 SHA-256：`ebdd8d1dd8832bbbc761ef7fb92ceef824cc28a3f1376ccf35985360b8bc76aa`。
- ZIP SHA-256：`88fdb88f3afe9b6a041bbadf334561ffa939c4abfdc5e0464025b7d0f86f4329`。
- 源文件与封装输入、EAS 离线复制结果一致；构建入口固定清单及工具完整性，保留现有签名冻结和上传范围检查。

## 已完成校验

- `apps/mobile/scripts/check-config.mjs`：通过。
- `scripts/check-mobile-guardrails.mjs`：通过。
- iOS Hermes 本地导出：通过，921 模块、190 项资源。这里只是 JS 导出证据，不代表 IPA 或真机验收。
- `eas-ios-existing-credentials.test.ts` 与 `eas-android-candidate-build.test.ts`：2 个文件、25 项通过。
- 固定源码离线构建入口检查：通过；`cliExecuted=false`、`uploaded=false`。
- `git diff --check`：通过。

## 服务及交付边界

- 公共商品、市场、首页内容、OIDC 发现以及健康/就绪接口只读请求成功。
- 原版 staging 校验在公开图片 URL 处报 `ERR_INVALID_URL`：该脚本直接解析相对路径，而实际 App 已通过 `normalizePublicAssetUrl` 按 API 来源解析。使用 App 同一解析函数的临时补充检查通过：8 商品、8 详情、5 市场项、4 搜索项、8 首页内容、12 公开图片；匿名账户接口正确返回 401。原检查脚本及已固定上传源码未修改，这些仅为公共只读验收证据。
- 应用内账号密码登录与 AI 生成全流程仍由独立任务开发，尚未合入该固定源码。本包仍使用现有浏览器 OAuth 登录，不应表述为新的账号密码登录与 AI 全流程验收包。
- 尚未进行本轮 iPhone 安装、原生键盘或生成流程验证。

## 云构建状态

- 首次上传执行被自动审批拒绝，命令未执行，没有上传源码或启动本轮云构建。
- 拒绝理由是本轮尚未明确授权把该源码发送到指定 EAS 项目并使用 iOS 构建额度。已向用户展示具体目的地、611 文件 / 约 11.6 MB 的范围，以及已有签名、设备、一次 iOS 构建额度的确认问题。
- 用户随后明确回复“允许上传到该 EAS 项目并构建 IPA”。使用相同固定入口重试，自动审批已允许执行；CLI 已开始处理 iOS 内部分发构建，并将 buildNumber 从 2 增至 3。
- EAS 构建已完成：`3e12f22b-70b8-4e28-9c67-3eb01651fd1b`，`0.1.0 (3)`，`FINISHED`，完成时间 2026-09-10 11:33:59（北京时间）。源压缩包上传完成，签名守卫确认既有 AD_HOC 配置及 1 台登记设备。
- CLI 曾提示指纹附件被 `EAS_CANDIDATE_UPLOAD_TYPE_DENIED` 拒绝：上传守卫只允许源码和清单元数据，没有扩大外发范围。此非关键附件拒绝未阻止 EAS 创建构建；没有重复发起构建。
- IPA 已下载并通过 Windows 静态核查：16,629,593 字节，SHA-256 `50e269988ccd68f2c93e48cd17a403aa5537512fee85ccb8d7a08340729500ef`。包内版本为 `0.1.0 (3)`，标识为 `com.fcztcx.mobile`，最低 iOS 16.4。
- 包内设备名单与 EAS 已登记名单精确相符；嵌入描述文件的 CMS 签名及证书有效期校验通过。Windows 无法替代 Apple 完整签名信任及真机安装验证。
- 已抽取实际 iPhone 启动器图标，将 Apple CgBI 编码解码为仅供查看的 PNG，目视确认是用户最终版 Logo。原生包及项目素材没有因此改动。
- 完成证据：`B21-ios-artifact-completion.json`。
- 安装页面：https://expo.dev/accounts/ido_pp/projects/ai-personalization-mobile/builds/3e12f22b-70b8-4e28-9c67-3eb01651fd1b
