# 第11轮数据库只读观测

运行目录预览已由用户返回成功，记录在 `observed-runtime-preview.json`。本步只读取正在运行的第10轮数据库，以补充数据库身份、完整迁移账本、四张表结构及任务计数的证据。它不写候选目录，不停止 writer，不迁移或清理数据库，不切换服务。

## 固定来源与绑定

- 业务来源固定为 `631f201c90eafcd9560931a756e0b5f4a7f4556c`，旧 API 来源为 `185e140a586dbfd07561ea8b4ee8efc74b1aa9fb`。
- 从两个固定提交的 `designerOrderIntentsMigrations` 真实模块闭包独立导出127项 `{id,checksum}`，逐项一致，末项为 `0138_designer_order_intents`。闭包包含71份TS及6份SQL资源，实际加载69份TS；没有执行 bootstrap、install、initialize 或 up。详见 `database-ledger-evidence.json` 和 `derivation/export-migration-ledger-v3.cjs`。复现脚本使用已安装的 Node/TypeScript，固定了本机路径；只向全新输出目录写公开源码。
- 证据中 `ledgerCanonicalSha256=50422f…` 按 JSON.stringify 的 `{id,checksum}` 插入顺序计算；collector 采用递归排序键的紧凑 UTF-8 JSON，得到 `ad3d22ef…`。两者内容相同，不能直接比较不同序列化算法的摘要。
- `database-observation-inputs.json` 包含127项账本、四表catalog、26项计数的固定SQL和87个来源文件摘要。它不包含安装SQL、密码或数据库内容。导出器从完整提交读取工具并逐项核对固定业务提交的来源文件，不打包工作区WIP。
- collector 精确绑定第10轮 manifest/template、当前owner state、第10轮 authority `646b6fb32a51d63df74680d74cdf82c2639895190d230b14da28f5e008d4e946`、app-db容器/镜像/卷/网络。旧第9轮 authority `9ac393…` 应被拒绝。校验依据是第10轮 derive-runtime.py/switch.py 的正式状态转移。
- 三个固定文件及每层父目录以持有FD读取，拒绝不安全权限、链接、替换及前后变化。Docker仅查询有限投影，查询前后核对数据库绑定；不读取完整 Config.Env。一个固定、必须不存在的 Docker config 路径避免读取用户Docker配置；脚本既不创建也不删除它。

## 数据库查询与回执

通过已绑定容器内部的 PostgreSQL Unix socket，使用 `psql -X --no-password` 执行一次 `REPEATABLE READ READ ONLY` 事务，设置8秒语句、2秒锁及10秒事务空闲超时，最后 `ROLLBACK`。固定身份包括数据库名、system identifier、OID、实际角色、superuser及read-only设置。输出被限制大小和时间，stderr不回传；缺表、超时、字段漂移或解析错误均拒绝，不补零、不重试。

四张表是三张推荐表及 `viewing_history`；比较固定catalog SQL定义的列、约束、索引、owner、RLS及授权信息。其范围不等于整个业务库catalog。127项账本比较包含完整序列及校验和，不能只凭迁移头一致通过。

26项活动计数的含义见 `database-activity-scope.md`。它们包括原活动状态、completed但尚无confirmed source的创作、可继续交付候选、pending生成意图、未绑定submission、prepared采购意图及七类未知状态。计数可以重叠，不能相加为任务总数。

`creation-review11-database-observed` 表示本步固定身份、账本与四表catalog已吻合，状态计数成功返回。非零计数仍需解释；全部为零也不证明writer已停止。保持 `writerStabilityVerified=false`、`rollbackCompatibilityVerified=false`、`formalPreflightPassed=false`、`rolloutReady=false`。

本步不证明其他业务catalog（包括独立 `designer_generation` schema）、所有跨表关系、旧版工艺JSON兼容性、TLS、deployment lease、关闭窗口、加密备份、隔离恢复、timer接管、认证流程或真实模型质量。其余正式发布条件仍按 `switch-readiness-audit.md` 推进。

## 离线验证与使用

- `test_database_observation.py` 检查固定身份、状态、SQL、绑定变化、文件/目录/链接/权限、Docker配置路径、超时、输出上限及失败不泄漏；结果在 `local-database-observation-validation.json`。
- `test_database_activity_postgres.py` 在缓存 PostgreSQL 16.15 的隔离合成库中执行16项状态SQL集成测试；另验证两份原catalog与组合事务的多行JSON。结果在 `local-database-activity-validation.json`。组合事务测试使用合成账本，生产身份按预期被拒绝，未放宽校验。
- `local-docker-projection-validation.json` 记录三个Go inspect投影的实际本机兼容检查，临时容器从未启动，所有自建容器/卷/网络均已清理。
- 导出器会用最终封装字节实际加载模块（不触发main），校验EXPECTED并生成固定SQL；交付命令校验上传文件的类型、大小和SHA后执行同一份已读取字节。交付包仅一个需上传的 `.py`，命令是服务器Bash。

上述本机结果不代表已访问或验证线上数据库。收到用户执行回执后，再保存独立的线上观测证据。任何拒绝均保留固定校验条件，先排查具体原因。


## v2：恢复既有状态文件所有权合同

用户v1截图返回 `REVIEW11_DATABASE_DIRECTORY`，未进入数据库查询，见 `observed-database-directory-refusal.json`。复查固定631来源的 `ops/mobile-candidate/session-review-host.py:27–31,66–76` 发现：既有R10状态读取器要求 `/var/lib/ido-mobile-candidate-v1` 属于 `ecs-user` 的精确UID/GID且权限0700，`state.json` 同属该用户且权限0600；v1却错误套用root所有权规则。

v2只对上述两个固定路径恢复原合同；其余父目录、公开runtime文件及私有Docker配置父目录仍要求root。固定账户必须具有正UID/GID、正确用户名和主目录，读取前后账户与持有FD身份保持一致。恢复历史状态文件16384字节上限，保留单链接、无符号链接、严格权限、前后内容及目录身份复核。服务器不执行chmod/chown。

v1报错没有列出实际失败目录，因此不能把推断写成已观测到的线上UID/GID。v2仍严格拒绝其他不合规状态，成功回执须由用户执行后取得。原SQL及127项迁移、87个来源摘要、26项计数输入完全不变；v1交付物保留，v2使用新文件名避免覆盖。
