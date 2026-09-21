# 0138 容器迁移、回读与恢复组合验证

主线位置：完整升级与失败恢复演练中的迁移执行段。已消除宿主直接子进程不能访问 network=none 维护数据库的接口断点，尚未完成全套维护入口。

在现有 maintenance-worker.py 增加 run_verified_container，不把 Docker CLI 当作迁移进程。调用方必须先固定并持久化所创建容器的 ID、名字、镜像、数据库容器 ID、计划标签、命令、公开环境及只读挂载。启动前检查同一计划/维护锁和数据库源守卫，只接受 created 状态。容器以 1000:1000、只读根目录、cap-drop ALL、no-new-privileges、无端口、关闭重启/自动删除、限定内存/PID 运行于指定维护数据库的网络命名空间。

用 docker start --attach --interactive 连接现有 Python/TypeScript 协议。超时、协议异常、CLI 断流或退出时，重新核验实际容器身份；若仍运行，按固定 ID 发出容器 kill/wait，再检查容器确实退出。只有确认停止后才调用持锁回读。成功需要协议正常结束、容器零退出码、无 OOM/额外输出、实际回读目标版本、同计划完成日志。容器暂留以供外层记录回读和清理；不因 CLI 退出就自动删除证据。

集成测试 `tests/ops/test_designer_container_migration.py` 的一个顺序测试覆盖五个相依场景，全部通过：

1. 容器内程序超时：容器被实际 SIGKILL、退出码 137，回读 source（0123），无迁移意图。
2. 杀掉 Docker 连接进程，先确认迁移容器仍在运行：监督器随后终止容器，回读 source，无迁移意图。
3. 真正提交 0138 后故意丢失提交回复：容器失败退出，保留 migration-intent，实际回读 target，账本为 127 条。
4. 同计划重新执行：真实协调器识别已提交数据库，补写 migration-complete，不重复应用迁移。
5. 完成后再次重放：返回完成，完整账本（含时间字段）与第一次提交后的字节一致。

执行命令：`python -B tests/ops/test_designer_container_migration.py -v`。使用现有服务镜像 `sha256:9c96fb8fcf4925d03ea97d0005badb35c4231e0c514bb151b7e38c913e3b9d55`，只读挂载当前维护源码；真实临时 PostgreSQL 无外部网络/发布端口。运行实际 createMaintenanceChannel、runDesignerMaintenanceMigration、migrateDesignerAtomically、readDesignerMaintenanceOutcome；未重写 SQL 迁移或用模拟结果代替数据库提交。源码修改均为维护代码，没有重新构建镜像或手机安装包。

首次故障注入用对象展开包装数据库实例，遗漏了原型上的 query 等方法，导致在意图前拒绝。测试改为显式委托原数据库方法后才产生实际提交丢回复；没有放宽生产基线检查来通过测试。

范围限制：Windows 管道等待使用测试线程队列，Docker 连接配置临时目录重定位；宿主 journal 为文件加 fsync 的受控夹具，held 状态、停写/备份/期限证据和源库守卫为测试输入。数据库与容器实际运行，回读前检查实际容器已停，但本轮不证明真实 Linux Progress/flock、真实备份、封装凭据输入、父监督进程崩溃恢复或服务启动失败恢复已整链验收。维护模块来自只读挂载，生产仍须固定其摘要及安装绑定。

所有迁移容器、数据库容器及临时文件已清理，Docker 列表确认无测试容器残留。Git diff 检查通过。未访问/改动线上服务器、未执行线上迁移。

下一验收点：把同一容器执行段接入真实 Linux 持久日志、停写边界、期限与双库备份，落实凭据只走私有输入和父进程中断后的容器回收，然后验证升级后配套服务启动与失败恢复。这些是当前里程碑的剩余内容，不扩展其他功能。

基线 `c0a9af76a`，回退点 `checkpoint/designer-container-worker-before-20260921`。代码回退用审查后的 revert，不能恢复数据库事务。
