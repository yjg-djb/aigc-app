# C5 实际私有存储连接检查

2026-09-08；基线 `b947d158357d28325a2a6c7a7de0bbd057437550`；独立分支 `codex/parallel-c-round4-20260908`。本轮终点是**实际固定存储软件不满足候选强制能力的可复验证据**，不是对象业务链成功。

## 核对结论

既有 `server/engines/ai-private-result-storage.ts` 已完成显式S3配置、HTTPS、SigV4、ExpectedBucketOwner、隐私检查、条件PUT、内容验证与精确DELETE/HEAD；0102已持久化storageIdentity。不存在OSS实现或私有存储环境变量装配。`createAiPrivateCandidate`复用同一个存储实例；唯一 `server/worker.ts`仍使用通用generation service，没有私有候选注册。主worker的通用过期恢复不可与私有恢复同时处理同类任务，本轮未修改worker/bootstrap或再造组合根。

CU/CX此前使用真实SDK但合成S3传输；本轮使用本机已有的实际SeaweedFS，不将过去合同重复记为新连接。总控同意：关键能力不支持时停止对象业务闭环，交准确阻塞及只读检查，不绕过或模拟成功响应。

## 实际软件与结果

固定镜像 `chrislusf/seaweedfs:4.29`，实际使用digest `sha256:f16591b02e7a1d79dca57801405eec2c784711436edf65c0aa6394ef52800a3e`，软件日志版本 `4.29 1355c7a10`。专属容器 `ido-c5-seaweed-5682-20260908`，最终ID `5b4b124e70063f31b01fb73ad03aa7dbbf7b633ec3b6afd56c3bd6c1d9d8ebb3`。仅发布 `127.0.0.1:56436→8334` TLS端口；新生成一天有效的合成IP SAN证书，显式CA校验且不关闭证书验证；存储数据在专属tmpfs。未拉取/升级镜像、未用真实secret/AI/provider/云桶。

| 检查 | 真实HTTP/结果 | 判断 |
| --- | --- | --- |
| GetPublicAccessBlock | 501 / NotImplemented | 四项BPA强制证明不支持，首个写入门禁阻塞 |
| PutPublicAccessBlock（仅一次专属桶准备阶段） | 501 / NotImplemented | 无法通过配置补齐，检查器本身从不调用PUT |
| GetBucketOwnershipControls | 200 / BucketOwnerEnforced | 该配置可读，不代表属主断言被执行 |
| GetBucketPolicyStatus | 200 / IsPublic=false | 该配置可读 |
| GetBucketVersioning | 200 / Status、MFADelete均缺席 | 本次配置未启用版本 |
| 同桶错误ExpectedBucketOwner查询ownership | 200 | 未按错误预期属主拒绝，第二项阻塞 |
| 无签名匿名查询ownership | 403 | 该匿名管理请求被拒绝；不是对象匿名读的验收 |
| 既有adapter实际write尝试 | AI_PRIVATE_RESULT_STORAGE_UNAVAILABLE | BPA检查失败关闭，没有登记或返回写入成功 |
| 尝试对象精确HEAD | 404 | 未观察到本次对象写入 |
| 错误storageIdentity实际adapter write | AI_PRIVATE_STORAGE_IDENTITY_MISMATCH | 本地身份防漂移拒绝 |

探测中的 `000000000000`、错误挑战 `999999999999` 是显式合成预期值，不是实际云账号归属证据。桶 `c5-private-rehearsal`、region `us-east-1`、endpoint `https://127.0.0.1:56436`，storageIdentity `s3-v1:ae0a17f9f5f1a826ed87d56454b771b0dc6647c240ac7e23130732369d5d6da7`。专属准备阶段用SDK创建桶、设置ownership及只拒绝不安全传输的策略，BPA配置尝试失败；没有修改任何已有环境桶策略。

最终安全报告 `.tmp/c5-storage/report.json` SHA256 `a69dbb1eeab614e6f0f3f5833d933c04a0834f4a6d1657a856f628d86978c9af`；最终源码重复运行结果相同。报告仅状态、错误码及非秘密身份摘要，不含凭据/证书私钥/原始响应。首次容器启动时PowerShell拆分未引用的点号参数导致服务退出；已核验退出容器并精确移除，所有正式证据来自修正引用后的最终容器，不将首次ECONNREFUSED误记为vendor能力失败。

**未执行或宣称成功：** 实际对象write→PG登记→授权read→跨账号拒绝→撤权→精确cleanup。由于BPA及属主检查阻塞，没有创建PG、重复跑CX模拟业务，或用合成隐私响应包裹Seaweed来制造成功。AES256加密落盘、IfNoneMatch竞争、对象匿名读否定、真实账号隔离和删除后无版本证明仍未获得实际软件证据。

## 操作者可复用的只读检查器

新 `scripts/verify-private-storage-connection.ts` 导出 `verifyPrivateStorageConnection({mode:'read-only', config, ca?})`，无CLI入口、无自动环境文件读取或默认凭据；可由固定Node直接import。只接受read-only，其他模式前置拒绝。默认和唯一模式均不创建桶、不改策略、不写删对象。最多5次签名GET和1次匿名GET，逐次deadline（默认5秒，上限30秒）、无SDK重试、无区域跳转、TLS≥1.2、验证CA/主机名；调用结束关闭连接。输入及可选私有CA由操作者自己的安全进程在内存提供，不通过命令行或报告输出密钥。

```ts
import { verifyPrivateStorageConnection } from './scripts/verify-private-storage-connection.ts';
// 从操作者已经持有的受控目标和内存凭据构造，不在源码填写真实密钥。
const report = await verifyPrivateStorageConnection({
  mode: 'read-only',
  config: { endpoint, region, bucket, expectedBucketOwner, credentials, timeoutMs: 5000 },
  ca: privateCaPem, // 公共可信CA可省略；不能用rejectUnauthorized:false
});
// 只持久化report；不要持久化config或原始SDK异常。
```

公开参数合同：endpoint必须是HTTPS根origin、无用户名密码/query/hash；region为1–64位小写字母数字或连字符；bucket为3–63位小写字母数字/连字符且首尾字母数字；expectedBucketOwner为12位数字。credentials显式含accessKeyId/secretAccessKey，可含sessionToken。身份摘要绑定endpoint/region/bucket/expectedOwner/布局，轮换凭据不会改变身份。目标是调用者明确授权的同一个桶，属主反向挑战只改变ExpectedBucketOwner，不切换桶或账号。

输出 `checks` 包含四项配置检查、错误属主挑战、匿名管理请求否定；`observedReadChecksPassed`仅表示本次这些读取检查通过。**无论检查是否通过，objectLifecycleVerified和deploymentReady永远false**，不宣称存储平台或部署就绪。异常名称采用固定允许名单，不复制原始异常message、任意vendor名称、headers或凭据。匿名响应只取HTTP状态并销毁流。

当前固定Seaweed再次配置BPA仍会501；不能靠换一个桶名或填入公开参数使其就绪。下一步须由存储负责人提供满足这些强制语义的实际服务/版本和归属证据，再在单独授权的演练桶执行对象业务闭环。本轮未擅自更换厂商或升级软件，也没有给当前不满足要求的软件追加兼容降级实现。

## 权限与后续验收范围

只读检查账号至少需要目标桶的 `s3:GetBucketPublicAccessBlock`、`s3:GetBucketOwnershipControls`、`s3:GetBucketPolicyStatus`、`s3:GetBucketVersioning`。错误属主应返回403，匿名查询不能泄露配置。权限依据：[GetPublicAccessBlock](https://docs.aws.amazon.com/cli/latest/reference/s3api/get-public-access-block.html)、[GetBucketOwnershipControls](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetBucketOwnershipControls.html)。

后续真正的对象运行账号另需目标私有前缀的 `s3:PutObject`、`s3:GetObject`、`s3:DeleteObject`；精确缺失HEAD所需的桶可见性应按策略审查，不能把403当404。AWS明确HEAD缺失对象是否返回404取决于ListBucket权限，见[HeadObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_HeadObject.html)。部署管理账号负责预先配置隐私/ownership/显式非公开策略，运行账号不需要改策略/改版本/CreateBucket权限。不提供未经实际IAM否定测试的“最小权限已验收”结论；非版本桶、AES256、条件PUT及ExpectedBucketOwner均为现有adapter强制要求。

后续唯一worker的候选启停/范围隔离仍由总控设计，不能仅注入环境变量就认为完成接入。本轮没有改共享bootstrap/worker/API表/PG政策或mobile/native配置。

## 有界验证与交付

新增 `tests/unit/private-storage-connection.test.ts` 4项检查器合同通过（1.25秒）：只读命令及固定目标/期限；501及忽略属主分别报告；写模式/HTTP端点前置拒绝；错误脱敏与连接关闭。单元传输明确模拟，只验证检查器自身，不计作真实对象证据。初轮mock误用SDK类名、Node HTTPS named export模拟未生效，已改实际类型和明确HTTPS端口；最终严格TypeScript与lint通过，没有削弱生产安全条件。

原50份WIP切分支前后逐路径状态/字节/SHA256未变；本轮仅交检查器、4项单元与本文。固定依赖复用，无pnpm包装器、安装或lock改动。实际专属容器及合成TLS私钥在交付前精确清理，保留非秘密安全报告；未留下后台服务。

## 预审P2修复：元数据响应字节界

总控预审指出初版只有请求deadline，默认SDK collector可能在deadline内无限收集元数据成功/错误响应。追加修复仅对本诊断S3Client显式注入 `collectPrivateStorageMetadata`，每次固定分配64KiB缓冲区，接受Node二进制Readable并在复制前检查累计字节；超过64KiB立即destroy，返回固定脱敏名称/message `PRIVATE_STORAGE_METADATA_LIMIT_EXCEEDED`。其他流类型/读取错误归为 `PRIVATE_STORAGE_METADATA_STREAM_INVALID`，不回传原始错误内容。使用固定缓冲区而非逐chunk数组，碎片数量不增加保存开销。成功/失败路径均销毁流，原5–30秒deadline仍保留。匿名诊断仍仅读状态并销毁响应，不收集body；未改业务adapter、权限、隐私或TLS条件。

新增 `tests/unit/private-storage-metadata-collector.test.ts` 6项实际流合同：精确64KiB小块通过；单块超限；累计超限且不发送EOF的PassThrough立即拒绝/销毁；源流异常脱敏；真实S3 SDK在HTTP200及501两条无网络响应反序列化路径均使用collector并拒绝超限。并非仅mock client.send验证实现。原4项检查器合同增加精确collector注入断言，合计**10项通过**，严格TypeScript/lint通过。原Seaweed501/属主报告保留，未重建服务或把旧真实报告标作修复后的重新运行结果。
