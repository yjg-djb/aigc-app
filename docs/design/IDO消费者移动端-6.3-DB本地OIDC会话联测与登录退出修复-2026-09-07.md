# 6.3-DB 本地OIDC会话联测与登录退出修复

日期：2026-09-07。接续DA隔离JWT与合成业务数据，执行当前正式移动适配器、已安装Expo Auth Session 57.0.6和本地有状态协议服务，完成登录/刷新/退出/换号的本地联测，并修复两个实际缺陷。

## 两个已复现并修复的问题

| 场景 | 修改前 | 修改后 |
| --- | --- | --- |
| 授权码交换成功后的凭据写入 | 当前SDK默认state长10字符，被直接用作会话标识；存储要求16–512字符，因此抛出CREDENTIAL_WRITE_FAILED | SDK继续校验原state防止回调串线；本地记录使用`oidc-session:`命名空间加原state，满足已有记录契约；刷新保留同一绑定，换号生成不同绑定 |
| 撤销接口返回HTTP 503 | SDK `RevokeTokenRequest.performAsync()`只等待请求解析后就返回true，App据此清除凭据并报告成功 | 专用统一网络请求仅接受HTTP 200，503等结果抛错，适配器保留会话供重试；成功后才清除凭据 |

两处失败均由实际安装的SDK实现复现，初始红色用例日志分别为`.tmp/verification-6.3-DB/oidc-initial.log`及`oidc-lifecycle-initial.log`。没有更换SDK、复制改写第三方实现、修改安全存储最小长度或将失败转成成功。

## Discovery与撤销边界

Discovery新增正文issuer精确匹配、Authorization Code及PKCE S256能力检查；各端点继续要求配置issuer下的HTTPS地址，拒绝凭据与片段。错误声明在打开浏览器或写入凭据之前失败。

新增`src/platform/network/oidcRevocation.ts`承担公开客户端的专用撤销请求，不使用App业务API的Authorization注入、401刷新和自动重放。仅发送client_id、token和refresh_token类型提示，保留8秒硬截止、取消信号、禁止重定向请求选项与返回地址检查。原始令牌/正文不进入错误、日志或页面。

撤销成功以HTTP 200为准，响应正文必须忽略，因此不读取或缓存正文，并取消后续正文传输；这也避免依赖原生fetch的ReadableStream/TextDecoder能力。已无效的令牌也允许返回200。503不能当作成功，保留本地会话并等待显式重试。这一语义来自[RFC 7009第2.2节及错误响应](https://www.rfc-editor.org/rfc/rfc7009.html#section-2.2)。

初稿曾对200正文额外解析；对照规范后已移除该非标准要求，改为严格检查状态并忽略正文。18项根测试覆盖200任意正文/无流接口、不等待正文、204/302/400/503拒绝、输入地址、超时和被报告的重定向。未记录、展示或使用响应正文中的敏感数据。

## 22项SDK联测的证据范围

测试入口`apps/mobile/scripts/oidc-adapter-candidate-entry.test.mjs`确认实际安装版本为57.0.6，并启动独立Node测试进程。正常移动合同新增一个汇总用例，要求子进程22项全部通过、无失败或跳过。子进程结束后，模块加载钩子、环境变量、浏览器替身和网络路由不影响其他合同。

真实执行部分：正式`mobileOidcAdapter.ts`、凭据记录/并发协调器、统一App API客户端，以及安装包中的AuthRequest、PKCE、Discovery、授权码交换、刷新和TokenError实现。代码不重新实现客户端PKCE或将SDK交换结果固定为成功。

测试边界：系统浏览器、原生随机/摘要桥、安全存储后端和native redirect构造使用明确替身。密码学随机/摘要由Node crypto执行，协议服务独立计算S256并验证code verifier。测试身份、授权码、access/refresh/id token均为内存中的合成值，不连接实际身份库。逻辑HTTPS issuer由测试路由映射到本机HTTP监听，响应地址相应映射回逻辑地址；没有真实TLS握手、OS浏览器或Keychain/Keystore证据。

| 联测组 | 已验证行为 |
| --- | --- |
| 登录与回调 | 当前SDK完整PKCE/授权码流程可保存；错误state不交换；取消换号保留旧会话；挑战值被改写时服务端拒绝 |
| Discovery | issuer缺失/不匹配、缺少code/S256、跨域/HTTP/片段端点拒绝，共7项 |
| 刷新与重放 | 3个真实本地HTTP 401只触发一次刷新，重放归属同一绑定；旧refresh token轮换后无效 |
| 刷新失败 | invalid_grant仅清理对应会话；暂时不可用保留凭据 |
| 退出 | 浏览器完成且撤销200后清理；取消时不撤销；撤销503保留会话 |
| 换号与并发 | 切到B后旧A绑定被拒绝；待完成刷新先结束，旧观察者收到superseded，随后B不会被旧结果覆盖 |
| 原生失败边界 | 存储写入失败不留半份会话；存储不可用时不打开浏览器 |

协议服务验证单次授权码消耗、S256、client/redirect参数及refresh轮换；它只是测试夹具，不是可部署OIDC服务，也不证明正式issuer的会话策略。DA的服务端JWT/数据库业务证据和本批SDK会话证据分别记录，不拼接成一份不存在的“主App→真实身份→真实API→真机”验收。

## 运行与清理

```powershell
node --test apps/mobile/scripts/oidc-adapter-candidate-entry.test.mjs
node --test apps/mobile/scripts/mobile-contracts.test.mjs
```

前者运行22项SDK子用例，后者运行全部移动合同并包含此前者。没有安装依赖。协议服务只绑定127.0.0.1随机端口，测试退出时关闭监听/连接并清空本地替身存储，子进程有25秒上限。只保留用例结果，不输出协议请求query/body、Authorization、token或verifier。

初始HEAD为`64d738171d96b3f7be0eef6813dc70d72c0df41d`。初轮完整检查遇到测试fetch重载和Response替身类型问题，已使用精确网络端口类型与真实Response对象解决；响应URL测试路由已补齐逻辑地址映射。初轮日志保留在`.tmp/verification-6.3-DB/initial/`，不作为最终证据。最终源码冻结后重跑完整检查与固定PG；运行期间不读取正在更新的PG报告。

## 大规划与下一阶段

主App工程候选已从“仅JWT/API数据联测”推进到“正式会话适配器和已安装SDK的本地协议联测通过”。源码/用例准备、本地API空库、隔离JWT/合成订单、OIDC会话本地验证均已有证据；当前主App构建/安装与实际身份/HTTPS环境尚未验收。

下一项：工程候选HTTPS与真实身份环境预检及接入准备，明确候选issuer/API目标、证书与注册参数、授权码/刷新/退出的实际环境证据。继续使用`ido-mobile`、`ido-app-api`、`fcztcx://oauth/callback`和S256；本批测试域名及逻辑路由不可放入正式配置。设备阶段须确认原生fetch取消/重定向语义、系统浏览器回跳、凭据存储和前后台/重启流程；本地替身不能替代。

9/12可行性与9/18工程候选仍是条件目标；最早9/8 18:09的原生候选复核窗口保持。没有执行旧staging脚本、修改现有Realm、部署远端、生成当前主App构建或开放真实AI/支付/退款。

## 最终验证

专项严格类型及13项完整检查通过：根3519项、移动890项、API4项；类型、架构、运行时锁、规约、配置、构建及预算通过，lint为0错误/46项既有警告。固定16套660项隔离PG通过，无失败或跳过。

PG报告 `.tmp/postgres-verification/3aa6e0f4-9e36-4ec0-9b32-3385fa860f79/report.json`，源码SHA256 `38af8e0848e5c7d0f13dc0852fc2abb7d7ffe1b4dfd2920e5ca9d3ca18cab19b`；专属临时容器 `a85e106d75fec9f951d90ee3c70632df320efb890ea72bf3f2ef2faf6593fc43` 已移除并确认不存在，deploymentReady=false。提交后 `.tmp/verification-6.3-DB/audit.json` 核对105个开发批次、最终源码与PG一致及原始50WIP/固定引用/依赖/原生配置。

原始18 modified＋32 untracked、固定引用、依赖/lockfile及原生配置保持。主API仍b80、主schema仍0093；CB03 `RECOVERY_RPO_RTO_NOT_ACCEPTED`未放行，真实AI/支付/退款/InternalRelease仍关闭，自动化保持删除。
