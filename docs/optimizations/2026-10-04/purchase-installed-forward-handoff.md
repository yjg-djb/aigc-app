# 已安装购买扩展的服务接续（2026-10-06）

## 已观察到的服务器事实

用户 11:52:49 UTC 的只读输出确认：原 timing 控制器 `445190aa908d152c25d95e5fdf4ed670ad1ce550` 已退出失败；Progress revision 289，购买日志恰为 `purchase-intent`、`purchase-complete`；安装容器 exited 0、OOM false。原数据库 retirement 记录存在；两套维护数据库仍运行；服务 switch/start/admission 记录不存在；原 APP 和 recovery 服务停止，两个 admission gate 均关闭。原停止期限 1800 秒已经耗尽。

这不是可以再次执行 apply 或“安装尚未开始时恢复旧服务”的状态。保留现有表结构、数据卷、备份、原会话、原停止记录和原计划。不能由 Git 回滚推断数据库回滚。

## 接续实现

- 新入口只接受 `complete-installed-purchase`，执行器模式为 `complete-installed`。此分支不调用 installation/prepare/backup-create 的组合入口。带接续能力的 Session 和 Stop 也显式拒绝 prepare/run/stop 原安装流程。
- 读取并校验已交付 timing 包的固定 SHA，沿用该包的完整镜像、90 个运行文件及 receipt 常量。只替换列出的主机控制模块；安装镜像和挂载的 12 个 frozen maintenance 文件不变。
- 原控制器目录必须已存在且逐字节/权限验证通过；新控制器独立存放。会话继续绑定原 `purchase-controller-445190aa908d/frozen/maintenance`，不改成新源码目录。
- 保持原 Progress 锁。新 `purchase-completion-window.json` 是明确的、用途限定为已安装接续的一次性 1800 秒记录，不修改或重新计时 `purchase-stop-intent.json`。绑定完整原记录摘要、Progress 字节摘要、原会话/计划、镜像/receipt/manifest 和本次恢复代码摘要。已有记录只能复用原开始时间；到期拒绝重开；重启/时钟倒退/大幅漂移拒绝。
- 首次创建接续记录必须有真实完成日志、既有 retirement、完整 worker/数据库 claims、正常退出安装容器、已停止的原运行环境、关闭入口以及完全匹配的交付。窗口记录本身不代表数据库归属或备份验证已通过。
- 释放每个维护数据库前后继续检查真实停止环境、额外写入者、原 worker、备份认证、锁和期限。只对原绑定容器 ID 停止和移除，不删除数据卷。若原 app-db 仍运行，先做新的只读购买表结构查询；已释放的数据库不重新启动。
- 消除备份、worker 元数据等只读检查内部的递归完整环境扫描；完整校验仍在每次读取过程前后执行，各次操作之间不缓存判断。内部保留锁、源码、记录、期限、关闭入口及原归属检查。
- 使用现有真实 unit 选择、ecs-user 状态切换、启动、HTTP 和只读 SQL 探针。验证通过后才开放目标入口。启动失败只能处理本次新版服务；不自动启动旧版或回滚数据库。
- 出错输出阶段、受限错误码及源码文件/行号，不输出密钥或原始异常内容。不自动重试。

## 本地验证及局限

- 原 stop/session/execution/stopped-writers/switch/completion 72 个测试通过。第一次运行有 3 个非 root 状态切换测试因缺少测试 tmpfs 失败；补齐 `/var/lib/ido-mobile-candidate-v1` uid/gid 1000 临时文件系统后，这 3 个真实子进程测试通过，未修改产品校验。
- phase-boundary/admission 11 个测试通过。
- 新窗口 10 个、原锁/会话组合入口 2 个、原归属释放组合 5 个测试通过。覆盖不刷新期限、源记录篡改、未完成/失败安装、时钟变化、过期前后、健康失败停止、备份读取后外来写入者、丢失 remove 回复与禁止安装路径。
- 全部使用本机离线 Linux 容器；服务、SQL、Docker 状态按各测试说明使用明确夹具；窗口和记录/锁/备份校验使用真实算法。不能当作阿里云实时执行、商家业务或支付通过的证据。

## 执行与失败处置

上传最终 `purchase-complete.py.gz` 到 `/home/ecs-user/`，在指定服务器整段执行同批次 `后台接续购买服务.txt` 一次。断线不重跑启动段。查询命令可重复。

唯一成功信号是日志最终 `status=purchase-service-live`、`stage=complete`、`admissionOpened=true`、`servicesHealthy=true`。systemd 运行中的 `Result=success` 不代表任务完成。实际结果仍须由用户回传；不声称支付已打通。

失败保留所有记录和现场，依据最后阶段/错误位置决定后续操作。不能重新运行旧 apply、删除期限记录来重新计时、手工直接启动旧服务、删除数据卷或恢复旧数据库备份。源码回退不能撤销服务器已发生的状态转换。

无 APP UI 修改、无 APP 安装包构建、无服务镜像重建、无实际支付。
