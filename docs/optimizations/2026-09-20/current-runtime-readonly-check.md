# 当前运行版本只读核对

2026-09-20 16:40–16:42（北京时间）。本次从历史连接诊断任务找回既有 SSH 身份文件和固定 known_hosts，保留 StrictHostKeyChecking=yes、UpdateHostKeys=no、ed25519 和 BatchMode。没有读取或输出私钥，没有上传、部署、停服、创建管理员或改配置。

## 实测结果

- SSH 到既有 ecs-user@47.115.73.81：8 秒连接超时，尚未进入认证阶段。没有取得部署锁、运行模板摘要、清单摘要或身份卷的新证据。
- 正常 TLS 校验、无认证读取 `/mobile-candidate/app-api/api/health/ready` 成功，返回 ok=true、status=ready、schemaCompatible=true、schemaLedgerStatus=ready。
- 健康接口报告 releaseSha=`a510a52c08cd51b2e69dc367523cf200d86aea96`，expectedSchemaVersion 和 databaseSchemaVersion 均为 `0123_management_account_domains`。
- 本地 Git 确认该 SHA 存在，提交标题为 `Accept verified Alipay query JSON labeled as HTML and inspect original test payment`。这只是服务自报版本与本地提交的对应，不是对容器文件完整性的验真。
- checkip.amazonaws.com 与 myip.ipip.net 的独立 IPv4 查询均返回当前出口 `113.84.128.116`。历史诊断中已放行的出口为 `14.31.17.39`；本轮未读取实际安全组，不能断言当前规则仍与历史一致，也不能认定网络过滤的具体位置。

## 对主线的影响

公开 readiness 补齐了前次普通 health 没有给出的版本线索：线上自报仍是 0123，不能将本地 0138 定制下单和商家生产图下载测试当作线上完成。公开响应不能代替完整迁移账本、校验和、数据量、权限和存储身份核对。

旧运行服务的精确 schema 检查会拒绝 0138，已有隔离测试覆盖这一点；不能只升级数据库而保留旧 host。业务源码和数据库必须沿已记录的兼容部署方案共同准备，参见 [迁移前置条件](./designer-order-migration-prerequisites.md)。

登录 30/90 天维护也仍缺当前主机控制链绑定。健康接口的 releaseSha 不等于维护流程要求的 runtimeSha256、manifestSha256；不得把提交 SHA 或历史 pin 填入这些字段来绕过核对。本轮没有连接真实主机操作层，也没有执行真实备份恢复演练。

## 下一步

1. 用户只读核对实例实际关联安全组是否允许当前出口访问 TCP 22；已提出该问题，尚未收到结论。不要按历史截图假定现有规则，不开放任意来源。
2. 连接可用后，以原身份及主机校验读取当前控制链、运行清单、身份卷及完整迁移账本；不执行历史维护脚本或部署命令。
3. 用新证据准备受控操作层和隔离演练，再提交具体维护窗口。当前没有可批准执行的维护交付，30/90 天仍未应用，真实店铺账号验收仍待办。

本轮只新增事实记录，不修改业务或维护代码，因此不重复运行上一轮 81 项工具测试；其通过结论仍仅属于此前代码和本地模拟。

## SSH 恢复及实际挂载核对（同日后续）

用户补充当前 113.110.146.128/32 的安全组规则后，连接从超时变为公钥拒绝。用户提供的 sshd 日志明确显示 correct key but not from a permitted host，authorized_keys 第 2 行仍只允许历史来源。用户按带备份的命令追加本次来源后，原密钥及固定 known_hosts 严格校验的 hostname 成功返回 ido-staging-app-01。此结论替代前文连接阻断状态；不是更换或重建密钥。

随后只读 Docker 元数据与现有控制源码，确认：

- 当前 API、agent 及 identity-db 启动文件挂载于 /srv/ido-mobile-candidate-v1/management-20260913-v2/release/34bcd68236c945dcaa6c181b1d505867；候选容器均报告运行约 6 天，两个候选数据库报告 healthy。
- 当前目录 ai-deployment-manifest.json 的实际 SHA256 为 d814700ff464f393686a180b83a0bd6765cc3c3ee8230eef6f293a73909fb150，与 management-switch-20260913-v2/switch-management-runtime.py 中 AFTER/MANIFEST 常量一致。这里只比对摘要和路径，尚未完成递归控制链及清单内全部文件验真。
- 公开部署状态 /var/lib/ido-mobile-candidate-v1/state.json 报告 revision=1805、status=ready、pending=null，runtimeTemplateSha256=ee439bbc2ec17aa0f39e1976fe04a53990172ae8c959f84ce7e940657de98473，authoritySha256=9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6。
- 状态中的身份卷 ido-mobile-candidate-v1-34bcd68236c945dcaa6c181b1d505867-identity-db 与实际容器 /var/lib/postgresql/data 的可写 volume 挂载名称一致。

上述为分次只读观测，不是持锁的一致性快照；状态摘要不能直接当作维护流程 runtimeSha256 的既定定义。后续须验证当前控制链、持久日志与锁归属，明确绑定字段语义，并核对完整数据库账本后再准备真实操作层。没有执行任何历史切换脚本、解密凭据、创建管理员、停止服务或改数据库；30/90 天仍未应用。
