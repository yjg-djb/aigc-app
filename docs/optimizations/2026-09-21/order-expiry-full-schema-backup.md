# 订单取消主线：完整0123业务库备份恢复

主线位置：订单半小时取消修复 → 上线切换准备 → 完整业务库结构备份恢复验证通过。

演练入口 scripts/rehearse-expiry-backup-databases.py 增加 --full-app-schema，仅与 --local-synthetic 一起使用。固定候选镜像7a811725…在无外网的 PostgreSQL 容器网络命名空间中初始化123条APP迁移及独立Agent任务DDL，执行已有订单到期测试，然后退出全部业务工作进程。此后执行实际 pg_dump、AES-GCM 加密、隔离 pg_restore、全表数据摘要比较，并由同一候选镜像只读检查恢复后的数据库。

结果 run：a074c02c427b4d508197bc07a623ea3b。业务库169张表、155行，密文993878字节，恢复前后指纹一致。业务源码核验：到期订单自动取消、已付款及未到期订单保护、库存仅释放一次、查询历史保留、迟到付款隔离，真实支付调用0次。恢复后123条迁移兼容，Agent任务表存在，三种订单状态、取消后的迟到付款事实、库存98及唯一取消事件均保留。

身份库仍是2表2行合成样例，其备份恢复再次通过。两库错误密钥、错误AAD及截断密文均被拒绝。本轮临时源库、恢复库及候选核验容器已全部删除；按本次唯一标签检查无残留。不构建镜像，不访问线上数据，不构建手机安装包。

新增只读核验脚本 scripts/probe-expiry-restored-schema.mjs。原到期核验脚本仅增加固定本地备份测试连接选择，未修改镜像内业务源码。报告位于 .tmp/expiry-backup-db-a074c02c427b4d508197bc07a623ea3b/report.json。

边界：业务schema0123结构已真实验证，但数据仍为合成；Agent表验证结构存在，没有运行Agent任务；身份库不是完整Keycloak结构；Windows逐查询传输仍仅用于无其他写入者的测试库，不等同Linux MVCC或systemd-creds验收。真实宿主组合和上线切换仍待完成，订单修复尚未上线。

Git前置标签：checkpoint/expiry-full-schema-before-20260921。
