# 第11轮：数据库只读观测

本包承接用户返回的运行目录预览成功。工具来源 `78a09d297c7250de345c7b0292285dccfdcdf0c9`，业务来源 `631f201c90eafcd9560931a756e0b5f4a7f4556c`。本机20项collector、16项实际PostgreSQL状态SQL、10项封装测试通过，另有两份catalog与三个Docker模板实测；未连接服务器。

## 执行

1. 只上传本目录 `creation-review11-database-observation-v1.py` 到服务器 `/home/ecs-user/`，文件名不改。应为74631字节，SHA-256 `a285cce91198050411c9ebba386ef7a379932e0dc1a6906ae98224f82b36eb9c`。无需重新上传web压缩包。
2. 在服务器的 `ecs-user@ido-staging-app-01` Bash终端完整复制执行 `01只读核对数据库.txt`。不是本机PowerShell；无需解压、chmod或移动旧文件。
3. 保存并返回输出。成功状态应为 `creation-review11-database-observed`，`rolloutReady=false`仍属预期。

检查数据库身份、全部127项迁移及校验和、三张推荐表与观看历史表的固定catalog、26项任务计数。通过已绑定app-db容器的本地socket执行单次只读事务；不修改业务数据库、容器或候选运行目录。回执只有固定字段和计数，不含用户行内容或运行配置。

非零计数需要下一步解释，不能通过删行、重跑任务或放松检查消除。零计数也只是当前快照，不能证明后台写入已停止。writer屏障、旧版数据兼容、备份恢复、timer接管及正式协调切换尚未完成。

缺文件、错误身份、账本/结构漂移或命令失败都会停止。请返回固定错误码，不输出完整Docker inspect、数据库行、环境文件或密钥。

仓库详细范围：`ops/creation-review11-release-20261021/database-observation-notes.md`；各计数定义：`database-activity-scope.md`。
