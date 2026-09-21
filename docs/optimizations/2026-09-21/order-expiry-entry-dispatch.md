# 维护入口：执行与恢复调度

主线位置：维护切换准备 → 执行/恢复调度及本地组合验证通过。未执行线上切换。

order-expiry-context.py 新增 execute(context, request)。只接受 mode 与 authorization 两字段，模式限定 apply/recover/finish，授权范围限定 order-expiry-image-only-0123。范围字符串不能替代用户实际授权；调用方仍须先核验安装和取得对应操作同意。

读取既有 progress.json，去除本次订单切换事件字段后重建固定 225 基线摘要，保留旧审核切换记录及所有其他字段；随后使用原 Progress 锁，取锁后再次比较读取字节以拒绝竞争变更。调用已有 build，验证租约及固定计划，apply 必须无既有任务，recover/finish 必须存在任务，最终在所有退出路径关闭锁，不自行重试、重置记录或恢复旧服务。

10 项入口控制测试通过：成功、恢复/完成路由、缺少授权、错误模式、额外参数、基线被改、取锁竞争、重复 apply、无任务 recover、执行异常后释放锁且不重试。该组使用合成 common/operator。

18 项隔离 Linux 切换器测试通过，新增两项将实际 execute 接到真实 Progress/flock、日志、备份记录与切换器：apply 后 finish 不二次启动或备份；状态转换回执丢失后 recover，停服/启动/备份均一次。Host、数据库、systemctl 仍为替身，测试中的 build 桥接已有 fixture，并非真实 Host 工厂构造验收。所有容器自动清理，git diff --check 通过。

现有 CLI 仍只提供 check，没有开放 apply。下一步需要将上述调度接到固定安装验证及真正的 Host 工厂，生成新清单并进行对应验证。此前 31 文件包 4de121393053d58197f68a2d965fc400a031ab31f88f0edcd810ee3c302f15f6 不含本步 execute，不能当作当前源代码的新交付。服务器固定旧包未改动，无数据库备份、停启、审核调用或安装包构建。

本步起点 fd71aa741，沿用维护阶段检查点 checkpoint/expiry-final-readiness-before-20260921。源码变更可审阅后 revert；没有本步远端状态可由 Git 回退。
