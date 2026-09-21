# 0138 实际备份执行器

日期：2026-09-21。主线位置：备份证明接口之后，Linux 宿主与真实停写证据组合之前。

新增 `maintenance-backup-engine.py`，实现 BackupEvidence 所需的 create_and_restore 和 verify_restore。复用现有 backup-rehearsal 的 Snapshot、fingerprint、pg_dump 调用、AES-GCM 和隔离 restore，不调用历史 live run()，不更改其历史源码。外层仍须核验 common、备份模块、源库定位及停写 guard 的版本和绑定。测试核验了 backup-rehearsal.py 的 LF 规范化摘要 `cac750b6dacd6afc3211a1ea693f87445a5713e4b1a5d8503eef643e61846107`。

实际流程：

1. 固定本次范围，创建独立备份目录和 scope 记录。使用随机 32 字节密钥；生产路径调用 systemd-creds 封装密钥并从文件回读解封验证。
2. 分别对业务库和身份库核验数据库真实身份及维护源容器绑定。保持只读 MVCC 快照，取得导出 snapshot，计算数据指纹并使用该快照执行 pg_dump。
3. 用包含范围摘要、角色及本次 run 的 AAD 加密。只写密文，从磁盘重新读取密文和封装密钥，再恢复至已有受限算法创建的临时数据库。
4. 恢复目标名字、镜像和范围在容器创建前持久化。恢复完成后确认目标已删除；重新核验源库身份及备份后指纹。备份前、恢复后、备份后源库指纹必须完全相同。
5. 写入分库证明与最终 receipt。每次后续验证重新读归档和证明、比对密文摘要及长度、解封密钥并认证 AES-GCM 关联范围，同时检查恢复目标没有残留。

遇到中断或不确定结果保留已有意图及恢复目标边界，不将其自动清除后重试。源库不接受其他版本、用户或数据库名；须匹配外层固定的备份模块 SOURCES。失败不开放入口，不进行原库覆盖恢复。

测试：`python -B tests/ops/test_designer_backup_engine.py -v`，5 项全部通过。真实 PostgreSQL 中创建两个合成数据库，实际执行两份 pg_dump、真实 AES-GCM、磁盘回读、pg_restore 到两个 network=none 的独立临时容器，以及完整数据指纹比较。备份证明接口实际调用新执行器；篡改密文、错误 AAD、恢复目标残留均拒绝，恢复容器最终删除。源测试容器和测试文件也已清理。

测试边界必须保留：本次运行于 Windows。Snapshot 的管道等待改为线程队列，SQL/MVCC、导出、指纹、加密和恢复算法保持实际执行；文件权限、目录 fsync 和 systemd-creds 使用明确的测试适配，主机密钥封装用临时 AES-GCM 替身。源定位与停写 guard 为受控测试来源，两个源测试库位于同一个隔离容器。不能据此宣称 Linux 主机密钥/权限链、两个真实源容器或线上停写已验收。此前单独 Linux 文件权限测试不能代替本执行器的宿主组合验证。

下一步：将固定模块、实际 systemd-creds 与 Linux 持久化、业务停写和维护容器核验接成宿主适配，再与迁移进程及数据库回读做完整演练。当前没有新的线上备份、未改动服务器、未执行正式升级或手机安装包构建。

阶段基线 `d351dbce2`；回退点 `checkpoint/designer-backup-engine-before-20260921`。代码回退使用审查后的 revert；Git 不恢复服务器备份、密钥或数据库。
