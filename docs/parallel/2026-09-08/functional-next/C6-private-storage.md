# C6 私有结果存储：运行时门禁与隔离演练入口

2026-09-08。独立 worktree `C:/Users/pp/.codex/worktrees/0d1f/app-ui-opt`，从用户指定 `ef0c18c98f03dd5a109e9e6e2a5472a0c2385e42` 建立分支 `codex/functional-next-c6-20260908`。原树初始无改动；固定分支仍为 `f2d139f9b1025b45a65155de16e1e4520dcefc0f`。没有操作其他 worktree 的源码、50 份 WIP、移动端、共享 Token、构建绑定或总看板。

## 交付结论

**C6 尚未全部完成。** 本批完成可独立实现的运行时修复、演练入口和隔离 PG 验证。真实存储兼容、BPA 行为反挑战、实际加密配置与完整真实桶生命周期尚未通过；不把合成 S3 传输算作实际服务证据。

ECS 当前运行版本、execution 绑定、Android code4/iOS(2) 及用户真机验收保持原状态。本批未部署、seed 当前环境或开启 AI/支付流量。

## 兼容性定位

使用本树空 Docker 配置只读列举本机镜像，不读取用户 Docker 凭据。可用对象存储只有 C5 已知的 SeaweedFS 4.29；没有重启它或重复已知 501 探测。没有现成可验证的替代存储或已授权云桶输入。

官方 S3 合同要求属主不匹配时返回 AccessDenied，条件写入对象已存在时返回 412。本批继续使用现有 S3 SDK 与原存储身份，不添加“厂商兼容跳过”分支。AWS S3 是合同匹配的后续服务候选，**文档匹配并非本账号、桶、策略或实际权限验收**。公开 Ceph 开发版能力列表也不能直接证明一个固定发行版全部符合要求，因此未盲目拉取/升级本机服务。

来源：

- [S3 bucket owner condition](https://docs.aws.amazon.com/AmazonS3/latest/userguide/bucket-owner-condition.html)
- [GetPublicAccessBlock](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetPublicAccessBlock.html)
- [Conditional writes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html)
- [Ceph 开发版 S3 能力表](https://docs.ceph.com/en/latest/radosgw/s3/)

## 代码变更

1. `createPrivateResultStorage` 在每次前后隐私检查中，先取得同桶正常配置，再对同桶发送错误 ExpectedBucketOwner。只有精确 AccessDenied/403 才接受挑战；成功响应、501、404、签名失败或服务器错误均不能进入对象 IO 或返回成功。
2. 非版本桶检查从仅删除扩展到读、写、删前后。Enabled、Suspended、MFADelete 或非 200 回执失败关闭，避免先写入不可精确清理的版本。配置读取明确要求 HTTP 200。
3. 将 C5 的固定 64 KiB 元数据收集器移到 engine 公共模块，同时用于业务 SDK 和原诊断工具；原脚本导出保持兼容。成功 XML 与错误 XML 均限制字节并销毁流，图片仍走原有有界二进制读取。
4. 生命周期夹具接受调用方提供的同一个真实存储实例。新增 `tests/fixtures/real-private-storage-lifecycle.ts`，只能在显式 Vitest 演练中调用；不从环境变量、默认凭据链或文件自动取密钥，没有自动收集的真实网络测试。

演练入口先跑 C5 只读预检；未通过立即返回 objectLifecycleVerified=false，连 PG 都不访问。通过后使用实际 TLS≥1.2、显式 CA 验证、真实 S3 SDK、调用方独占空迁移库和 `createAiPrivateCandidate`。仅上游 Agent、审核回执和图片是合成样本。顺序为发布/PG登记、条件 PUT 412、对象属主反挑战、匿名对象 403、本人读取/异号拒绝、撤权、保留期内对象仍存在、数据库真实时钟宽限后精确清理及墓碑/额度核对。

该入口尚未在实际存储服务执行。它检查 BPA 配置，但不写桶策略，不产生 BPA 阻止公开授权的行为证据；AES256 回执校验也不能代替管理员提供的加密落盘配置证据。这两类外部能力证据必须另补。即使入口全部通过，deploymentReady 仍为 false，真实 AI 质量、目标环境和真机另验。

入口失败仅抛出固定阶段名，不输出原始 SDK 错误或凭据；保留 PG 发布/清理记录以供定向恢复，不无条件删除对象或绕过保留期。调用方负责持有独占资源并在失败时按阶段复核；入口不创建桶、修改策略、迁移库或清理数据库。

## 本批验证

- 13 个私有结果相关单元文件，233 项通过，0 跳过；含新增 12 项能力边界与 2 项演练入口前置拒绝检查。真实 SDK 反序列化超限响应覆盖 HTTP 200/501；这两项属于合成传输。
- 新独占 PostgreSQL 16-alpine：固定 digest `sha256:7a396fd264a2067788b6551122b50f162bf6136312c7fc9d74381cb92c648382`；容器 `c028d5a3ab521faed2577ace8c725579bb85267dc05c7beda80952491d648eb3`，标签 `ido.owner=c6-0d1f-20260908`，回环 56432，512 MiB tmpfs，明确合成账号。3 项新跨层合同通过，0 跳过，实际等待约 60 秒保留宽限。
- PG 负例确认不登记结果、不扣额度、对象 IO 未发生；正例确认提供的存储实例贯穿原候选发布/读取/撤权/清理，没有回退到夹具内置存储。S3 和上游均为合成，PG 为实际软件。
- 服务端严格类型、新入口/测试专项严格类型、改动 lint、253 模块架构检查及 diff whitespace 检查通过。首次专项 tsc 因 TypeScript 6 要求 `--ignoreConfig` 退出，补参数后通过，未修改项目配置。
- 核对容器完整 ID 与标签后精确移除；未创建持久卷或留下后台服务。依赖仅复用已安装 node_modules，不安装、升级或改 lock。

最后 HTTP 200 收紧后另复验对应单元与服务端类型；数据库业务代码未改，不重复累加 PG 数量。

## 具体缺口与下一步

用户不需要现在理解或提供 S3 参数；已解释为“生成图片的私有存储保护缺失”。不再让用户自行排查厂商接口。

真实 C6 的前置缺项是：一个满足上述合同的、明确授权的独占演练桶及运行角色；公开区域/端点/桶属主；BPA 四项实际拒绝证据、非版本配置、AES256 实际配置和 TLS 信任。若只能新建收费云资源，先给用户可审的服务/区域/预算/数据边界，再由用户决定。凭据只能通过受控内存注入，不发送聊天、不读取用户密码/签名材料。

现有代码可继续做唯一 worker 与私有候选恢复的任务范围隔离，但不能在 C6 真实资源缺失时标为存储已验收或启用实际候选。支付侧真实收款/退款还需商户与准入证据。跨窗口集成由原 UI 窗口选择本分支提交，不自动合并到他人树。
