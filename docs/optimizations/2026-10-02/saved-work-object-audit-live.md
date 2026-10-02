# 旧作品现场核查结果与下一步（2026-10-02）

**2026-10-02 最新进展：** 用户已确认正确存储桶暂无生命周期规则，并已成功启用长期保存；[上线及后续验收](saved-work-retention-live.md)。下文是旧图审计当时的结果，11 件缺图/2 件撤销仍未恢复；无需重复查看同一控制台或执行旧审计。

本次用户提供的 V2 终端截图返回 IDO_SAVED_WORK_AUDIT_OK。读取时间为 2026-10-02 14:29:29 UTC（北京时间 22:29:29），复查时间为 14:29:30 UTC。核查已完成，但长期保存启用条件尚未满足。

## 实际结果

| 项目 | 数量 / 状态 | 含义 |
| --- | --- | --- |
| 明确保存作品 | 13 | 本次固定服务器查到的记录 |
| 已验证原图存在 | 0 | 没有取得与记录匹配的原图 |
| 当前原对象缺失 | 11 | 固定对象键的 OSS 查询明确返回 NoSuchKey |
| 撤销后未读取 | 2 | 按撤销规则跳过，不属于已证实缺图 |
| 可直接恢复候选 | 0 | 不能通过延长过期日期宣称恢复 |
| 生命周期 | 两次 permission_denied | 无法确认是否存在自动删除或归档规则 |

13 条记录均为 expired=true、bindingValid=true、cleanupState=absence_observed、cleanupEligible=true、recoveryCandidate=false。11 件为 active/missing；2 件为 revoked/revoked_not_read，计入汇总中的 unverified。匿名引用及截图摘要见[现场观察记录](saved-work-object-audit-live-observation.json)。

图片缺失仅指已核对的当前对象位置；本次未查其他备份或外部副本，不能宣称所有恢复途径均不存在。absence_observed 表示清理流程记录过对象缺失，不能据此确认由应用清理还是 OSS 生命周期删除。

截图中的 lifecycleStable=false 是两次错误响应摘要不一致。核查实现对错误响应原文计算摘要；拒绝响应可能含不同请求信息。本次没有读到规则正文，所以规则是否发生变化应记为“未知”，不能把该字段解释为规则被修改。

截图报告 databaseWrites=0、objectWrites=0、servicesRestarted=0、paidAiCalls=0、mobileBuilds=0。本地本轮只归档证据、核对规则文档和准备最小权限参考；未执行云端操作。

## 下一步：先查看存储规则

推荐使用已有权限的阿里云账号，打开 OSS 控制台 → Bucket 列表 → **ido-ai-private-staging-34bcd682**（华南 1 / 深圳）→ **数据管理 → 生命周期**。返回完整规则列表；若有规则，再查看其详情，包含启用状态、适用范围/前缀/标签、过期删除天数或日期、存储类型转换。如果显示“暂无规则”，记录该页面即可。本步骤只查看，先不要创建、修改或删除规则。入口参考[阿里云官方控制台说明](https://help.aliyun.com/zh/oss/user-guide/lifecycle-rules-based-on-the-last-modified-time)。

本次 AccessDenied 说明当前核查身份未获准读取规则；尚未确认是缺少 Allow、已有 Deny 还是条件限制。若控制台同样无法查看，由管理员核对身份权限。已准备[单桶生命周期读取权限参考](saved-work-lifecycle-read-policy.json)，仅包含 oss:GetBucketLifecycle，固定账号和桶，不含图片读取、写入、删除、规则修改或 RAM 管理权限。该文件**尚未授予任何身份**；它不是完整控制台权限，也不应替换现有策略。

管理员若选择补权限，应绑定到实际核查所用凭据对应的 RAM 用户/角色，不能凭服务器登录名猜测身份。现有 Allow 无法覆盖匹配的显式 Deny；需要核对原有限制，不扩大为 OSS 全权限。API 操作依据[GetBucketLifecycle](https://help.aliyun.com/zh/oss/developer-reference/getbucketlifecycle)，资源格式依据[OSS RAM 权限参考](https://www.alibabacloud.com/help/en/ram/api-object-storage-service)，授权判定依据[RAM 策略说明](https://www.alibabacloud.com/help/en/oss/user-guide/ram-policy/)。

无需提供 AccessKey 或其他密钥。如果补齐的是当前核查身份的读取权限，再运行已交付的 V2 只读命令取得新回执；权限未改变前无需重复运行。V1 不再使用。

## 主线计划

1. C05 / D05（P0）：确认完整生命周期配置。无生效规则时记录可核对证据；有规则时逐条核对是否覆盖 ai-private-results/ 已保存图片，以及删除/归档对展示的影响。规则调整方案依实际配置确定。
2. 绑定存储证据到正式启用流程，执行候选 API 准备、受控切换和独立复核。仅拿到本次 AUDIT_OK 不构成启用条件；现有准备交付仍禁止 apply/all。
3. 验证“明确保存 → 超过临时有效期仍可读 → 重新打开 → 使用同一作品展示 → 用户主动删除后失效”。旧 11 件缺失作品与 2 件撤销作品不回填为已恢复。若后来发现可靠备份，另行核对归属和图片摘要。
4. 回到原创作/展示同源、山形图案与同模特问题，再优化真实耗时和效果。

本轮没有业务源码变更。既有本地测试证据保留，本轮不重复计数、不把截图核查当作完整端到端验收。**长期保留未上线，旧作品未恢复，两个模块的真机验收仍未完成。**
