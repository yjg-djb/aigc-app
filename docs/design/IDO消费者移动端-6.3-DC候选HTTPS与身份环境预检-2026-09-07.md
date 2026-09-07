# 候选HTTPS与身份环境预检

日期：2026-09-07。阶段DC完成的是只读预检工具、历史环境实测与候选接入差异清单。独立候选环境和真实身份会话尚未接通。本次未部署、升级数据库、改Realm、构建EAS制品或恢复自动化。

## 实测结果：旧环境仍是b13/schema0011

北京时间2026-09-07 17:58:34，使用本批最终预检代码对仓库EAS已配置的历史地址执行5个无凭据GET。目标显式标注`historical-reference`，不是独立候选。标准Node HTTPS证书校验开启；没有关闭TLS、跟随重定向、发送登录/授权请求或使用用户令牌。

| 检查 | 实测 | 对当前工程候选的含义 |
| --- | --- | --- |
| API health | HTTPS 200；SHA `b2b4c00e132dc374b3c27021161b7279e19e21ab`；合同`2026-08-13-b13`；目标schema `0011_legacy_data_continuity` | 与当前API b80/schema0093及提交基线不一致，拒绝通过 |
| API readiness | HTTPS 200；同一旧SHA；数据库schema `0011_legacy_data_continuity` | 旧环境自报就绪不能替代当前版本兼容 |
| 匿名账号 | HTTPS 401且有有效请求ID | 公开匿名拒绝通过，未读取任何已登录账号 |
| OIDC Discovery | HTTPS 200；issuer、code/S256及授权/token/撤销/退出/JWKS端点范围通过 | 只确认公开协议声明，未验证client实际注册 |
| OIDC JWKS | HTTPS 200；存在API实际验签实现可使用的公钥 | 未取得真实访问令牌，不证明签发audience或账号映射正确 |

预检总结果`blocked`，5项中3项通过、2项因发布SHA不符阻塞；全部5个请求均取得经TLS校验的HTTP响应。API观察值也显示合同和schema落后，但阻塞码优先报告SHA差异，不假装跑完后续兼容检查。历史部署记录与此次观测的旧SHA一致，参见[2026-08-27业务验收记录](./IDO消费者移动端-staging业务验收记录-2026-08-27.md)。

本次比较用精确基线`1708779cc17c88a36ec25c4070d18f1621d9352c`，它是实测前已提交DB基线，不是新部署声明。未来实际候选必须改为其审定制品的精确提交并重新预检，不能把HEAD或旧环境观察值自动当成预期版本。

证据：`.tmp/verification-6.3-DC/historical-target.json`、`preview.json`、`historical-preflight.json`。health请求ID `1302bbd5-8d8f-45a9-a5a5-647236c357a2`，readiness请求ID `1f430235-0e2a-451e-b114-a48e810ee786`，匿名请求ID `cb151c6c-3cae-496d-890c-603c312c2e64`。文中表格保留关键观察值，临时报告不进入版本库。

## 新预检入口

`scripts/verify-mobile-candidate-https.mjs`接收只有4个公开字段的JSON，不读取EAS profile、令牌、数据库URL或环境地址作为默认目标。以下是本次历史参考输入，不能直接拿它部署当前候选：

```json
{
  "role": "historical-reference",
  "apiBaseUrl": "https://staging.fcztcx.com/app-api",
  "issuer": "https://staging.fcztcx.com/auth/realms/ido-staging",
  "expectedReleaseSha": "1708779cc17c88a36ec25c4070d18f1621d9352c"
}
```

```powershell
node scripts/verify-mobile-candidate-https.mjs .tmp/verification-6.3-DC/historical-target.json
node scripts/verify-mobile-candidate-https.mjs .tmp/verification-6.3-DC/historical-target.json --run
```

默认只预览、网络请求数0；加`--run`才执行公开GET。退出码0仅表示所选模式成功，预检阻塞/输入错误返回1。成功报告也始终`scope=public-https-preflight-only`、`deploymentReady=false`，保留独立环境来源、client/API身份绑定、真实会话与主App设备四项待验收内容。`engineering-candidate`仅是操作者标注的目标角色，不是工具证明了环境隔离。

核心实现`mobile-candidate-preflight.ts`具有以下边界：

- 显式HTTPS目标、无URL凭据/查询/锚点；Discovery端点须同源并属于同一issuer路径，JWKS校验后才能发请求。
- 固定health、readiness、匿名account、Discovery和JWKS共最多5个GET；无授权页探测、登录、token、撤销或退出写入，无cookies、Authorization和重试。
- 每请求8秒总时限覆盖DNS、连接和响应体，单响应上限256KiB；不接受压缩正文、非JSON成功响应或跨地址重定向。证书校验显式开启，忽略全局关闭校验的默认值。
- API复用移动端正式decoder/readiness评估，要求精确SHA/b80/0093、有效请求ID、身份已配置及AI/支付/退款/对象存储关闭状态；不把公开声明当作所有能力端到端关闭的证明。
- 公钥复用服务端真实算法/强度校验，限制64把密钥、拒绝重复kid与私钥字段，至少一把支持RS256/ES256/EdDSA。报告不保存JWKS原文、任意错误消息或响应体，只输出受限版本字段和请求证据。
- 两个API检查失败仍继续独立身份发现；Discovery未通过绝不继续访问其JWKS地址。

43项新增专项覆盖实际Node CLI离线预览、无目标拒绝、错误版本/schema、身份和能力状态、Discovery越界与不兼容、公钥、敏感错误去除、TLS要求、连接/响应体超时、重定向、体积及JSON。单元测试替换HTTPS传输，不作为真实TLS证据；上表单独来自实际HTTPS请求。

## 候选接入准备与下一步

| 小阶段 | 当前状态 | 下一份可验收成果 |
| --- | --- | --- |
| 本地API/空库、隔离业务与SDK会话 | CZ/DA/DB已通过 | 保留已有证据，候选集成时复用 |
| 公开HTTPS与身份预检工具 | DC已完成；旧环境版本差异已实测 | 使用审定候选地址/精确制品重新运行 |
| 独立候选部署包 | 尚未完成；下一步 | 可审的API＋PG16空库＋独立真实OIDC服务装配包、启动/关闭/销毁和配置对照；先在本地验证，不碰旧Realm |
| 远端位置与资源 | 尚未确定独立候选目标 | 现有记录仅能确认旧环境在阿里云；主机剩余容量、候选命名/证书和增量费用未实测，不虚填0费用或新域名已可用 |
| 真实身份与API绑定 | 未验收 | 公共client `ido-mobile`、回调`fcztcx://oauth/callback`、API audience `ido-app-api`；PKCE S256、刷新轮转/撤销、A/B账号隔离与服务端验签 |
| 当前主App双平台 | 尚无制品/安装记录 | 原生准入完成后确定精确构建，再执行已有设备用例 |

下一步先完成独立候选部署包和本地装配验证，让环境方案具有可审的具体输入/输出。不得把DB合成OIDC协议fixture或DA JWT发行器当作远端身份服务部署。真实IdP使用已确定的产品/固定镜像与公开client注册配置；若没有可验证来源，保留待落实，不用测试替身制造真实登录成功。远端创建前再落实位置、资源成本与数据边界；当前不发起无精确候选的泛化部署批准。

旧环境仍受CB03 `RECOVERY_RPO_RTO_NOT_ACCEPTED`约束，不升级0011到0093。本地候选继续精确93迁移，0094–0101不自动纳入主清单；真实AI、付款、退款及InternalRelease没有因预检工具完成而开放。最早9/8 18:09的原生候选只读复核窗口不变。

## 大规划位置

推进的是第2关“本人双平台工程候选”的环境接入准备：本地链路和公开预检已有，独立候选环境、真实身份、原生准入及主App制品/设备验收仍待完成。9/12可行性检查、9/18工程候选（风险9/21–25）仍为条件目标；AI＋实物交易功能候选和首发上线未提前进入真实验收。详见[总进度看板](./IDO项目总进度看板-2026-09-06.md)。

## 最终验证

专项严格类型及13项完整检查通过：根3562项、移动890项、API4项；类型、架构、运行时锁、规约、配置、构建及预算通过，lint为0错误/46项既有警告。固定16套660项隔离PG通过，无失败或跳过。

PG报告 `.tmp/postgres-verification/24751335-2a05-465b-b335-1153a4b9e676/report.json`，源码SHA256 `7fe02d435cd03e6f549643e6f07abcac98592dd630e7735a3d9458d7496604b7`；专属临时容器 `ffd287491e4382eb7194e3c2a673335034ecaaa858bc25ffdc08d35fc30a5052` 已移除并确认不存在，deploymentReady=false。提交后 `.tmp/verification-6.3-DC/audit.json` 核对106个开发批次、最终源码与PG一致及原始50WIP/固定引用/依赖/原生配置。
