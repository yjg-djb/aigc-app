# DH 本地HTTPS与正式身份启动验收

日期：2026-09-07。本批复用DG固定API镜像，把本地真实身份及API联测接到同一个HTTPS入口；Keycloak从`start-dev`改为`start`，22项实际联测通过。远端资源、公共证书、持久化恢复及当前主App设备仍待验收。

## 小阶段与大规划

| 主App工程候选的小阶段 | 当前状态 |
| --- | --- |
| 干净运行源码 | DF完成；本批仍使用相同提交与244文件归档 |
| 固定Linux API镜像 | DG完成；本批复用同一image ID并在启动时复查244文件/40依赖 |
| 本地HTTPS与正式身份启动 | DH完成：临时证书、同入口路由、正式Keycloak模式、真实会话和API联合验收 |
| 候选部署包收口 | 下一项：仅代理可达的后端网络、持久化与回退配置/本地演练；不复用当前回环夹具直接部署 |
| 实际远端环境 | 容量、端口、费用实测仍受DE只读通道阻断；独立环境尚未创建 |
| 原生准入及双平台主App安装 | 未完成；最早9/8 18:09复核原生候选，当前没有主App Build ID或设备通过记录 |

大规划仍在第1关口9/12可行性检查和第2关口9/18双平台工程候选准备阶段，第2关口风险窗口9/21–25。本批完成本地HTTPS链路，未交付本人双平台安装包。第3关口AI＋实物交易真实闭环及第4关口首发均未验收，开发批次数不折算整体百分比。

## 配置与信任边界

[HTTPS入口](../../scripts/verify-mobile-candidate-tls.mjs)默认只预览，运行命令见[操作说明](../../ops/mobile-candidate/README.md)。客户端、代理与身份入口使用同一个随机`https://127.0.0.1:<port>`来源，API前缀为`/mobile-candidate/app-api`，身份前缀为`/mobile-candidate/auth`。入口只允许本次Realm及静态资源；master、admin、身份健康/指标、根路径与非规范路径返回404，错误Host返回421。严格检查路径，避免编码斜线、点段、双重编码和分号路径混淆。

Node以现有加密实现生成临时EC密钥，由显式提供的已有Python/cryptography运行时通过进程管道签发一天有效、自签且仅包含127.0.0.1 IP SAN的服务器证书。私钥不写文件、环境变量、镜像或日志；证书只进入本次服务与客户端内存，报告只记录指纹和到期时间。不安装系统CA，不设置`NODE_TLS_REJECT_UNAUTHORIZED=0`，不改全局fetch或信任策略。错误信任及错误主机名均真实拒绝，最低TLS1.2，明文连接不能通过HTTPS入口。

代理仅绑定本机回环地址，后端目标由已核验容器的回环端口映射设置；不接受请求指定目标。转发头覆盖为固定HTTPS来源及端口，剥离外来转发/客户端证书/跟踪头与hop-by-hop头；请求/响应体上限1MiB、单次后端传输8秒，无自动跳转或重试。该Node代理是本地候选验收工具，本批没有将它定为远端生产入口或进行远端部署。

Keycloak实际使用`start --import-realm --db=postgres --http-enabled=true --proxy-headers=xforwarded`，完整HTTPS hostname、相对路径、严格hostname和固定后通道配置均明确；可信代理只取本次自有网络实测的私有gateway。实际容器命令/环境以及身份PG中Realm的`ssl_required=all`均核验通过。两个合成消费者、公共client、精确`fcztcx://oauth/callback`、S256 PKCE和`ido-app-api` audience沿用现有合同，密码直授等保持关闭。

固定hostname及代理设置依据[Keycloak hostname文档](https://www.keycloak.org/server/hostname)，正式模式依据[生产配置说明](https://www.keycloak.org/server/configuration-production)。后台和master路径隔离、可信代理与覆盖转发头的要求来自[反向代理说明](https://www.keycloak.org/server/reverseproxy)。本批对本机已有26.7.0固定镜像实测，不据在线文档直接宣布该版本获得远端发布准入。

## 实际发现：Realm SSL不能代替后端隔离

第二轮实测发现：在完整HTTPS hostname配置下，直接向本机身份HTTP后端请求登录页返回200，即使数据库中的Realm配置为`sslRequired=all`。因此撤销了“仅靠Realm SSL就能阻止直连后端”的错误测试假设，最终报告明确保留`directBackendLoginHttpStatus=200`；没有把200描述成拒绝，也没有关闭证书或身份门禁。

本地验收的控制边界为：外部入口是HTTPS，三个已发布后端端口（身份、API、业务PG）各自只绑定127.0.0.1，身份PG不发布端口。可信本机进程仍能访问这些回环端口；专属Docker桥接网络也不是出站防火墙。远端必须配置仅代理可达的后端网络/端口和管理面隔离，Realm SSL及固定hostname不能替代该配置。后端HTTP可达性是下一部署包阶段的已知验收项，`deploymentReady`继续为false。

## 实际验收

| 验收范围 | 本批结果 |
| --- | --- |
| 新增边界测试 | 39项：来源/路径/头部、生产身份配置、容器权限绑定、有界HTTP及不自动跳转 |
| 通用回归 | 根3671、移动890、API合同4与13类检查通过；严格类型通过；0错误、既有46条警告 |
| 固定API镜像 | 复用DG image ID，244文件、40锁定依赖、UID1000与运行版本自检通过 |
| HTTPS真实联测 | 22项通过；包含真实身份与API业务、证书正反向、路由/头部、CORS、93迁移及动态拒绝/恢复 |
| 同入口DC预检 | health/readiness/匿名401/discovery/JWKS共5子项通过；已包含在22项中的1项，不再累加 |
| 旧HTTP容器兼容性 | 13项真实联测通过；无镜像重建 |
| 旧宿主进程兼容性 | 10项真实联测通过；来源绑定本批主工作区源码摘要 |
| 资源与证书 | 成功HTTPS轮4容器＋1网络＋TLS监听清理并复查；失败轮及兼容轮资源另行复查；临时密钥/证书不落盘 |

22项包括4项TLS证书/主机名/协议/明文检查，真实Keycloak发现，正式启动与Realm SSL，私有路由/Host拒绝，伪造转发来源不能改写发现文档，Secure Cookie与后端观察，空库93迁移，API就绪与能力关闭，密码直授拒绝，真实PKCE登录/API验签，跨账号隔离，刷新轮转与旧令牌拒绝，撤销，错误PKCE拒绝，CORS，匿名401，动态账本损坏/恢复，5子项预检，运行前后源码不变。

最终HTTPS报告：`.tmp/mobile-candidate-source/5680408d992c787306e1a03a734a5693/source/.tmp/mobile-candidate/b70f9c07e97e620813e6f62a734126c0/report.json`。监听曾为`https://127.0.0.1:64883`，结束后已关闭。证书指纹为`44:C3:FF:DF:C0:A3:63:04:E5:8D:57:FB:2A:65:34:4C:47:DC:2E:53:42:BC:C8:E1:DC:1B:B3:2E:E3:BA:59:A1`，仅为本次临时运行身份。

API image ID仍为`sha256:1b9ab89182f2bd7f0ae0a5c102d2bb1139cbfb5dd9fe661a859f09c3e722cc37`，源码提交仍为`a3486fced8d32c09f522cfcd7ef83c380cd4cdc3`，源码SHA256仍为`d45de72345e199c27538d8668bdfc7bad944f3975e07a4ebc036a0a0d7a79e78`。b80、schema0093保持；没有安装/升级依赖或重建镜像。完整PG660是DF对同一不可变运行源码的前批证据，本批单元轮仍跳过这660项，没有将其记为DH新跑通过。

最终汇总在`.tmp/verification-6.3-DH/verification-audit.json`，兼容报告为同目录`compatibility-image.json`、`compatibility-host.json`。证书Python助手和所有本批运行文件另记逐文件SHA256，避免既有完整源码摘要不含`.py`导致证据缺口。临时配置文件只含密码占位符，无实际账号凭据。

## 修正记录与剩余关口

本机OpenSSL3.5.7不支持此调用方式从`-`或`/dev/stdin`读取私钥；保留失败诊断后改用现有cryptography50.0.1的内存签发，没有创建临时私钥文件或安装新包。初次严格类型发现动态头部返回类型不完整，已补显式映射类型；静态检查的一处无用初始赋值已修正。

首次完整轮在伪造Host测试处失败：Node把HTTP Host用于TLS服务器名推导。测试传输改为按实际连接IP校验证书，阻止Host污染TLS校验目标；错误主机名专用反例仍真实拒绝，HTTP层的421才得以独立验证。首次失败轮`250b5f787821646fbd9c6af160508bdb`及第二轮`b50f7ae327861296075f3b78b23d4589`报告保留；两轮均在启动API容器前退出，3容器/1网络与TLS监听已清理。最终成功轮在修正后的完整配置上执行。

下一项为候选部署包收口：仅代理可达的后端网络、持久化及回退配置与本地演练；实际远端容量/端口/费用、公共证书及资源创建仍需补证。当前结果不替代系统浏览器、Expo安全存储、双平台主App设备或真实AI/支付/退款验收。旧staging b13/schema0011与原Realm、CB03恢复门禁均保持原状态；InternalRelease未开放，自动化保持删除。
