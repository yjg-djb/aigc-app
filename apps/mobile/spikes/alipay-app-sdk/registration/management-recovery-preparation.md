# 支付宝独立登录登记：现场检查与本机恢复演练

2026-09-11。本轮恢复了固定主机公钥校验下的 SSH 连接，完成服务器只读检查与本机合成数据演练。**没有停止、重启或修改测试服务器，Release 登录客户端仍未登记。本文不是停服操作手册或维护批准。**

## 现场结论

- 精确测试 host `ido-staging-app-01` 已通过既有 SSH 身份和固定服务器公钥连接；不需要用户继续修改 SSH 安全组或公钥来源。
- 20:10–20:14 CST 只读结果：当前六个部署角色运行中、独立签名服务 active，supervisor ready、pending=null，当前公开 manifest 与 `0119_display_try_on_candidate` 一致。部署进度 opened revision53 与 supervisor 状态 revision973 是两个不同计数。
- 精确候选 realm 存在，`ido-alipay-spike-release` 及 development client 均不存在。未发现 master 账号、候选 realm 服务账号或直接管理角色映射；用户也没有已知管理员入口。数量检查不等同于穷尽全部有效授权或管理代理，因此不能声称已取得管理权限。
- 协作任务确认没有安排新的手机验收或环境切换；这不证明用户当前没有操作，也不构成现场互斥锁。
- 已核对现行 systemd 的统一启动与恢复入口。不能单独停止 identity 容器，否则会与监督器冲突；完整维护应明确对共享 API、AI/Agent、登录及相关 worker 的影响。

## 同版 Keycloak 本机演练

脚本：`ops/mobile-candidate/rehearse-alipay-keycloak-local.py`。无参数仅预览；显式 `--run-local-synthetic` 才在本机 Windows Docker 中创建随机命名并带所有权标签的临时容器和网络。数据库不发布端口，Keycloak 仅绑定 `127.0.0.1`；使用合成 realm/用户，不读取服务器备份、商户密钥或 EAS 凭据。

演练使用与现场相同的 Keycloak 26.7.0 / PostgreSQL 16 镜像 ID，验证：

1. 已有 master realm 且没有管理员时，停止本机 Keycloak 后执行官方 `bootstrap-admin service`。
2. 临时口令通过原始 UTF-8 stdin 注入进程环境，不进入 Docker Config.Env、命令参数或输出；Windows 文本管道会转换换行，不能将文本模式直接用于此秘密通道。
3. 重启后通过管理 API 创建唯一、默认禁用的 Release client，再启用并读回；原有合成用户 ID 和主 client 关键字段摘要保持一致。
4. 完整公开导出通过现有精确配置校验；没有删除未知属性后伪装通过。
5. 立即删除临时管理 client，确认服务账号移除、无法获取新令牌，已有管理令牌请求返回401。该401是本次实测，不推断所有部署都会即时失效。
6. 按精确所有权标签删除本次容器和网络，清理结果为全部成功。

见 [同版演练回执](keycloak-local-rehearsal-review.json)。该演练使用隔离数据库的 trust 认证；它没有演练服务器的加密凭据注入、完整 supervisor 停启、备份恢复、业务排空或真机登录。演练秒数不能用作线上停机时间承诺。

演练发现 Keycloak 为没有 backchannel URL 的新 client 自动增加两个退出属性；已逐项对照该版 [官方默认实现](https://github.com/keycloak/keycloak/blob/26.7.0/services/src/main/java/org/keycloak/protocol/oidc/OIDCLoginProtocolFactory.java#L545)，校验器仅接受精确默认值。8项登记回归、相关 ESLint 和两个移动端守卫脚本通过；未新增 SDK 或改变默认禁用的注册草案。

## 公开服务预检的源码版本

旧工作区预检仍使用只支持0093/0102的兼容表，对当前0119返回 `SCHEMA_NOT_VERIFIED`。该结果保留为旧检查输入不兼容，不能说原命令通过。

随后从已审核共享提交 `05582f80e0e60cde09dc7d303db281baa1ea48f1` 提取 readiness repository、types、runtime compatibility、API error 四个原始 Git blob，复用相同支付预检逻辑，仅调整本机模块导入地址。没有修改验证规则或自动接受服务器最新 schema。20:38 CST API health、ready、匿名账户401、Discovery/JWKS均通过，见 [公开预检回执](staging-public-readiness-20260911.json) 和 [检查源码摘要](staging-public-readiness-source.json)。完整本机检查输入位于 `.tmp/alipay-preflight-shared-05582f80/`。

支付/退款通用配置布尔值为 true 只证明服务端报告配置状态，不证明具体支付宝路由、商户权限、签名器交易链路或实际支付。`clientRegistrationVerified`、`alipayRuntimeVerified`、`paymentAuthorized`、`productionEligible` 均保持 false。

## 服务器执行前仍需补齐

- 当前 supervisor 下的可执行维护包、实际互斥与受理排空控制，以及尚未停服就失败时恢复原入口状态的分支。
- 服务器内受限身份库备份与隔离恢复验证、现有加密秘密通道的受控管理注入；不回灌旧 AI/业务数据库。
- 同版完整停止/恢复演练及据此确定的影响时间、实际执行人与异常接管人。
- 用户对该具体维护窗口的批准；之后才通过受控管理 API 增加精确 client，并立即撤销临时管理权限。
- 实际 realm 的浏览器流程、scope、签名与 API 账号映射核验；生成最终 Release 源码输入并取得那一次 IPA 构建许可，随后真机验收。

当前本机实验成功不能替代这些执行条件，不下发裸 `docker stop` 或 `bootstrap-admin` 命令，也不要求用户先停服务器等待准备。

## 21:11 CST 增量：密码认证与加密恢复

已保留上一次免密码隔离演练回执。本轮扩展同一脚本，新增 [密码认证与备份恢复回执](keycloak-authenticated-backup-rehearsal-review.json)：

- 新建合成 PostgreSQL 数据库，TCP 显式使用 SCRAM 密码认证；无密码 TCP 查询被拒绝。密码只走二进制 stdin，Docker 配置不包含密码，容器日志关闭。
- 停止本机 Keycloak 后执行完整 custom-format `pg_dump`。身份库使用独立 AES-256-GCM 信封，绑定部署 ID 和身份库用途；不会接受 AI/业务库备份信封。解密认证完成前不输出明文，备份和密钥仅在进程内存中使用。
- 在无网络、无共享卷的全新 tmpfs 数据库执行 `pg_restore --single-transaction --exit-on-error`，比较全部100张公开 schema 表的数据摘要，以及列类型/顺序/默认值、约束、所有者、ACL和序列。逻辑恢复会去掉历史删除列的物理槽位空洞，因此按存活列的相对顺序比较，未忽略列类型或默认值差异。
- 新的 `keycloak-maintenance-start.sh` 仅接受固定格式的临时 client 名称、两个64位十六进制密码和输入结束。多余字节、CRLF、错误长度和额外空行均在启动 Keycloak 前被拒绝。该脚本自身不承担现场锁定、停止所有节点或维护授权，不能单独用于服务器。
- 在密码认证下再次完成临时管理恢复、精确单 client 创建/读回和立即撤销；新令牌获取被拒绝，旧令牌管理请求实测401。合成原用户和主 client 保持，专属临时容器/网络全部清理。

加密模块的4项测试覆盖随机 nonce、逐字节篡改、错误密钥、截断及 CLI 失败时零明文输出。当前仍未读取服务器身份库备份或解密其凭据存储；备份角色环境由合成本机预置，不构成服务器全局角色/密码/ACL灾难恢复验收。62.8秒是本机演练时间，不是共享环境停机承诺。

21:06 CST [服务器只读登录配置记录](staging-realm-public-review-20260911.json) 确认 realm 启用、browser 流程及 basic/profile/email scopes 存在，两个支付 client 仍不存在。只采集流程/执行信息和映射器名称、配置键；没有取配置值或用户数据，因此尚不构成有效 Token、账户映射或真机登录验收。

协调核实的重要限制：现有业务受理门禁关闭后仍允许全部 identity 请求，不能据此认定登录/刷新停止写入。真实维护的身份备份应放在统一停服并确认所有身份节点退出后；停服前可以只读核对身份库，但不能把当时的快照当作最终静止备份。若使用额外身份门禁，必须另有审核和验证，不能临时修改现有门禁或执行旧 AI 操作器的 apply/recover。当前仍缺完整共享生命周期执行包及具体维护窗口。

## 增量：隔离管理工具与维护故障分支

新增 `keycloak-private-server-start.sh` 和 `keycloak-private-registration.mjs`。临时管理服务只监听自己网络命名空间的 `127.0.0.1`，不发布宿主机端口；Node 管理工具加入该命名空间。只读挂载包含三个指定公开模块的新目录，不挂载完整仓库、商户密钥或环境文件。数据库密码和临时管理口令均经 stdin 输入，管理 HTTP 请求拒绝重定向，具有超时和响应大小限制。

登记工具只处理 `ido-alipay-spike-release`：先确认不存在，创建禁用客户端，完整校验后启用，再次读回。若确认创建后的启用或校验失败，只删除本次确认的客户端 ID；如果创建响应丢失，按精确名称读回，既不重复创建，也不猜测所有权后删除。所有路径都尝试撤销临时管理客户端，确认不能取得新令牌且旧令牌不能访问管理 API。未知创建或撤权状态保留接管要求，不输出成功。

`identity-maintenance-flow.py` 是顺序控制库，**还不是可在服务器直接执行的维护命令**。其14项故障测试覆盖：备份前停止全部运行节点、恢复原入口状态、保持原先关闭的入口、锁丢失、停止结果不明、登记不明、撤权失败、临时写入容器未退出、原身份数据保护检查失败，以及恢复失败时清除先前的成功标记。实际适配器仍必须提供现行互斥锁、持久化阶段记录、密码通道、精确资源所有权核验和当前 systemd 生命周期；不能用这些模拟测试替代服务器完整停启验证。

21:38 CST [现行运行时只读入场回执](staging-maintenance-runtime-review.json) 通过固定 v3 操作器及其完整摘要链验证了当前0119运行时、服务健康、队列规则、历史额度审计、身份镜像和卷绑定。progress revision53 / supervisor revision973 保持一致。没有实例化维护锁、解密真实凭据、关闭入口或停止服务。回执只证明采集时状态，不替代执行时锁内检查和支付工作排空检查。

最终隔离管理和合成登录结果见 [本机演练回执](keycloak-private-management-rehearsal-review.json)。历史演练回执保留原始源码摘要，不改写为新脚本已通过。所有回执均不构成真实服务器客户端登记、真机登录或支付宝交易验收。

22:04 CST 最终演练还通过了真实无头 Chromium 的合成用户登录：S256 授权码交换、回调 state、Access/ID Token RSA 签名、issuer/subject/audience、ID Token nonce 和授权码重放拒绝均通过。测试捕获服务端原始回调响应后阻止拉起外部 App，因此没有把桌面浏览器测试当成 iOS 深链验收。浏览器请求只允许该次固定回环 origin，使用全新浏览器上下文，不读取用户浏览器配置；没有调整服务器安全 Cookie 设置或使用密码授权模式。

缺少 PKCE challenge 的错误通过注册回调返回 `invalid_request`，按 [RFC 7636 §4.4.1](https://www.rfc-editor.org/rfc/rfc7636.html#section-4.4.1) 校验错误、state 与无授权码，不能只把 HTTP400 当作唯一正确结果。原 Python CookieJar 不回传该回环上下文的安全 Cookie，故使用真实 Chromium，而不是放宽 Cookie 安全检查。最终整轮演练87秒，仅为本机合成数据耗时；临时 Docker 容器和网络已全部移除。

36项相关测试、两个移动端守卫及三个新 JavaScript 文件的 ESLint 已通过。守卫仍提示既有 `mobileOidcAdapter.ts` 512行超过职责检查阈值，该文件本轮未修改。pnpm 自动使用了与仓库不匹配的11.19.0，故未依赖该失败命令作为成功证据；验证改为直接调用已安装工具，没有升级依赖。最终文件摘要与各项证据边界见 [组件交付记录](management-components-review.json)。

交付状态：公开的管理工具、故障分支控制库和现行运行时只读检查已实现；**共享服务器维护适配器、可恢复执行入口、实际维护窗口仍未完成**。不据此批准或触发 EAS 构建，不将旧管理口令带入手机包；后续应先完成现场客户端登记及权威账户验证，再绑定最终 Release 输入并单独进行真机支付验收。
