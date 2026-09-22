# 持续 AI：启用流程与服务器配置交付准备

实际完成日期：2026-09-23（接续 09-22 主线）。基线 c9f1fafd3；回退标签 `checkpoint/ai-activation-before-20260922`。本轮没有服务器写入、付费调用、手机安装包构建或上传。

## 已完成

`server/candidates/ai-operations-activation.ts` 将精确 0138 上的运营 schema 安装、原作用域核对、四类新绑定、维护审计、单次审核和正式额度启用接成一个维护操作。安装和初始登记同事务；已撤销模型作用域、原审核缺失、旧 probe 重用、过期或超过 30 分钟的维护窗口均拒绝，不留下半安装 schema。

启用前只有一次审核容量，对话/图片/视觉均为零；原对话和模型日期、使用数不改。调用真实 SafetyReviewService 和持久化审核 journal；供应商实际返回 allow 且新账本接受证明成立后，才写入目标月度容量。审核不确定、拒绝或宿主检查失败会暂停本意图，保留调用账本；同一请求不发第二次付费请求，不能用新意图覆盖失败账本。清理允许在原截止时间后关闭，但不能重新启用；管理员已修改的版本不被旧维护意图覆盖。审计明确标为 maintenance、actor_id=null，不冒充用户登录。

维护窗口只限制本次运维写操作，**不是用户 AI 服务有效期**。正常持续服务的月度账本没有原来的短期试用到期机制。

真实隔离 PostgreSQL 上 5 项检查通过：先审核再启用、原试用记录不变/同键重入、供应商回复不确定、宿主条件丢失、模型撤销/维护到期以及审核拒绝。供应商及宿主检查为明确测试替身；不能据此声称执行了阿里云审核或 Linux 宿主整链。服务端类型及本轮 ESLint 通过。首次将安装收进同一事务后，测试仍期待保留关闭 schema 而失败；已更正为断言整个 schema 不存在并重跑通过。

## 已封存的实际文件

API/Agent 服务源码仍为 `1add9f39623040ee584253603476624e3a4c8769`；本轮维护模块尚不在这些服务镜像中，必须由最终已验证维护交付单独加载，不能假设容器内已经存在。本轮没有重建服务镜像。

| 文件 | 字节 | SHA256 |
| --- | ---: | --- |
| api-image.tar | 85742592 | 5bf94d003ea46e4adf66cfb35d71656d0c6bfea533d7bfd5689f5cc14ee8e547 |
| agent-image.tar | 90470400 | 6f08f8843b31e2aaa5916360484e984ac93b01779fe69b49e473649a1c539c13 |
| ai-operations-runtime-20260923-v1.tar.gz | 3420395 | 39d85d90bf5225d5b64fbc7665189a0f2e5313582f7c19a3b6b81e9b56cd3bbf |

前两份在 `.tmp/ai-operations-services-1add9f396/`，配置归档在 `.tmp/`；配置目录 `.tmp/ai-operations-runtime-20260923-v1/`。镜像 ID 与上一阶段 `ai-operations-services-prepared.json` 相同。

`ops/management/derive-ai-operations-runtime.py` 从当前 phone-login 固定父清单逐文件验哈希，派生 90 文件，替换两服务镜像、运营开关、API 源码契约与平台网页。登录主题/身份权限、旧额度及素材访问 TTL 保持原值；更新实际镜像归档映射，避免父清单仍指向旧镜像。完整派生结果重复一致；篡改父清单/模板/网页被拒绝。实际新 API 镜像在断网容器内读取新 root-owned 0444 契约，通过源提交与摘要校验。

- 目标目录：`/srv/ido-mobile-candidate-v1/ai-operations-20260923-v1`
- manifest：`dace9e2bcf999662e206c9673edb18d1f4b9e879133de5cfcd4fd2648ce86855`
- template：`3ee7b5f8a156f246c1a9dd251b6ed1a5377520411601779d7325e8165437a52c`
- 新 probe ID：`1ed0bab1-2ae0-4c04-9310-947f697ad008`
- 待产生的 acceptance ID：`201cd4a072739528953e02fdb8f06a20650dc28aff6f0918bc5eb1e81f2672de`

上述 probe/acceptance **只是新意图标识，尚无真实审核结果，不能拿作启动证明**。归档保留父历史操作文件供核对，禁止运行旧的 allowance/review 安装或续期脚本完成本次启用。最终启用必须走新的维护操作及其批准范围。

## 当前主线位置及剩余项

已到“本地服务器配置/镜像归档准备完成、维护启用数据库链验证完成”。尚未完成宿主统一执行器的实际集成和交付：要将已验证目标选择/排他锁/停写/双库备份恢复接到 assertHostClosed，再连接本轮维护模块及服务切换。当前 API+Agent 的新配置不能先直接启动；新 schema/绑定/新审核都尚未上线。

用户已回传 `ops/management/ai-operations-target-readonly.sh` 两段命令结果。主服务 active、恢复服务 inactive/exit0，两者实际 ExecStart 均为 phone-login-20260922-v1 的 linux-runner.py，固定 executionId/authority 匹配，两个预期 drop-in 均存在、NeedDaemonReload=no。父 manifest、template 和默认 PNG SHA256 三者与本地固定输入完全相同。完整观察记录在 ai-operations-target-observation.json；截图未包含采样时间，不能把服务启动时间当作观察时间。此前请求的这两项信息已收齐，不应重复要求用户运行相同命令。

上述用户终端观察用于固定准备方案，不代替执行时实际排他锁、权限、完整文件清单、容器状态和双库备份检查。模特原文件存在不代表 revoked 素材登记已恢复。SSH 和浏览器通道此前失败，本轮未重复无变化连接尝试。

当前目标证据已匹配：下一步完成统一宿主接线，固定最终维护交付和外部动作范围，按所需具体许可进行上传/安装/维护、新激活审核、默认模特新素材登记/审核。旧 revoked 模特素材不得改回 available，不能复用过期授权。再跑真实创作→展示→结果回读/积分/重新进入。平台预算是调用次数保护，人民币金额硬上限和费用对账仍未完成；展示链路目前仍未恢复，手机旧包不会因本地源码改变。

Git 回退只能恢复源码；本轮新 schema、绑定、审计或未来服务状态不能通过 Git 还原。执行后的失败优先关闭并保留新账本，不自动覆盖恢复数据库。
