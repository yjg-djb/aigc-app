# 0138 维护日志与锁适配

日期：2026-09-21。主线位置：迁移核心与维护门禁之后，真实服务器维护执行之前。

`ops/designer-orders/maintenance-journal.py` 接收已核验的 deployment-common 与 Progress，复用其私有目录、lock 和 progress.json，不另建一套锁。调用方必须提供停写与备份之后固定的基线摘要、revision、runtime-installed 阶段及维护计划摘要；适配器不会把读到的任意状态自动认作可信基线。

记录只允许依次写入 migration-intent、migration-complete，并绑定同一计划。历史字段必须符合基线摘要，revision 连续递增，完成迁移也保持 runtime-installed，不打开入口。每次操作核验 root 所有权、目录和文件权限、锁文件身份及内存与磁盘一致性。写入开始即禁止继续使用该对象；只有写入返回并校验成功才恢复使用。结果不确定时，需要重新加载磁盘状态再判断下一步。

在禁网、只读根文件系统的临时 Linux 容器中，使用真实 flock、文件与目录 fsync、原子替换运行 `tests/ops/test_designer_maintenance_journal.py`，5 项测试全部通过：

- 顺序持久化、历史字段保留、陈旧写入拒绝。
- 第二个真实 Python 进程无法取得同一个锁。
- 写入完成但返回失败时旧对象停止，重新打开锁和读取文件后可恢复。
- 错误计划与被替换的锁文件被拒绝。
- 未写意图直接完成，以及磁盘状态漂移被拒绝。

测试使用受控 Common/Progress 适配器，并未加载线上 Progress。恢复用例在同一测试进程中重建状态，不是进程崩溃或服务器重启验证。容器已清理，未访问服务器、未执行线上迁移、未构建手机安装包。

下一步需要完成真实停写和新备份证据来源、固定摘要的 Progress 加载器，以及 Python 宿主与 TypeScript 迁移协调器的桥接，再进行整套维护与恢复演练。当前文件没有 CLI，不能单独作为线上升级入口。

本阶段源码基线：`5de6a5dfa`，检查点：`checkpoint/designer-durable-journal-before-20260921`。源码回退可审查后 revert 本阶段提交；Git 不会撤销服务器日志、数据库或服务状态。
