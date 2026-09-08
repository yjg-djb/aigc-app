# C：AI 私有存储归属

2026-09-08。分支 `codex/parallel-c-20260908`，共同基线 `7a21b06e24d26fb61262aaaec666c3410d1ad8fa`。

## 两项交付与提交顺序

1. `d849a52`：规范化存储身份、发布/结果持久绑定及 0102 候选迁移。
2. 本文件所在提交 `feat(ai): enforce original storage ownership across private object lifecycle`：对象 IO、审核桥接、恢复/读取/清理贯通，专项验证与已有专属 fixture 适配。必须按顺序合并后，才使用最终 0102 checksum 应用到新候选库；第一提交中的0102是开发中间态，未作为已发布迁移。

规范化身份格式为 `s3-v1:<SHA256>`。固定元组包含版本、HTTPS endpoint origin（规范化主机大小写和默认端口）、region、bucket、ExpectedBucketOwner、path-style，以及固定 `ai-private-results/{userId}/{generationId}/{sha256}.{extension}` 路径规则。endpoint 的用户信息、查询、片段和非根路径拒绝；不支持任意前缀。未来寻址/路径规则变化必须升级身份版本。凭据值及凭据引用名、超时不进入指纹；凭据轮换仍需原预期桶属主校验。该指纹是目的地归属标记，不能代替真实服务的身份/权限证明。

存储实例捕获配置，返回对象被冻结。内部 descriptor/record、reader 与 cleaner 增加可携带的 `storageIdentity`；可选字段仅用于表达旧未绑定记录，生产路径不会接受缺失值。发布服务从存储端口获取身份，先将它和原意图持久绑定再写对象；SDK write/read/remove 在任何请求前校验。读取最后一次授权还比较身份。恢复只用原意图，不能按当前配置补绑。审核回执 prepare 增加第三个内部身份参数，使回执与发布意图仍在同一事务提交；原 Agent 下载/审核合同未改变。

0102 为 `server/storage/postgres/ai-private-storage-identity-candidate.ts`，仅候选，未加入主 schema 清单。给 publication/result/cleanup job 添加可空字段和额外不可变触发器；历史行保持 NULL。新对象记录要求身份，登记/清理与已有原发布匹配。撤权空墓碑仍合法；更新不能改变 NULL 或已绑定值。本轮不提供旧记录人工补绑入口，旧记录需要有原来源证据的独立受控迁移，不能直接运行当前配置回填 SQL。

清理领取携带原来源身份，assert/finish 核对来源及领取持久身份；保留60秒宽限、租约、失败退避、24小时缺失复查和永久撤权。恢复遇到缺身份/身份不符进入 needs_review，不能自动重开或换桶。更换凭据只在目的地身份相同且正常私有策略/ExpectedBucketOwner核验通过时可继续。

## 文件范围

- `server/context/ai-private-{storage-identity,result,cleanup}.ts`，`creative-agent-private-result.ts`。
- `server/engines/ai-private-result-storage.ts`。
- `server/orchestration/ai-private-{publication,result,cleanup,recovery}-service.ts`，`creative-agent-private-result-service.ts`。
- `server/storage/postgres/ai-private-{result,publication,cleanup}-repository.ts`，`creative-agent-private-result-repository.ts`，0102候选。
- 专属测试：新增 identity/ownership-io 单元、storage-lifecycle 与 storage-migrations fixtures、`tests/integration/ai-private-storage-identity-postgres.test.ts`。适配已有 private-result/storage/publication/cleanup/recovery/creative-agent 单元和对应私有链路 PG fixtures。
- 本文。没有修改主 worker/bootstrap/API/contracts/schema清单、依赖锁、移动代码或其他线。

## 验证及边界

- 14项身份规范化/凭据轮换/漂移/无身份测试通过。
- 8个相关单元文件175项通过；随后新增2项恢复归属错误转 needs_review，恢复与IO两个文件23项单独复验通过（最终覆盖177项，无重复累加）。
- 生产模块、专属跨层测试及修改的既有 PG fixtures 严格 TypeScript 通过；修改文件 lint 0错误/0警告。
- 专属真实 PostgreSQL 16 + 真实 AWS S3 SDK（合成 HTTP handler）2条跨层场景最终通过，耗时66.87秒。覆盖旧意图NULL及禁止补绑；对象PUT后最终DB提交故障；同对象键换bucket/owner/endpoint/region时重新发布、恢复、读取、删除均零SDK请求；新实例和轮换合成凭据只读原对象完成一次结算；持久结果/清理身份不可变；永久撤权；真实60秒宽限；新清理仓库续接原token后精确删除并登记absence_observed。
- PG 专项命令：设置 `C_STORAGE_TEST_DATABASE_URL=postgresql://c_storage:c_synthetic_only@127.0.0.1:56432/<本任务空库>`，执行 `node node_modules/vitest/vitest.mjs run tests/integration/ai-private-storage-identity-postgres.test.ts`。测试需要新空库，因为它先建升级前无身份记录再应用0102。未设置该专属变量时不运行；普通根测试不连接数据库。根共享登记无需修改。
- 使用唯一容器 `ido-c-storage-5682-20260908` / `124efe396d7d81c588ca70623e35e138c456ebb95bf9e4bcdc7ec454b51fe808`，回环56432。最终库 `c_storage_run3`。容器已按精确名称/ID核验并移除，无全局清理。
- 初始失败保留事实：bootstrap因Git元数据权限和CRLF字节断言失败；总控修正脚本后续接，50项WIP成功复现。初次Node strip-only不支持现有parameter property；改用transform-types后验证通过。初次PG fixture误引用移动依赖、随后调度入口名称错误，两轮均未算通过；改为专属后端fixture和真实scheduler.runOnce后两轮PG通过。严格类型初次需要TS6 ignoreConfig及Vite环境类型，修正检查参数后通过，未弱化strict。

## 总控合并与未验

原50项WIP在提交前按路径/状态/字节/SHA256全部核对未变；固定主清单仍0001–0093，历史候选SQL/checksum未改。根node_modules只复用本机固定安装目录的junction，未安装或修改依赖/lock，未复制.env或凭据。

总控按以上提交顺序合并，统一回归。已有私有链路PG fixtures已适配身份并显式装配最终0102，但本线没有重跑它们整套或CX整套；这部分运行回归留总控。本线新增的专项入口已实际运行，不以合成结果标记真实业务验收。

真实Agent原文件下载/审核/原幂等键查询合同、真实bucket/owner权限与S3兼容性、主运行时启用仍未获得/未验证。指纹不证明DNS后端未替换、不证明外部管理员不会改变桶策略，也不涵盖备份/复制桶的物理擦除；正式启用需维持既有权限及恢复准入条件。未访问真实provider/桶，未启用AI流量、支付退款或签名分发。

## 总控审查后P2修复：历史未绑定清理记录不阻塞新对象

独立修复提交为本节所在提交 `fix(ai): isolate unbound legacy cleanup queue entries`，接在前两提交之后合并。只改清理仓库、新增 `tests/integration/ai-private-cleanup-legacy-queue-postgres.test.ts` 与本文；未改0102或任何迁移checksum。

候选SQL在排序/LIMIT25之前排除原来源身份NULL、以及已有清理领取身份缺失/不匹配的记录，并在对象锁后重新检查。因此超过25条旧记录也不会占满候选窗口。原发布存在时仍优先使用它，即使它的身份NULL也不回退到结果身份。旧记录不补绑、不领取、不删除，不依赖一次失败事务中的退避写入。

新增 `readPrivateCleanupOwnershipBlocks(database, limit=25)` 是内部只读诊断（上限100），根据原有不可变证据返回 `generationId / state=needs_review / reason=original_identity_missing或cleanup_identity_mismatch`，不暴露对象键，不修改业务状态，不注册API或自动修复入口。总控可在后续运维装配调用它；当前未接入公共界面。

专项PG测试在0102应用前创建26条已撤权且到期的合成旧结果，迁移后确认其NULL归属；再通过真实发布链路创建两条有归属对象并撤权。真实等待60秒宽限后，确认旧记录占据未筛选排序的前26项；跨两个tick分别新建清理仓库/服务，两条新对象仍被精确删除，第三tick无可领取对象。每轮诊断保留26条needs_review，原26条NULL/撤权记录仍在且无清理领取；所有S3 SDK请求路径均不包含旧任务ID。真实数据库/触发器/时钟/仓库与S3 SDK参与，旧完成状态和S3 HTTP对象数据是明确合成边界。

严格类型、lint（零错误/警告）及29项清理/归属单元测试通过。首次PG测试赶在容器就绪前连接中断，未计为通过；确认pg_isready后执行最终专项。未重跑CX或根全量。

最终混合队列PG：1文件1项通过，耗时67.19秒（用例65.50秒），无跳过。C线两个专属PG文件合计3项：原归属2项＋本次混合队列1项。此次唯一容器 `ido-c-cleanup-5682-20260908` / `540e2550c1f667836ca6cd053828bb9885034815983bffb9dfa58966a321fec4`，回环56432、空库c_cleanup，已核验并移除。50项冻结WIP再次按路径/状态/字节/SHA256核对保持一致。

总控将负责根隔离runner的suite inventory登记及TEST_DATABASE_URL严格兼容入口，本修复不改公共登记或冻结runner。
