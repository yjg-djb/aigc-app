# DF 干净候选源码组装与验收

日期：2026-09-07。承接DE定位的3个发布范围差异，本批把审查过的后端保护逻辑和对应测试纳入独立本地候选提交，产出有来源记录的源码归档。原工作区50个WIP保留原字节和Git状态。API容器镜像、正式远端环境和当前主App设备验收另行完成。

## 小阶段与大规划

| 主App工程候选的小阶段 | 本批结果 |
| --- | --- |
| 本地API、空库和真实身份链路 | DD已有工作区证据；本批针对干净候选重新执行 |
| 干净候选源码审查、组装与核验 | 3个运行文件＋2个对应测试，独立提交及244文件归档已生成；最终验收见下文 |
| 固定镜像和API容器构建 | 下一项；本批未拉取镜像或安装依赖 |
| 远端容量、端口和费用实测 | DE浏览器控制通道阻断尚未解决，本批未重试或执行远端操作 |
| 独立HTTPS、原生准入与双平台主App安装 | 未完成 |

大规划仍在第1关口“9/12可行性检查”和第2关口“9/18本人双平台工程候选”准备阶段，第2关口风险窗口9/21–25。第3关口AI＋实物交易真实闭环和第4关口首发均未验收。源码候选通过不表示第2关口已交付，不折算整体完成百分比。

## 逐文件审查结论

| 文件 | 核对内容与结论 |
| --- | --- |
| `server/bootstrap.mjs` | 启动使用完整schema gate，readiness每次重读账本；不能凭启动时缓存的末条迁移宣称就绪。所需新模块作为同批候选输入纳入；接受原始字节 |
| `server/storage/postgres/runtime-schema-gate.ts` | 核对非空、有序、唯一迁移及校验和；读取有数量上界的完整账本，拒绝缺失/未来/错序/校验和错误。启动在同一事务、advisory lock和明确search_path内验证前缀、执行迁移和核对结果；异常关闭就绪且不泄露数据库原始错误。接受原始字节 |
| `server/storage/postgres/database.ts` | checkout同步安装error监听，查询/BEGIN/COMMIT前后核对连接，释放后交接idle监听；COMMIT返回ROLLBACK不得成功，未知提交不自动重放；首次业务/SQL错误包括falsy异常均保留，回滚/释放错误使用有限错误码。接受原始字节 |
| `tests/unit/runtime-schema-gate.test.ts` | 覆盖完整账本、动态就绪、非法配置、前缀/重放、失败回滚及启动接线；副本纳入，原文件仍untracked |
| `tests/unit/postgres-database-connection.test.ts` | 覆盖同步checkout事件、查询/提交竞态、未知提交、ROLLBACK标签、savepoint恢复、监听交接及脱敏；副本纳入，原文件仍untracked |

审查没有发现需要改写这5个原文件的问题。迁移执行器、schema0093、API b80和依赖清单保持原版本。事务失败表示不能接受成功；连接中断或提交后释放失败不能反推业务一定回滚，调用方仍须读权威状态。schema gate不等同于RPO/RTO验收或授权升级旧环境。

## 可复现输入与归档

使用[固定审查清单](../../ops/mobile-candidate/reviewed-source.json)和[组装工具](../../scripts/assemble-mobile-candidate-source.mjs)：

```powershell
node scripts/assemble-mobile-candidate-source.mjs --preview
node scripts/assemble-mobile-candidate-source.mjs --assemble
```

默认只预览。从固定基线`d143fbff232964e89088352f7ce1bd3422df3403`创建`.tmp/mobile-candidate-source/<随机ID>/source`独立Git副本，移除副本origin，只复制逐字节校验通过的5个文件。相对基线必须恰好改变这5个文件；组装工具本身和其余45个原WIP不混入候选，其他已提交文件取自固定基线。

工具核对发布范围是否出现未审查差异、暂存Git blob是否保留原字节、候选是否干净，并比较原工作区HEAD、暂存差异、Git状态和所有已跟踪/非忽略文件摘要。使用新随机目录，失败保留`FAILED.txt`且不返回成功报告；不递归删除目录、不修改原仓库引用，不执行推送或远端命令。

归档仅收录`server`、`tests/contract`及现有runtime package、lock、dependency policy三份文件。既有两份商品种子JSON保留；本地数据库、密钥/证书、环境凭据、日志和依赖目录不收录。旧schema0011 Compose和可变基础镜像Dockerfile明确排除，源码包不包含部署配置。

独立候选提交为`a3486fced8d32c09f522cfcd7ef83c380cd4cdc3`，在副本分支`codex/mobile-candidate-source-5680408d992c787306e1a03a734a5693`保存；主任务固定分支不变。副本Git使用本机共享历史对象，不是独立Git备份。`candidate.patch`、固定基线和清单可重建相同源码；重建提交时间不同可能产生不同commit SHA，须重新记录实测身份。

归档路径：`.tmp/mobile-candidate-source/5680408d992c787306e1a03a734a5693/candidate-runtime-source.tar.gz`。SHA256：`0a431efbd7b1a602e048c6d4e9311ffb21aa812853fe82762cba24c46f14f069`。`assembly.json`记录244个文件的路径、字节数和SHA256；独立tar读取核对全部条目为普通文件且与清单、副本一致，没有解压执行。组装报告`assembled-unverified`仅表示生成阶段，最终验收以以下结果为准。

## 验收与边界

副本仅连接本机既有依赖目录供测试，没有安装或升级依赖。所有检查和API启动的工作目录均指向新副本；PG/真实Keycloak报告须同时绑定新提交、干净状态和相同源码SHA256。最终结果如下，统计按实际源码范围分别记录：

| 验收对象 | 结果 |
| --- | --- |
| 新组装工具与主工作区 | 新增17项边界测试；根3609、移动890、API合同4项及13项检查通过 |
| 干净候选副本 | 根3025、移动890、API合同4项及13项检查通过；包含所审查的schema/连接生命周期测试 |
| 候选真实PostgreSQL | 16套660项全通过，0失败/跳过；临时容器已按归属移除并复查 |
| 候选真实Keycloak/API | 10项全通过；3个容器和1个网络均按归属清理并复查 |
| 源码与归档一致性 | 244个归档文件字节核对通过；候选提交和工作区干净；PG与身份报告绑定同一源码摘要 |
| 静态检查 | 主工作区和候选均0错误，保留既有46条警告；类型、构建、移动规约、运行时锁及预算检查通过 |

候选源码SHA256：`d45de72345e199c27538d8668bdfc7bad944f3975e07a4ebc036a0a0d7a79e78`。汇总证据`.tmp/verification-6.3-DF/verification-audit.json`；PG报告`.tmp/mobile-candidate-source/5680408d992c787306e1a03a734a5693/source/.tmp/postgres-verification/b9157269-5295-4108-9c11-4528bd758e44/report.json`；身份报告`.tmp/mobile-candidate-source/5680408d992c787306e1a03a734a5693/source/.tmp/mobile-candidate/d908f34696d9a65b778b2b35947bf5bf/report.json`。单元轮中的660项PG跳过由独立真实PG轮660项通过补齐。

候选根3025与主工作区根3609不可相加或互相覆盖：候选只纳入5个审查文件，主工作区另外保留45个历史WIP及本批组装工具测试。降低的候选计数不表示删改原工作区测试。本次未新增移动或PG用例，均为相应源码重新实测。

组装工具初次静态检查发现一处控制字符正则规则错误，已改为逐字符校验。首次主工作区完整回归发现JavaScript工具缺少TypeScript模块声明，补齐明确的`.d.mts`接口后重跑受影响根类型检查通过，首次结果保留在`main-checks/results-initial.json`和`root-types-initial.log`；未禁用检查或加入宽泛any。运行代码与其他已通过检查的输入未改变。一次静态检查的自动审批响应超时，按工具允许重试后通过；没有因审批超时改变执行范围。

本批未构建API容器；宿主机Node和依赖目录复用不能替代目标Linux镜像构建、runtime lock安装或远端架构验收。真实Keycloak仍限本机HTTP授权页驱动，不替代正式HTTPS、Expo系统浏览器、安全存储或真机登录。

下一项：核验固定Node基础镜像输入，编写候选API容器构建配置并绑定本批源码做本地验收。资源访问恢复后补齐DE容量/端口/费用事实，再形成可执行部署方案。旧staging/schema0011/Realm、CB03、真实AI/付款/退款、InternalRelease保持原状态；最早9/8 18:09原生只读复核窗口不提前，自动化保持删除。
