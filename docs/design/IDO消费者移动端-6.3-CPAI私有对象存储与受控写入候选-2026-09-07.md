# 6.3-CP AI私有对象存储与受控写入候选

日期：2026-09-07。接续CO私有授权与撤权，完成服务端对象存储适配器候选及受控写入。本批没有启用真实存储、AI流量或主运行时。

## 已实现

- 复用已安装的 `@aws-sdk/client-s3`；内部typed存储接口提供write/read，不返回公开URL或预签名地址。凭据、HTTPS端点、桶、区域和预期桶属主由服务端显式装配，不继承环境中的默认凭据或公开商品桶。
- 每次对象IO前检查桶级4项Block Public Access均为true、Object Ownership为BucketOwnerEnforced、桶策略IsPublic明确false；返回字节或写入回执前再次核验。缺少权限、配置、API支持或返回异常均失败，不能降级为公开存储；所有请求带ExpectedBucketOwner。
- 仅接受服务端生成的本人/任务/内容哈希对象键；PNG/JPEG/WebP元数据与1至8MiB字节约束。写入先复制并核对内容SHA256，防止调用后输入变更；不接收外部URL下载或客户端指定对象键。
- PUT使用If-None-Match=*、ContentLength、SHA256校验和、private/no-store和AES256存储加密请求。不设置公开ACL；SDK maxAttempts=1，关闭区域重定向，不在未知结果/409/5xx后重发。412只允许读取原键并核对实际内容；成功PUT也读回验证内容后才返回存储回执。
- GET以Node流逐块读取，校验精确长度、类型、缓存及加密标记、哈希，限制8MiB和1024块；不调用无界整流读取helper。默认总时限5秒，取消/超时中止请求并销毁流；迟到结果不能继续后续IO。
- 写入回执只是内部对象IO证据，不能代替数据库登记或访问授权。跨层验证CO数据库登记、本人读取、发布前撤权、读取期间撤权和重启后条件写入恢复。

## 适用边界

实际AWS SDK参与命令序列化、签名、HTTP响应解析和错误处理；HTTP处理器、桶配置、对象内容与完成任务状态是显式合成边界。没有连接真实对象服务，没有创建桶、修改IAM/桶策略、迁移旧公开素材或调用生成上游。

现有本地基础设施记录为SeaweedFS 4.29。本次不更换供应商或升级该服务，也不把“S3兼容”当作以上权限API、ExpectedBucketOwner、条件写入、加密和HTTPS已获支持的证明。实际候选服务必须逐项验收；不支持即保持关闭。需要显式私有桶策略；缺少桶策略导致查询失败也不放行。服务端账号最小权限、匿名访问否定测试、端点证书、并发条件写入和加密落盘证据仍待实际环境验证。

本批不注册主API或启动worker，不完成任务状态迁移，不进行图片解码/内容审核，不开放上传API。主worker应在后续以权威任务与登记事务控制发布，不把write返回值当作完成。存储上传途中撤权可能留下私有孤立对象；撤权墓碑继续阻止登记，后续物理清理需处理这些对象。超时/响应丢失也可能已经落盘，不能宣称回滚或自动删除原键。桶配置复核是观察时点，不能替代部署层持续权限治理。

下一项：主worker候选与私有结果登记衔接，然后客户端私有读取/删除；实际桶兼容性/权限验收、孤立对象清理、内容治理与真实输出验收分别推进。

## 验证

新增40项根单元合同：真实SDK签名/头字段、三种MIME、条件重复写入、412原对象校验、409/5xx无重试、配置/能力失败即关闭、长度/类型/哈希/缓存/加密/分块上限、流超时和迟到销毁、迟到PUT不误报成功、输入复制及前后桶配置复核。

新增6项固定AI套PG合同：仅存储不可访问、SDK写入→登记→新仓库读取、登记前进程重启恢复、上传期间墓碑、实际SDK读取期间撤权、桶校验失败不登记。AI套136→142，固定16套557→563；主迁移清单仍93条。

专项严格类型及13项完整检查通过：根3336项、移动843项、API4项；类型、架构、运行时锁、规约、配置、构建及预算通过，lint为0错误/46项既有警告。固定16套563项隔离PG通过，无失败或跳过。

PG报告 `.tmp/postgres-verification/7d92b107-03fe-4a77-a823-6f3858620727/report.json`，源码SHA256 `43d876a0d83a704544c2d27a609534480fb949de30f3cb41eed1e343e2114c44`；专属临时容器 `5dd60203df7466887e851fb7b6bf2cadf69f80d3649d5e20e9a20cb7906138d9` 已移除并确认不存在，deploymentReady=false。提交后 `.tmp/verification-6.3-CP/audit.json` 核对94个开发批次、最终源码与PG一致及原始50WIP/固定引用/依赖/原生配置。

## 协议依据

- [AWS条件写入](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html)：If-None-Match及412/409语义。本实现对未知和冲突只报告失败，不自动重发。
- [AWS PutObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutObject.html)：条件、内容校验和与存储加密字段。
- [AWS Block Public Access](https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-control-block-public-access.html)：桶级阻断配置与权限治理边界。

原始50WIP、固定引用、依赖/原生配置、主API b80/schema0093及主迁移清单保持。真实AI/交易和InternalRelease仍关闭；CB-03的RECOVERY_RPO_RTO_NOT_ACCEPTED未放行。自动化保持删除，最近大规划检查点仍为9/12可行性和9/18当前主App工程候选。
