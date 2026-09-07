# 独立候选包与真实Keycloak装配

日期：2026-09-07。DD交付可运行的本地候选装配包、真实Keycloak到当前API的会话验收与按归属清理。独立远端环境、HTTPS及当前主App设备验收没有在本批完成。

## 本批交付

入口与使用说明见[候选包README](../../ops/mobile-candidate/README.md)。默认只输出预览，`--run`才创建本地专属资源；无需复用旧staging密码或Realm，也不需要安装/升级镜像。

| 装配部分 | 本批结果 |
| --- | --- |
| 当前API | 宿主机独立Node进程，只监听127.0.0.1；复用现有移动HTTP客户端及readiness合同 |
| 业务数据库 | 独立PG16空库，完整核对93条迁移ID/checksum；b80/schema0093 |
| 身份数据库 | 另一独立PG16容器，与业务数据库分离；不发布宿主机端口 |
| 身份服务 | 实际Keycloak 26.7.0容器与本次随机Realm；不是DA JWT发行器或DB合成协议fixture |
| 客户端与用户 | `ido-mobile`公共客户端、S256、精确回调与API audience；两个随机密码的合成消费者，密码直授关闭 |
| 生命周期 | 随机项目/标签、固定本机镜像、专属网络/回环随机端口；结束后核对归属并清理容器/网络 |
| 证据 | 提交基线＋工作区源码SHA256＋dirty标记、10项真实集成验收、容器/网络ID和清理结果；实际密码及令牌不入报告 |

镜像复用本机既有内容：PostgreSQL `sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94`，Keycloak `sha256:26939e1318d6f008fc2ee6e10cec1cf8f1ba8a21846c1bc81b91ed0506bc2a7a`。启动前必须image inspect匹配，Compose pull_policy=never，未执行pull/build。该版本不是本批重新选择的升级版本或发布准入结论。

Realm启动导入按[Keycloak官方导入规则](https://www.keycloak.org/server/importExport)使用独立文件与目录，沿用[官方容器启动方式](https://www.keycloak.org/server/containers)。本机使用start-dev和HTTP，导入的sslRequired=none仅为本次回环环境，禁止把本地模板直接作为远端正式配置。

## 真实集成验收

10项检查按顺序执行，任何异常均阻塞结果：

1. 实际Keycloak启动并返回精确issuer的Discovery。
2. 当前API在业务空库安装精确93迁移，无0094–0101。
3. protected-core readiness通过，AI readiness仍阻塞，真实AI/支付/退款保持关闭。
4. 同一公共客户端拒绝password grant。
5. 两个合成账号分别经过真实授权页、密码表单、授权码＋S256交换，令牌由当前API经实际JWKS验签后取得账户资料；数据库确认两个独立profile。
6. A通过当前API创建合成地址，B访问A的地址被404拒绝。
7. 刷新成功并轮转令牌，新访问令牌可读当前API，旧刷新令牌再使用被400拒绝。
8. 独立新会话的刷新令牌撤销成功，撤销后刷新被400拒绝。不宣称已签发访问令牌立即失效。
9. 错误PKCE verifier交换真实授权码被400拒绝。
10. 结束时源码SHA/提交基线未变化；随后自有API停止、两个PG和Keycloak容器及专属网络清理并复核不存在。

这是实际Keycloak/PG/API之间的本地集成证据。授权页由受限HTTP表单驱动器操作，未使用系统浏览器或当前Expo SDK。因此`tlsVerified=false`、`mobileSdkVerified=false`、`deviceVerified=false`、`deploymentReady=false`均保持明确，不能将本次与DB本地SDK协议测试相加就宣称主App真机已通过。

首次调试发现并修正三项验收工具问题：隔离子进程缺少Docker Desktop插件查找所需的系统路径变量；Docker Desktop internal网络返回空的回环端口映射，改为专属bridge并维持127.0.0.1发布；验收误以为AccountCenter.profile公开id，已改用正式类型及数据库独立profile核验。失败尝试均报告阻塞并确认清理，没有改动旧staging。

新增30项单元/CLI边界验证；与既有14项本地运行时用例合计44项专项通过。覆盖包预览、无远端/调用者目标入口、固定镜像与独立数据库、公共client/PKCE、同issuer表单限制、资源归属不符时拒绝清理、严格Keycloak本地配置和既有环境变量隔离。专项严格类型通过。

## 包的边界与下一项

本批生成的是本地可运行装配包，不是干净API镜像或远端部署归档。当前50项WIP保留，报告带`workingTreeDirty=true`和完整源码摘要；提交SHA只是基线，不能掩盖未提交输入。未来制作远端制品必须从审定干净提交导出，需要纳入的WIP单独审查，不能直接上传当前工作树。

下一项推进“远端候选资源只读盘点与精确部署方案”：核对已有部署配置能确认的主机/访问归属、独立数据库与身份服务位置、候选HTTPS命名/证书和实际资源余量；将可审定的制品、资源增量/费用和创建/回退步骤形成具体方案后，再处理远端创建。信息缺失时列出具体缺口，不虚填域名可用、资源充足或0费用。

| 主App工程候选小阶段 | 状态 |
| --- | --- |
| 本地业务与SDK会话 | CZ/DA/DB已通过 |
| 公开HTTPS预检 | DC已完成；旧环境仍b13/schema0011，与当前目标不兼容 |
| 独立本地真实身份装配 | DD本批完成，10项真实Keycloak/API检查 |
| 远端候选资源及部署方案 | 下一项，只读盘点与具体方案先行 |
| 候选HTTPS＋真实设备会话 | 未完成；不拿本机HTTP或旧环境TLS替代 |
| 原生准入、当前主App构建/安装 | 未完成；9/8 18:09原生候选只读复核窗口不变 |

大规划仍在9/12可行性检查与9/18本人双平台工程候选准备阶段（风险9/21–25）。AI＋实物交易和首发上线关口未因本地装配通过而完成。旧staging及Realm未修改，CB03恢复门禁、真实AI/付款/退款与InternalRelease仍关闭，自动化保持删除。

## 最终证据

首轮lint要求包装Docker异常时保留cause，已修复且对外仍只报告受限错误码。同期PG回归以`SOURCE_CHANGED_DURING_RUN`拒绝将中途变更源码认作通过，容器已清理；最终13项检查、真实候选与PG均在修复后重跑，以下只引用最终一致源码证据。

最终真实候选报告 `.tmp/mobile-candidate/c63ec0640b7a224bf106a020457bbfc8/report.json`：10项全部通过，源码SHA256 `0fa46bb928657fc88c1b58b1be210c2144fdf838dc29a29b6792f4675260481a`与最终PG相同。3个自有容器与1个自有网络已确认清理，报告保留精确资源ID；本地实际身份/API验收不代替TLS、SDK或设备。最终审计另写`.tmp/verification-6.3-DD/candidate-audit.json`，复查资源不存在及证据一致。

专项严格类型及13项完整检查通过：根3592项、移动890项、API4项；类型、架构、运行时锁、规约、配置、构建及预算通过，lint为0错误/46项既有警告。固定16套660项隔离PG通过，无失败或跳过。

PG报告 `.tmp/postgres-verification/0fa4754b-d72e-4c86-ae22-9218c900f71c/report.json`，源码SHA256 `0fa46bb928657fc88c1b58b1be210c2144fdf838dc29a29b6792f4675260481a`；专属临时容器 `711f43c36cd468e6438ad6bda2da7b5953efda4aad01aec41e78f0215c2268bd` 已移除并确认不存在，deploymentReady=false。提交后 `.tmp/verification-6.3-DD/audit.json` 核对107个开发批次、最终源码与PG一致及原始50WIP/固定引用/依赖/原生配置。
