# 推荐服务部署

## 当前进度

2026-10-09（北京时间），服务器切换成功，推荐规则 rules-v1 已启用。用户回执为 feed-recommendations-service-live、ExecMainStatus=0，公网推荐和结算健康复核通过。实际镜像为 `sha256:c01276afb3746e7433bf5c0a54e3ea858c036734c5f85d97fd1fb4d866078e97`。详细证据见 [observed-service-live.json](../../ops/feed-recommendations/observed-service-live.json)。本目录命令与包仅保留追溯，不要重复启动已完成的部署。

## 已完成的第二阶段操作（归档）

1. 将 `feed-recommendations-switch-20261008-v1.py.gz` 原文件上传到 `ido-staging-app-01` 的 `/home/ecs-user/`，无需自行解压。
2. 打开 `03启用推荐服务.txt`，整段复制到该服务器终端执行一次。
3. 用 `04查看推荐启用结果.txt` 查询进度，将输出发回。running 表示仍在后台处理，不重复启动。

该步会短暂关闭业务入口，创建加密数据库备份、在隔离库验证恢复及升级，随后安装三张推荐表、配置每日清理、切换服务并验收。失败时按已验证流程尝试恢复旧服务，不自动还原数据库。不会调用支付或构建 APP。

最终成功必须同时满足 `ExecMainStatus=0` 和 `status=feed-recommendations-service-live`；回执应包含 `recommendationsEnabled=true`、`schemaInstalled=true` 和清理定时器信息。`feed-recommendations-restored-old` 表示已恢复旧版，不能算新功能启用成功。若出现失败，保留输出，不重复运行。

- 切换工具提交：`3352139575385f649475a9d8ebe494bf39fb04c1`。
- 上传包：84900 字节。
- SHA-256：`5d64af6721349de47321c565820bc2b57c29177c983dd4518ef64e9978e2fcfa`。
- 后台单元：`ido-feed-recommendations-switch-335213957538.service`。
- 日志：`/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867/ido-feed-recommendations-switch-335213957538/progress.log`。
- 本地 32 项切换检查、PostgreSQL 实际建表和清理测试、实际导出入口及启动命令验证通过；完整证据见 switch-validation.json 与 ops/feed-recommendations/README.md。

服务端运行验收已完成；推荐表、初始清理及每日 30 天清理任务已通过控制器门槛。后续定时触发、已登录推荐效果和 APP 暂停/播放交互仍需对应验收。本次未构建手机安装包，也未执行真实支付。image/switch-handoff 与 validation 文件描述导出时状态，保留不改；上线结果由上述 observed-service-live.json 单独记录。
