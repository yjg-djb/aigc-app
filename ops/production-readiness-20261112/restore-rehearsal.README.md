# 0149 逻辑注销与隔离双库恢复演练

本实现补齐独立于业务库和身份库的注销日志、API 生命周期接线、恢复基准绑定、日志完整性校验，以及可实际执行的本地恢复演练。**不代表已经装到线上，不代表异机灾备已验收，不会自动恢复旧库或自动开放流量。**

## 执行与证据

在仓库根运行 `python -B ops/production-readiness-20261112/restore-rehearsal.py --local-synthetic`。它只接受本地 Docker socket/命名管道，使用文件内固定的现有镜像，不 pull、不 build、不发布端口，不接受生产 dump、生产目录、真实凭据或远程端点。

脚本创建唯一标签标识的临时 PostgreSQL、Keycloak 和日志卷。数据都是合成数据，身份管理实际使用现有 Keycloak 删除集成。API 测试镜像只提供既有依赖，运行源码来自只读挂载。清理前复核镜像、标签、名称、网络、挂载和端口，仅删除本次创建的资源。

演练包含：

- 安装完整 `0149_ai_experience_admission` 业务结构、真实 Keycloak 26.7 身份结构，建立保留账号和待注销账号、作品、地址、私有图片、已付款订单及 AI 计费记录。
- 停止身份写入方，确认没有 API/Agent 等其他写入方，再分别取得两个库的只读导出快照；读取所有非系统表的行数和内容指纹，使用已审查备份模块 AES-GCM 加密 dump，认证元数据绑定两个 dump SHA、日志基准、快照开始时间。
- 重新启动原身份服务，运行实际注销 worker：先持久记录身份映射，再删身份、执行现有业务逻辑注销、记录独立完成事实。
- 验证全部密文后，恢复到另一套隔离 PostgreSQL；启动恢复后的 Keycloak 前比较所有表行数和内容指纹，不能用服务健康状态替代数据对比。
- 从原实例取得的最新日志 checkpoint 核验恢复日志；执行实际身份删除与业务注销重放，并再次重放验证幂等。已注销账号无法登录，保留账号可登录，订单和计费指纹不变，私有图片已撤销、作品已下架。身份冲突、未完订单冲突必须拒绝。

输出在 `.tmp/production-readiness-20261112/restore-rehearsal-result.json`，记录实际镜像、源码 SHA、表数量、指纹和未验收边界。合成两个逻辑库位于同一个临时 PostgreSQL 集群；这不能替代正式两个数据库容器的停写协调、异机取回及恢复时长验收。

单元故障回归在 Linux 无网络 Node 容器执行 `node --test /repo/tests/ops/account-deletion-recovery.test.mjs`。给 `/test-journals` 私有 0700 tmpfs，仓库只读挂载 `/repo`，不挂 Docker socket或生产目录。Windows 路径权限和目录 fsync 不作等价证据。

## 服务运行时接线

`mobile-native-auth-runtime.ts` 已调用 `loadAccountDeletionRecovery` 并把独立日志交给实际注销 worker。安装端须完成以下具体绑定：

| 项目 | 要求 |
| --- | --- |
| `ACCOUNT_DELETION_RECOVERY_REQUIRED` | 正式启用设为 `true`；缺配置、缺基准、错误 key 或不安全权限将拒绝启动。全缺配置且未要求恢复保障时，仅保留旧环境兼容，不能声明恢复保障已启用。 |
| `ACCOUNT_DELETION_JOURNAL_DIRECTORY` | 独立持久 Linux 目录，容器内绝对规范路径，API 运行 UID 所有、0700；不在 Git 仓库或数据库数据卷内。目录及所有父目录不得是符号链接或组/其他用户可写。只给 API 此目录写权限。 |
| `ACCOUNT_DELETION_JOURNAL_KEY_PATH` | 独立只读 credential 文件，API UID 所有、0400、单链接、规范绝对路径；内容恰为随机32字节 key 的44字符标准 Base64，无换行。不放日志目录、不放数据库备份、源码、环境变量值或发布包。 |
| `ACCOUNT_DELETION_JOURNAL_SCOPE` | 本次生产部署身份的固定64位小写十六进制 SHA；升级不能随机更换，不与测试环境共用 key/scope/目录。 |

建议容器路径 `/var/lib/ido-account-deletion-journal` 和 `/run/credentials/account-deletion-journal-key`，最终必须以实际运行 UID、挂载根和部署清单固定绑定。本次没有创建真实 key 或目录。镜像中仅新增源码不等于已启用；发布清单还须增加对应持久挂载/credential 和以上非秘密配置。

首次安装流程由部署控制器执行：关闭准入，停止所有写入方和注销 worker，保存现有备份；核查不存在进行中的注销或其他业务写入。在已建立安全目录和独立 key 后，用 `createAccountDeletionJournal(...).initializeCoverage()` 显式建立基准。该方法只允许空日志初始化，已存在基准只能返回原值，不能把旧杂项目录静默收编。它本身不控制服务器停写，安装控制器必须验证停写事实。然后建立并认证**启用基准之后**的一组双库备份；在 worker 已强制使用日志且备份/日志独立保管验证通过后，才开放准入。

## 持久性、幂等与缺口处理

日志中身份映射以 AES-256-GCM 加密，认证域绑定格式/scope/request/stage。每份 intent 和完成事实采用独占临时文件、文件 fsync、不可覆盖硬链接、目录 fsync；完成事实绑定原 intent SHA。文件0400，敏感身份不写操作日志。只有 intent 落盘成功才能调用身份删除。重试同一请求必须匹配原身份；完成事实不能覆写。若恰在硬链接发布与临时文件清理之间崩溃，只在目标GCM/AAD认证通过、本私有目录恰有一个合法同inode临时文件、总硬链数恰为2时清理临时链接并目录fsync；外部硬链接或歧义仍拒绝。

如果业务库事务已提交、独立完成记录尚未写入，下一轮依据原请求及原 `deletion.completed` 数据库事件补记**原时间和 counts**。数据库和日志不一致时 fail closed，不猜测完成。普通轮询只处理待补记记录；首次启动或目录纳秒修订变化时重新校验目录，其余轮询复用 pending 缓存。恢复验收仍全量认证所有记录。

intent 代表已越过冷静期、即将执行的不可逆注销决定，不能因为缺 completion 就把恢复账号重新激活；恢复器同时处理这类未完成 intent。恢复专用准备函数核对原主体/请求和现有业务阻断项，不能复用会“撤销申请并恢复 active”的普通到期 claim。沿用当前逻辑注销语义，不启用已搁置的物理擦除 candidate。

## 恢复范围与日志新鲜度

**新增日志无法追回此前已被抹除的身份映射。** `baseline.coverage` 是加密不可覆盖的起始界线。只有备份认证元数据中的 coverage ID/scope 匹配、快照不早于该基准、且两个 dump SHA 与实际字节一致，才能进入重放。启用前备份仍保留，但自动重放将拒绝；空日志也不能免除这一要求。

每次备份/演练或事故前关闭准入后，须从当时的完整日志生成 `journal.checkpoint()`，把含 coverage ID、scope、intent数量、完成数量和内容 SHA 的 checkpoint 存入**独立且认证的保管位置**。恢复时将该最新 checkpoint 交给 `replayAccountDeletions`；不能从待恢复日志重新计算一个“期望值”。截断、遗漏、较旧日志或未完成事实版本都会不匹配并拒绝。恢复器无法自行知道独立保管方是否也提供了旧 checkpoint，因此最新日志/最新 checkpoint 的异机取回链必须在正式演练中验证；同一磁盘快照中的日志+checkpoint不构成这项证明。

独立日志包含恢复所需的加密身份标识，保存期限须覆盖仍允许恢复的备份，不能先删事实后继续允许恢复旧备份。默认不提供日志清理/重建基准/自动换 key 接口。key 丢失、日志丢失、独立 checkpoint 无法确认新鲜度时保持准入关闭，不能改成空日志或重新初始化来通过验收。

## 正式恢复仍须完成的验收

- 实际双库所有写入方（身份、API、Agent、回调、清理、保留策略、定时作业）停写，分别取一致性快照；校验真实源/目标身份，目标完全隔离，绝不覆盖当前服务卷。
- 新机器取回解密 key、最新日志及独立 checkpoint；只用原主机 `systemd-creds --with-key=host` 密文不能证明原机损坏后可恢复。
- 恢复全部数据库、验证表和关键业务指纹，再重放注销事实；确认账户访问被阻断、作品/个人数据撤销，订单、退款、计费保留。
- 私有图片撤销不是 OSS 对象已物理消失；后续既有清理 worker 要有独立的对象缺失证据。支付外部状态需对账，不重放支付/退款指令。
- 演练失败不开放准入、不自动数据库回退；发布回滚只退代码时也须与当前数据库结构兼容。隔离恢复结果经人工核验并取得正式切换授权，才可安排上线。

本次 `productionAccepted=false`、`offHostKeyRecoveryTested=false`、`externalObjectsDeleted=false` 均需保持如实记录。
