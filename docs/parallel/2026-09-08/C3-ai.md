# C 第三轮：C4 私有任务管理运行候选装配

2026-09-08。分支 `codex/parallel-c-round3-20260908`，共同基线 `456b878a3f924ed148e0527ecf7537b43efbb750`。本文件所在提交：`feat(ai): assemble explicit private operations candidate runtime`。旧分支与提交保留。

## 交付与接口

新增组合根 `server/candidates/private-operations-runtime.ts`，位置及接口已提前获总控确认。导出：

- `privateOperationsRuntimeMigrations`：冻结的现有0001–0102迁移对象有序数组，供总控显式安装及schema gate使用。模块本身不执行迁移。
- `PrivateOperationsRuntimeDependencies`：显式注入 `database: Database`、`submissionScope: string`、`authenticate(req): Promise<IdentityPrincipal>`、`readJsonBody(req): Promise<unknown>`、`send(res,status,payload): void`。
- `async createPrivateOperationsRuntime(dependencies)`：只读检查所有必需迁移的已存checksum，缺表/缺迁移/不符时报 `AI_PRIVATE_OPERATIONS_RUNTIME_SCHEMA_REQUIRED`（503）；通过后返回冻结的 `{ handle }`，其输入是现有候选路由的 `{ req, res, url }`，返回 `Promise<boolean>`，异常仍交主API错误处理。

装配复用原operations repository/service/routes及既有管理员页面，没有另做fixture专用功能。依赖方向为组合根→API/服务/仓库，API层没有新增业务层type import；247模块架构门禁通过。没有环境读取、默认identity、监听器、定时器、worker、生成/下载/审核/对象存储端口，也不关闭调用者的数据库。

## 总控接入

总控在候选专用启动分支中显式执行以下顺序，不改默认主环境启用状态：

```ts
await applyPostgresMigrations(database, privateOperationsRuntimeMigrations);
const privateOperations = await createPrivateOperationsRuntime({
  database,
  submissionScope: originalSubmissionScope,
  authenticate: authenticateIdentity,
  readJsonBody,
  send,
});
// 在现有API dispatcher中使用 privateOperations.handle({ req, res, url })。
// 同时把候选readiness/schema gate的必需清单指向上述完整数组。
```

`submissionScope`约束原任务快照/详情/复核说明；ownership-blocks仍是候选数据库范围，不按Agent scope遗漏旧无submission记录。模块不会从当前环境推测原scope。

`authenticateIdentity(req)`必须走真实候选OIDC验证器，验证签名、issuer、audience、exp等后返回主体。模块先要求单个非空Bearer Authorization，避免现有主helper在无token时的local-demo fallback进入候选。它不代替OIDC验证器；不得注入固定principal。候选route及service继续要求admin/AAL2；每次repository操作都检查数据库当前活跃profile/有效admin角色。**不要逐请求调用ensureIdentity/ensurePrincipal**，否则有效旧token可能重新激活已撤销DB角色；初始账号准入与后续请求认证必须分开。

真实Keycloak MFA、正确acr/amr映射、候选OIDC管理员登录及原页面入口联测由总控联合A完成。仅pwd grant或admin角色不作为双重验证证据。此提交的进程内签名JWT测试不是该最终验收。

## 必需候选迁移

主0001–0093全部保留；新增运行输入准确引用如下现有对象，不改SQL/checksum、不加入主迁移登记：

| ID | checksum |
| --- | --- |
| 0094_creative_agent_submission_candidate | d4fc1b7cb49503a2478a2bc3da86e66d7ca5e00142068045e69fd07e309b5c77 |
| 0095_creative_agent_observation_candidate | 791a77e96881e36ab61279f3898bc1efe91a7065721dd4625c18c76ff1fd2d90 |
| 0096_ai_private_result_candidate | 5047bea3c4d3fda3539bf3b915e4eb79f3d1b105fd808c43b18ee5b2c0e34b4f |
| 0097_ai_private_publication_candidate | a53b28fb315672758a6ded789389ad5dc53ccdec088583ee2ea44dba163942b1 |
| 0098_creative_agent_private_result_candidate | 3e80d84a930df630547a4a927a5ba8265591815cfdf30add84b1c1be53659076 |
| 0099_ai_private_cleanup_candidate | b03e2ff9e602ce25c91f01e2c2006da6e2b6ccaf0faa62a13c72d4fdfedac26b |
| 0100_ai_private_recovery_candidate | 87fa890341fecbd600388106aba4b204365c64d5437ebe7b7983f002b2a5af28 |
| 0101_ai_private_operations_candidate | 17c40057016bc594e709fa7d186568fcc62bde46b285aa45bb932587b24a4386 |
| 0102_ai_private_storage_identity_candidate | aa6db39a8313a66c744a47ac32e6aa59b96470f63a0e2a1adb518df586efff53 |

## 历史26条的安全seed顺序

新增无Vitest依赖的实测辅助 `tests/fixtures/private-operations-runtime-seed.ts`，导出 `seedLegacyPrivateOwnershipForRuntimeRehearsal(database,count=26)`，仅供明确归属的空任务库合成升级演练，不是生产迁移或运行时路由。

1. 新建唯一空演练库，显式安装数组中0001–0101（过滤掉0102）。
2. 调用seed helper。它取得与迁移执行器相同的advisory事务锁，核对0001–0101已存checksum正确、0102未安装、任务表为空，再用正常trigger创建26个合成owner/profile、completed任务与revoked/到期结果。返回任务ID，未创建Agent submission、凭据或对象。
3. 显式应用完整0001–0102数组。历史结果的storage_identity自然保持NULL，不补绑。0102之后调用seed helper会拒绝，已有任务库也拒绝；不关闭trigger、不改时间函数、不回填身份。
4. 调用装配factory，通过真实候选OIDC管理员使用现有ownership-blocks页面验收20+6分页。需要复核记录时，应在原scope的单独合成任务上通过管理员候选API记录；26条无submission的旧诊断不伪造复核关联。独立PG测试复用了已有privateStorageLifecycle生成该合成原scope任务，并通过真实复核接口持久化备注；该fixture依赖Vitest，不能当生产启动器。

## 验证

最终两个专属文件 **17项通过：8单元＋9实际PG**，总耗时6.85秒。严格TypeScript、全部新文件lint零错误/零警告、247模块架构检查通过。

- 单元验证显式迁移清单/无自动安装、缺迁移/checksum错/数据库不可达失败关闭、scope必须显式、无默认principal、无token在host fallback前拒绝、AAL2和非候选路由不受影响。
- `tests/integration/private-operations-runtime-postgres.test.ts` **9项**：实际PG缺0102拒绝且不安装；实际修改演练库migration ledger checksum后拒绝并在finally恢复原值，精确清单恢复后才能装配；26条历史诊断经装配模块的实际loopback HTTP→typed API→现有PrivateRecoveryPage分页全见并显示持久复核记录；无token、过期JWT、错audience、错issuer、密码单因素AAL1分别拒绝；有效已签名admin token在DB角色撤销后仍被拒绝且角色没有被重新激活。所有场景没有对象IO，历史NULL26条保留。
- JWT签名私钥/token只在测试进程内，真实createJwtIdentityProvider校验签名/claims；JWKS数据及AAL2声明是合成边界，未记录token，未用固定principal作为请求认证。测试的一次性synthetic account admission不在runtime callback里。
- 初轮测试泛型mock丢失query类型参数，修正测试端口声明后严格类型通过；未改生产类型或削弱strict。第一次8项PG已通过，补无token门禁后在新的空库重新运行最终9项PG通过。

运行专属变量：`C_RUNTIME_TEST_DATABASE_URL=postgresql://c_storage:c_synthetic_only@127.0.0.1:56434/c4_runtime_final`；只接受此回环测试身份、端口和`c4_runtime`或`c4_runtime_<小写字母数字>`空库，无query/hash。执行 `node node_modules/vitest/vitest.mjs run tests/integration/private-operations-runtime-postgres.test.ts`。普通运行无专属变量时跳过；新增suite及安全TEST_DATABASE_URL兼容入口由总控登记，本线不改共享runner/policy。

唯一容器`ido-c4-runtime-5682-20260908` / `71ae7520067338085a5f7340dd7a7162757c3c7c7235af866fc6210bcb5dc214`，回环56434，最终库c4_runtime_final；已精确核验并移除。固定已安装node_modules复用，无安装/lock变更或凭据文件复制。

## 文件与剩余依赖

本提交仅新增5文件：组合根、seed helper、装配单元、实际PG合同和本文。没有修改共享bootstrap/API总表/worker/迁移主登记/测试配置、原有迁移/页面、移动/支付或旧DL/DW包。50份WIP逐路径/状态/字节/SHA256在切分支前后与提交前核对未变，固定分支不动。

总控仍须接共享主入口与完整候选schema gate；A基于最终源码重建镜像/启动五服务；真实候选OIDC管理员完成MFA、现有页面入口、历史分页/复核记录和DB撤权联测。此提交不把独立模块PG/合成JWT合同标作最终候选入口通过，亦不代表真实AI/存储启用。

## C4 复核样本补充交付

同一seed文件现新增无Vitest依赖的 `seedPrivateOperationsReviewForRuntimeRehearsal(database: Database, submissionScope: string)`，返回冻结的 `{ generationId, userId, projectId, taskId, submissionScope, synthetic: true }`。A可直接按0001–0101→legacy26→0102→本函数的顺序执行，无需旧privateStorageLifecycle fixture。

scope必须为64位hex；同一事务内取得迁移锁、核对完整0001–0102 checksum并锁任务表，拒绝任何非原legacy合成任务或已存在submission，故重复调用也拒绝。调用方必须指定自己归属的合成演练库，数据检查不代替归属授权。通过既有generation ensurePrincipal/admit/claimNext和submission prepare/claim/bind仓库创建一个scope内可list/read/review的任务，不绕过trigger、不改已有26条、不伪造storage identity。账号为合成consumer，未授予admin；管理员仍由真实OIDC流程准入。

`taskId`是明确的本地合成receipt，不存在真实上游任务；没有调用provider、网络或对象端口，`provider_invoked=false`，没有结果对象或storage identity。准入建立正常的合成积分预留与processing任务，供管理员只读及备注演练，不要让真实生成worker消费此演练库。

实际PG suite由9增至**11项**，已全部改用新helper，取消旧Vitest lifecycle依赖。新增安装顺序/非法scope拒绝、绑定scope与taskId/重复seed拒绝检查，另在既有checksum错用例内验证seed拒绝。现有HTTP→typed API→页面任务列表/详情/备注落库与26条20+6分页合同通过。最终**19项通过（8单元＋11实际PG）**，9.58秒；严格TS、lint、247模块架构检查通过。共享suite登记仍由总控负责。

验证使用专属容器 `ido-c4-review-5682-20260908`，ID `97d3dd9ead2b5522d878c0db041e115aaaa2487ab1922eff1e4ec39d4009c611`，回环56434，最终新空库`c4_runtime_reviewfinal`。本补充仅修改seed、PG合同、本文，不修改共享入口或policy；原50份WIP校验未变。

## C4 headless 页面联合验收 helper

新增 `scripts/mobile-candidate-private-page.mjs`，A的extraChecks在已安装host依赖环境直接import `verifyPrivateRecoveryPage({fetch: ownedTlsFetch, origin, accessToken, adminId, generationId, legacyIds?, revokeAndReadAccount})`。独占且串行运行，不能与同进程其他使用browser globals的工作并发。origin为精确HTTPS origin，不带路径；token仅RAM，legacyIds提供时必须26个唯一UUID。helper读取当前源码的真实PrivateRecoveryPage、hooks和createPrivateRecoveryApi，使用Vite SSR loader（关闭config/env文件读取、watch、遥测）及JSDOM/ReactDOM，不使用Vitest、服务替身或另造页面。

typedclient只能发送相对恢复路由；全部严格映射到 `origin + '/mobile-candidate/app-api' + path`，核对Bearer一致、拒绝非恢复路径/绝对地址/跳转，使用调用者TLS transport、redirect:error和credentials:omit。真实render页面→ownership20/6（有legacyIds时逐ID唯一核对）→打开指定任务→textarea输入并点击保存→确认成功状态及重读后的备注。随后调用 `revokeAndReadAccount({generationId,note})`：**A负责实际PG备注核对、DB撤销admin、真实/account读取及同步**，只返回 `{reviewPersisted:true,adminRevoked:true,accountSynchronized:true}`，不得返回token或账号正文。helper再点击“刷新至首页”，要求失效提示且无列表/详情/表单/备注/账号及任务编号。

返回仅boolean/counts：headlessReactDom、ownershipFirstCount/SecondCount/Total（20/6/26）、reviewSavedAndRead、reviewPersisted、accountSynchronized、revokedPageDenied、sensitiveContentCleared。阶段错误不附带原始异常/HTML/token；finally unmount、关闭Vite/JSDOM并恢复全部修改的globals。此证据明确是**headless ReactDOM交互，不是浏览器视觉/native验收**。

新增Node合同 `tests/contract/mobile-candidate-private-page.contract.test.mjs`，运行 `node --test tests/contract/mobile-candidate-private-page.contract.test.mjs` 两项通过：精确网络/Bearer/跳转边界；真实组件与typedclient经明确合成网络完成交互，并验证成功及callback抛错的两次运行都恢复globals、异常秘密文本不会外泄。lint通过。该合同不证明真实PG/OIDC/账户同步；A实际extraChecks使用真实ownedTlsFetch和回调后才构成联合证据。没有重跑既已通过的全C4 PG suite，也未修改共享runner或现有mobile文件。
