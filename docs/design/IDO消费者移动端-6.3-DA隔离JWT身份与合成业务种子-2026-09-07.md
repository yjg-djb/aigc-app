# 6.3-DA 隔离JWT身份与合成业务种子

日期：2026-09-07。接续CZ本地API/空库装配，完成隔离JWT验签、合成商品库存、A/B账号隔离和待支付订单的真实HTTP联测。

## 本次交付与边界

`scripts/local-candidate-identity.ts`提供短时本地测试身份：每次生成独立issuer、audience和RSA2048密钥，仅绑定127.0.0.1随机端口。HTTP只提供公开JWKS，不提供令牌签发或登录接口；私钥和签名令牌仅在测试进程内存中使用，不写文件、不进入移动包、不读取真实用户凭据。令牌默认有效期5分钟，仅接受本轮合成UUID主体，角色保持consumer/aal1，不注入管理员身份。

`scripts/local-candidate-runtime.ts`新增显式隔离身份配置，仅接受受限的本机候选issuer/audience，JWKS地址由issuer派生；继续隔离调用者环境、不加载.env，主业务worker和真实AI/支付/退款保持关闭。没有修改主bootstrap、身份验签器或现有staging Realm。

`scripts/local-candidate-seed.ts`提供合成数据清单与目录初始化：本轮随机消费者A/B、商家、店铺、分类、商品、规格及价格版本。商家/商品目录通过专属数据库事务初始化；A/B档案由真实账号API在验签后创建，地址、购物车和订单由真实业务接口创建。没有直接写入订单、支付成功或库存扣减事实。

初始化在候选库名检查及事务锁后执行，空目录一次写入，重复执行核对原清单与关键价格/分类字段，保留库存和订单。其他清单、外来账号或目录漂移会拒绝覆盖。库名校验本身不是所有权证明：当前受验调用路径始终由既有固定PG runner拥有专属临时容器，夹具仅在其中创建并删除本轮随机候选库。工具不能手工指向已有或真实数据库。

**本批验证的是实际服务端JWT/JWKS认证与业务数据链路，不是完整OIDC登录验收。** 浏览器授权、PKCE、回调、refresh/logout、系统安全存储和设备会话切换尚未在本候选环境串联；主App没有获得新的构建或真机证据。`protected-core ready`是既有服务端就绪范围的结果，不证明上述登录步骤已完成。

## 六项新增数据库联测

| 用户流程或失败场景 | 实际验收 |
| --- | --- |
| A/B身份接入 | 移动统一客户端携带合成签名令牌→真实API→HTTP JWKS取钥与验签→两份数据库档案；protected-core ready，AI仍blocked |
| 认证失败 | 缺少令牌、错误audience、错误issuer、已过期及签名被篡改均401，不生成攻击者档案 |
| 商品、地址与购物车 | 真实移动商品仓库严格解码目录；有效分类与店铺下的规格价35元；A创建地址/2件购物车，B列表为空且精确资源读取404 |
| 待支付订单 | 真实预检与下单生成pending_payment/unpaid订单，总额75元；原幂等键重放返回同一订单与回执，库存10→8且不再扣减 |
| 订单隔离与权限 | A可读原订单及原键结果，B两条路径均404且订单列表为空；消费者访问管理员订单接口403 |
| 重复初始化与重启 | 重跑种子不重置库存，异清单/改名漂移拒绝且不覆盖；重启真实API后原未支付订单及库存保持，真实能力仍关闭 |

每项都在固定PG首套中执行，新增6项，首套10→16，固定16套654→660。根新增9项：5项候选身份配置约束、2项公开JWKS/生命周期边界、2项种子前置拒绝；3501项根测试与889项移动合同计数分别记录，不用测试数推算产品完成率。

## 初轮失败与最终证据口径

初轮联测纠正了夹具对账号返回字段、商品详情路径和订单状态的假设。随后真实商品目录拒绝缺少有效分类的数据，已补齐合成分类及关联；未放宽目录可售条件。专项类型检查修正UUID模板类型的比较方式和显式编译参数。

初轮完整检查和PG日志保留在`.tmp/verification-6.3-DA/initial/`及`postgres-initial.log`；定向诊断使用既有runner所有权/清理逻辑，首套后明确取消，仅用于读取脱敏断言，不作为全量验收。`diagnostic-2.log`对应首套16项通过，但报告因定向取消而为failed；不能改写为完整passed。

修正后冻结执行源码，再运行13项完整检查、专项严格类型和固定16套PG。首轮冻结源码验收在第11套完成后出现`EVIDENCE_WRITE_FAILED`，384项已通过且专属容器已清理，仍不采信为完整验收；日志保留为`postgres-evidence-write-failure.log`。源码保持不变重新验收，运行结束前不读取正在更新的报告。最终PG日志为`postgres-frozen.log`，完成后复制至`postgres-run.log`供提交审计核对。

## 可复现入口与清理

从仓库根使用现有命令：

```powershell
node scripts/verify-postgres-isolated.ts --run
```

依赖本机现有Docker和postgres:16镜像，不安装依赖或下载镜像。首套在独立空库上启动真实API与本地JWKS，随后停止API、关闭JWKS监听、断开数据库连接、删除本轮候选库并确认不存在；runner最后删除并确认专属容器不存在。没有长驻手机测试环境、远端地址或可分享账号密码。

初始HEAD `9b845c9156ad26323924871bd55c77c93fe7ee59`仅是工作区起点；实际测试仍包含原有50WIP中的bootstrap/schema gate。最终源码摘要用于本地证据核对，不能把HEAD标识或本轮通过当作干净发行包证据。

## 大规划与下一小阶段

工程首包已具备：CY源码/设备用例准备、CZ独立API空库、DA隔离JWT认证与合成业务数据。接下来推进工程候选OIDC登录与会话联测，明确并验证授权码/PKCE、回调、令牌生命周期及换号隔离；正式身份环境、HTTPS设备入口、原生准入、精确主App制品和两台设备流程仍未验收。

下一项沿用现有移动身份契约：client `ido-mobile`、API audience `ido-app-api`、回调`fcztcx://oauth/callback`、PKCE S256。DA的随机测试audience仅用于服务端认证合同，不能直接替换主App配置。`mobileOidcAdapter.ts`要求Discovery中的授权、令牌、撤销及退出端点属于配置issuer下的HTTPS地址；不为接入本轮HTTP测试JWKS而降低这条校验。

现有`apps/mobile/scripts/verify-oidc-staging.mjs`读取历史EAS环境并访问实际issuer，仅验证Discovery/JWKS及授权入口，不完成授权码交换和refresh/logout。本轮只读源码，未执行该远端脚本；下一项需要将候选范围、完整会话用例与旧检查的证据边界分开记录。

9/12可行性与9/18工程候选仍为条件目标。AI和收退款本地候选已通过，实际渠道/上游未开放；最早9/8 18:09的原生候选只读复核窗口保持。没有恢复自动续跑或新建外部资源。

## 最终验证

专项严格类型及13项完整检查通过：根3501项、移动889项、API4项；类型、架构、运行时锁、规约、配置、构建及预算通过，lint为0错误/46项既有警告。固定16套660项隔离PG通过，无失败或跳过。

PG报告 `.tmp/postgres-verification/7123f489-8eba-4323-aa92-d5e7eaaa25e5/report.json`，源码SHA256 `b99af770c842e9ffa1af473efe820f0f8ad806f7eabd6129c752b49e5ee60bdf`；专属临时容器 `7ddcb071ae6f90b1ee2cf30679136e026846c4282d1fdd4dbdbd12eb2cda30bc` 已移除并确认不存在，deploymentReady=false。提交后 `.tmp/verification-6.3-DA/audit.json` 核对104个开发批次、最终源码与PG一致及原始50WIP/固定引用/依赖/原生配置。

原始18 modified＋32 untracked、固定引用、依赖及原生配置保持。主API仍b80、主schema仍0093；CB03 `RECOVERY_RPO_RTO_NOT_ACCEPTED`未放行，真实AI/支付/退款/InternalRelease仍关闭。
