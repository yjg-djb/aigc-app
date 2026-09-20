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

## 完整账本与当前交付文件核对（18:31 北京时间）

证据：[只读结果](./current-runtime-readonly-evidence.json)。通过既有 SSH stdin 执行一次性审计，不落地远程脚本，不导入或执行部署控制代码。读取文件时限制大小、拒绝符号链接，复核 inode/大小/时间/属主；当前运行状态文件及其私有目录按实际 ecs-user 属主核对，其余交付文件与维护日志按 root 核对。这与两类状态各自的现有实现一致，没有修改权限。

- management-20260913-v2 的清单中全部 80 个文件，其长度和 SHA256 匹配；management-switch-20260913-v2 的全部 4 个控制文件也匹配 delivery.json。当前管理日志的 deliverySha256 与已读控制清单一致，managementActivation.stage=opened，日志 phase=opened、revision=214。
- 应用库强制只读事务读取完整迁移 id/checksum（上限 1001，实际 123 条），按 id 排序后与本地 managementAppRuntimeMigrations 逐项完全一致，末项为 0123_management_account_domains。没有发现迁移账本分叉。这里只证明账本，尚未验证所有实际表结构、账本外依赖、运行角色权限、订单归属计数或数据量。
- 身份库另一只读事务确认 consumer 域空闲 300 秒、最长 600 秒、access 60 秒、刷新令牌轮换开启、重复次数 0。store/platform 域均空闲 1800 秒、最长 36000 秒、access 300 秒；master 单独存在。本次只投影域的启用状态及这些期限字段，没有读取用户、密码、令牌或客户端秘密；不代替完整域/客户端配置与覆盖值审查。
- 审计前后运行状态和部署日志原始字节不变；状态仍 ready、pending=null、revision=1805。没有获取任何锁，不能把两次相等当作持锁快照或维护期间不变的承诺。
- 从当前源码确认业务部署锁为 /var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867/lock，日志为同目录 progress.json；运行 supervisor 的 owner.lock 是另一层现有资源所有权锁，不能混为一把或另建替代锁。本次未尝试获取锁，未证明当前无持锁者。

当前版本两份清单已完整比对，但历史控制链所有上游交付的递归验真、有效 systemd 配置核对及锁持有者核对仍待完成。下一步按当前管理控制链准备会话维护操作层与真实隔离演练；不得调用历史升级/恢复入口，不直接 SQL 更新登录期限。维护窗口尚未执行，30/90 天仍未应用。

首次只读审计因把 ecs-user 状态文件误按 root 校验而停止；核对现有属主实现后仅修正审计器的精确路径要求。第二次因使用 API 风格的期限字段名而查询失败，随后只读检查 information_schema，改用实际 sso_idle_timeout/sso_max_lifespan 完成查询。两次失败均未写入数据库或服务器配置。

## 服务启动配置与重启阻断核对（同日后续）

systemctl show 的实际 ExecStart 和 ExecStopPost、recovery ExecStart 均指向 management-20260913-v2/runtime/linux-runner.py，executionId 和 authority 与记录一致；主服务 active/running，恢复服务 inactive/dead。两服务实际 drop-in 列表均只有既有 80-ido-login-theme.conf 与 90-ido-ai-experience.conf。本次未逐字比对完整 unit 文件，不据路径一致宣称全部 unit 验真完成。

lslocks 观测到 supervisor PID 2896903 持有 /var/lib/ido-mobile-candidate-v1/owner.lock；未见命名的业务部署锁路径，但输出包含无法解析路径的条目，因此不能据此证明部署锁空闲。没有尝试获取任何锁。

当前控制脚本引用的 management-restart-control-20260913-v1 脚本/清单摘要，及其引用的 api-result-recovery-20260913-v1 脚本/清单摘要，均与实际 sha256sum 相符。更深层历史链与这两份上游清单的全部子文件仍未递归验证，未执行它们的 operator/load_control。

### 新发现：当前版本的启动审核证明已过期

当前只读启动器 api-start.mjs 的 probeId=71cde990-3a06-431b-b13f-90690f2a5fc0，与已读上游派生记录相同；其公开 acceptanceId=f6d938d899d14c6a68756f17777200070e8eb48ba3ff5588809f9b212fff9803。对该单条记录使用强制只读事务查询，found=true、allowed=true、completedAt=2026-09-13T15:16:48.238481Z、freshWithin24Hours=false。没有读取访问密钥来重算 scope，以上绑定依据当前启动器和派生记录。

已进一步直接读取运行中 API 镜像 /app 内源码确认：agent-app-host 启动调用 resources.preflight，资源检查调用 review.preflight，再调用 assertAcceptance；仓库查询要求 completed_at 在过去 24 小时内。启动器绑定的现有证明不满足该条件。服务当前健康不能证明重启可用；不能先停服务再发现门禁失败。没有执行重启来验证失败，也未声称所有现有业务均正常或均受影响。

处理顺序调整：先准备符合现有预算和审批的当前版本审核证明更新方案及启动绑定方案（旧记录不改日期，门禁不放宽）；确认维护窗口和恢复余量覆盖有效期，再进行会话维护。旧 renew-startup-review.py 固定历史进度摘要与调用次数，不能重放。当前只增加本地维护流程的 verifyRestartPrerequisites 前置检查及故障回归，未调用审核服务、未续期、未改启动配置、未停服。
