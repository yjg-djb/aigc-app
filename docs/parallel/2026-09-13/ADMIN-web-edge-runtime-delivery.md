# 独立管理端网页、代理与 v3 候选接线

## 本次完成

- 专用管理网页入口 `management.html` / `src/management.tsx`，只打包管理页面；构建固定 `/manage/` 资源前缀、staging 模式及真实候选 API 基址。构建时隔离既有 VITE 环境和 `.env`，不复制 APP public 素材，不包含手机安装包。
- 两个独立 realm 的公开配置绑定同一测试域名。代理只增加 `ido-store`、`ido-platform`；保留现有 APP、Agent、图片响应预算、登录图片验证和维护流量开关。admin/master 等管理路径仍不公开。
- 网页包逐文件校验，边缘脚本固定网页清单 SHA。只服务 `/manage` 下管理页面和列出的资源；资源缺失返回 404，不能把 HTML 当作缺失 JS；隐藏文件和包清单不可通过网页读取。
- `ido-platform-admin` 为用户选定的首个平台登录名。仅记录开通意图，尚未在真实 IdP 创建。真实临时 Keycloak 测试证明：不提供虚假邮箱或 emailVerified 标记，也可以完成 OTP 绑定、首次改密并获得 AAL2 管理令牌。测试采用合成密码、合成账户和本地 HTTP，不证明线上首次开通已完成。
- 当前 v3 的纯配置派生器只增加管理 API 开关/身份变量、两个 realm 只读挂载、网页只读挂载，以及 API/edge 对应文件。反向校验确认 APP realm、数据库卷、Agent、AI 配额和支付挂载保持原配置；拒绝来源文件变化、混用 issuer、公开包导入用户或篡改网页。

## 真实服务器基线

2026-09-13 20:55–21:17 CST，SSH 只读核验：global progress revision 197 / opened，六容器运行正常。global progress 的根 manifest `42621ca16cab90f42dffc209cb01f3891f897e74ae89ef5181086d37e8572269` **不是当前 v3 runtime manifest**。

本地既有交付包与服务器 41 个受清单管理的文件逐文件摘要匹配，未回传服务器配置内容：

- runtime：`/srv/ido-mobile-candidate-v1/alipay-ai-flow-20260913-v3`
- runtime manifest：`b8148f0fdb62c2266cf5c2f900fd9e2a6d5f6bfd1f3a0e6189fbcf351cc1193a`
- installer：`79552e02d1bb3402fde45028ca3c10669634d4f611f66a68615cc63e7fb5dc6a`
- template：`23015759088d4091e3be5c21454e405cfb4a60aeae80dfe1904da043ef38912f`
- current control：`/srv/ido-mobile-candidate-v1/api-result-recovery-20260913-v1`
- control delivery：`7aa3b223f821413cff768a1e7768ecd653e3a71b9deda61899d3035ea96b7112`

用 Git `77dca4f0c` 重建旧 edge，字节数 9089、SHA `b64bf3e5fcc2c235345c4741f335e500836d5699438afe58cc9e7c248bb5e1f3` 与服务器一致。先前请求读取完整代理配置被自动审批拒绝；随后仅检查固定路径存在性、文件名和摘要的更小检查获准并完成，无需放宽披露范围。

## 已生成候选

目录位于忽略的 `.tmp/management-check/`：

- Web：`web-2be0b42c5`，36 个构建文件，清单 SHA `96f021fe4ffdc0a4343dfd06aa51e47b968c42a84fdc391999121ef8c085c1c8`。
- Edge：`edge-2be0b42c5`，12519 字节，SHA `8aa0f3413d33310dd0657f97a17b6d2d03397f304ca17807668ef512f66ba3d5`。
- Identity：`identity-2be0b42c5`，两个无用户/凭据的 realm、公开 API/Web 配置和接线说明。
- API：沿用已验证 `18d9f6852b599e57820dc44dcb0836362f8d1442` 镜像 `sha256:09ee3f55bd2a3a4b4381159afee0a866670f3559a9a21e2fd7300ce72845947a`；导出 `management-api-18d9.tar.gz`，83608757 字节，SHA `8d67f66c3beadfd47505dca7a83cb5b4f0151ccd14662c7715744a75f2597275`。
- Runtime：`runtime-management-v1`，82 个文件，目标 `/srv/ido-mobile-candidate-v1/management-20260913-v1`；清单 SHA `393c8b6bb97fe35b7e2162d6efcfa83f4cbfafe9540f37f230bccb9a90a7d9ff`，installer SHA `60f308499071434a3556105c20cfa20f52fedefb07b76b013abb47a6ddf7882c`。渲染后的 plan 为 24566 字节、14 个 release 文件，未超既有大小限制。

## 验证与边界

65 项路由/TLS/身份配置回归通过；4 项实际 v3 交付派生检查通过；实际构建 edge + Web 在原固定 Linux Node 镜像中通过 HTTPS 验收。容器使用 network=none、只读挂载、非 root、无额外能力、128 MiB 内存；临时证书从内存输入，客户端严格校验证书。内部后端为合成 HTTP，验证了三 realm 代理、真实 JS/CSS 资源、Host 拒绝、隐藏文件拒绝、维护期写入 503、APP/Agent 健康路由。

专用网页构建和体积门禁、受影响 ESLint、构建配置 TypeScript、409 个服务模块架构检查通过。首次用户名管理员在临时 Keycloak 中完成改密和 OTP 的新增用例通过；此前已有完整三域令牌隔离测试证据，本次不重复计入新增用例数。

**候选接线不等于线上切换完成。** 当前派生器没有取得服务器维护租约、不备份或修改真实数据库、不导入真实 realm、不创建管理用户、不更改 systemd、不启动服务。继承的 `deploy.py` 主入口继续拒绝执行旧安装流程。

下一实际激活须由绑定此基线的管理切换器完成：全局维护租约和队列检查 → 关闭写入口并停止原受管服务 → 双库加密备份及恢复验证 → 明确应用 0122/0123 → 独立目录与首次账号开通 → supervisor 状态/单元切换 → HTTPS 三域与 APP 业务验收 → 开放流量。旧 0121 镜像不兼容 0123 完整账本，故回退不能只换镜像；必须在写入口保持关闭时按已验证备份恢复对应数据库。

## 上传批准前记录

代码已提交为 `2be0b42c5` 和 `521ccf264`。随后追加的原登录/OTP 表单解析回归 27 项通过，连同本轮先前的 65 项，共 92 项相关 Vitest 检查；首次用户改密+OTP 用例仍为独立计数。

本地上传文件已生成：

- `.tmp/management-check/management-public-candidate.zip`：89 个公开文件，3463422 字节，SHA `60ca3c89906d4769c30654556e06285c780d5bceaae39c97de2fe4020b6b8ffb`。
- `.tmp/management-check/management-api-18d9.tar.gz`：83608757 字节，摘要见上节。
- `.tmp/management-check/management-delivery.json`：以上文件摘要及 `deploymentReady=false`、`switchOperatorIncluded=false`；首个平台账号开通意图在 ZIP 内 `FIRST_PLATFORM_ACCOUNT.json`，不含密码或真实已创建账号声明。

测试机 `47.115.73.81` 已成功新建仅本次使用的 `/home/ecs-user/ido-management-candidate-20260913-521ccf264`，其中只写入 `upload-purpose.json` 标记。随后 SCP 上传调用在执行前被自动审批拒绝：认为已有用户授权未明确覆盖将这些内部候选文件及镜像传到该目的地。**三个交付文件尚未上传**，没有换通道重试。

继续此上传需要用户明确确认约 87 MB 的候选包/API 镜像可上传至上述阿里云测试机的独立待发布目录。本次确认仅解决文件传输授权，不把候选配置变成已完成线上切换的证据。当前线上服务、数据库、真实账号均未修改，也未构建手机安装包。

## 最新状态：用户允许后上传完成

用户在明确列出约 87 MB 候选包/API 镜像、测试机 `47.115.73.81` 和独立待发布目录的确认问题后回复“允许”。重新只读核对目录所有者、权限和目标文件不存在，再通过已固定 known_hosts 的 SCP 上传三个文件成功，未覆盖既有文件。

2026-09-13 21:37:12 CST，服务器端只读检查确认：

- 三个文件的完整 SHA256 均与本地清单匹配；`management-delivery.json` 为 675 字节，SHA `5f2c6084a0db4e4e3316dc22941b9b10908df4b7c603f7239acfa90b980cefdc`。
- ZIP 内 89 个条目均在预期路径集合内；80 个受 runtime manifest 管理的文件及 manifest、installer 校验通过。
- 首个平台账号计划仍为独立 `ido-platform` 下的 `ido-platform-admin`；真实账号尚未创建。
- 本次只完成文件传输和校验，没有解压候选包、加载 Docker 镜像、执行安装脚本或切换服务。当前仍为待发布候选，线上激活所需的管理切换器和双库备份流程尚待完成。

服务器目录仍为 `/home/ecs-user/ido-management-candidate-20260913-521ccf264`。本地原始回执保存在忽略目录 `.tmp/management-check/upload-verified-receipt.json`。先前上传审批阻断已由本次明确授权及成功上传解决。
