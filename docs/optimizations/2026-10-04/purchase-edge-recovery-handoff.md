# 已安装购买版本的网关修复接续（2026-10-06）

## 现场绑定

用户 13:22:32 UTC 的只读结果：Progress revision 289；owner state revision 3196、stopped、pending=null；container/network 计数均为0，volume计数2。原 switch/start/stop 已存在，admission intent/complete 不存在，运行 gate 关闭，原 completion window 剩余0秒。

Owner state SHA-256：b6a5866d89cd78506712c0c8d734287fc7b55a35497e7e711a0260a33c6f5604。

旧 timing runtime manifest：53f8afbdb84a2102a0a58e40b29608f72afe8310196fc6c88663256a6f25f49c。模板：58fe7f563bc160ec9025b9b9a1b8f0cd3aa3adc89513d5414338632d3e0da8c7。

## 修复范围

使用 af2ffb8fd0e23d23be04834556e12540ee27afd1 已验证的网页 serving manifest 修复，重新派生到独立目录 `/srv/ido-mobile-candidate-v1/purchase-edge-repair-20261006-v1`。旧 runtime 不覆盖；HTML/JS/CSS 资源、镜像、数据库卷、原购买 session/plan/backup/retirement、Progress 和所有原 claims/windows 保持不变。

从字节认证的原 completion runner 447dc1bc5575 加载既有 lease、备份验证、已完成安装/退出 worker 验证、实际 writer inventory、健康和购买 schema readback。新入口没有调用安装、维护数据库创建或旧服务恢复。API 镜像继续使用 99fd3afdf5fe15a91d35dd9fe2a25240a9161d60a1c4aa3cb86e53561d73d6a7。

新目录 `PRIVATE/purchase-edge-repair-20261006-v1` 持有本次 window、switch、start/stop、admission 记录。其 window 在重新验证停止/原备份后一次性签发，期限1800秒，绑定全部原记录摘要、Progress、观察到的 state 摘要、修复源码及新旧 manifest。原 completion grant 不刷新、不删除。重复入口拒绝；期限耗尽只能执行该次已归属的停止，不能再启动。

原始完整校验在切换之前、之后和启动前执行。单位文件 CAS 与非 root 状态子进程内部使用局部 guard，持续校验 lease、不可变记录、文件、原/目标停止状态和 systemd 无活动进程；避免在120秒的父子协议内反复进行数据库备份解密和全主机库存读取。状态更新仍由 ecs-user 子进程持有 owner.lock 完成，父进程不写 owner state，不删除锁。

## 验证

12项新增检查通过：独立期限/旧期限保留，篡改拒绝，状态漂移及活动PID拒绝，单次启动及失败后停止，真实非 root 状态切换，完整 completion 和原备份读取，损坏备份、其他写入者或未停止安装 worker 拒绝。Docker/systemd、HTTP/SQL 和备份加密使用明确的测试替身；非 root 状态子进程、文件/锁/CAS 与备份读取流程实际运行。

另有18项既有 PhaseBoundary、successor probes、admission 检查通过。最终包使用实际已提交源码导出；其摘要及本地实际网关验证写入独立 delivery 记录。不能将这些本地测试视为远端完成、业务流或支付通过。

## 操作及失败边界

只上传交付文件 `purchase-edge-repair.py.gz`，按对应完整启动文件执行一次。后台 unit 继续运行，断开浏览器SSH后只查日志，不重跑启动。只有日志明确给出 `purchase-service-live`、admissionOpened=true 和 stage=complete 才确认本次接续完成；systemd 的运行中 Result=success 不是最终结果。

异常保留新旧现场及全部数据卷。已派发启动的失败通过新 claim 执行原受控停止流程；选取过程或启动前失败保持入口关闭并停止推进。部分 unit/state 变更或不确定回复需要按实际快照处理，不猜测没有执行、不删除 claim 重试。不能用旧 return-source/unstarted 脚本或 Git 回退已经提交的购买数据库。支付、业务验收和新 APP 安装包均未执行。
