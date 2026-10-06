# 现场预检通过与购买维护记录冲突修复

用户截图 `codex-clipboard-b7c12edc-60df-4551-b88c-b24a22a529c3.png` 回传 `purchase-host-preflight-observed`。原维护锁、当前公开文件及生效 unit、候选运行目录和镜像、当前服务健康四项检查均完成。可见字段和截图摘要保存于 `purchase-host-preflight-observation.json`。这是用户现场回执，不是独立 SSH 核验。

现场记录为 opened/revision 287；Progress 的 canonical SHA256 是 `19b39391f546e8fa4fd9dfd828f0ef6dfa13bd8ecec383f08a5c97426ba09081`，原 manifest 是 `42621ca16cab90f42dffc209cb01f3891f897e74ae89ef5181086d37e8572269`。实际配置摘要 `d6c7cc5f3fd929198f20a6dd065f14b41335795f502777d175c868c5e1135d30` 已由固定的 RuntimeBinding、drop-in、manifest、template 和 TLS authority 在本地 Linux 离线复算，完全一致。私有 Progress 原文未传回本地，后续入口必须在原锁下再次核对固定摘要，不能把新读出的任意状态自动采纳为基线。

## 本次修复

原购买会话复用 `DatabaseTakeover` 和 `BackupEvidence` 时也复用了历史 `designer-database-*` / `designer-backup-*` 记录名和临时数据库容器名。若主机保留此前维护记录，新的 scope 会与旧记录冲突而被拒绝；不能通过删除旧记录解决。

源码提交 `ac288ca18c203d0b97c030c0b0b3825df019b899` 修正所有购买阶段的调用：

- 备份意图和完成记录使用 `purchase-backup-intent.json` / `purchase-backup-complete.json`；检查器拒绝把旧路径用作新购买备份证据。
- 两库创建、绑定和启动记录使用 `purchase-database-<role>-<step>.json`；临时容器名为 `ido-purchase-maintenance-<execution>-<role>`。
- 安装、退出、切换及恢复读取同一套新记录；缺失新记录时不回退读取旧记录。
- 仍用同一 Progress 锁、原数据库隔离验证、原备份格式和恢复验证。带随机 run ID 的加密归档继续保存在既有归档目录；旧维护模块及记录不变。

Linux 51 项相关测试通过（维护证据、备份流程、会话、数据库退出、切换组合）。新增回归覆盖历史备份/数据库记录全部保留、新备份只执行一次、恢复不重新导出，以及缺少购买记录时拒绝旧记录替代。测试的系统服务、Docker 和部分备份提供者仍是明确夹具；不代表本次已经在线备份或迁移。配置摘要另外由真实固定代码复算通过。

检查点：`checkpoint/purchase-host-binding-20261006`，基线 `b29c94fafaaaebd33209147db3e3df76dd1583e8`。本次只修改宿主侧 Python 接线，不改变已经构建的 API 镜像或 90 文件运行交付，无需为这项修复重建镜像。

## 剩余主线

现场 `executionReady=false`、`allWritersVerified=false`、`businessFlowsTested=false` 仍然成立。实际写入者、旧执行进程回收、完整宿主环境和固定来源加载入口仍需接通；然后才是停写、新备份及恢复验证、三套购买结构安装、服务切换和实际作品报价/加购/下单验收。此回执不是停止、迁移或打开候选入口的技术就绪证明。

本次没有新服务器操作命令；不要重放已成功的构建、文件存放或旧升级命令。没有修改 APP UI、构建安装包、在线业务写入或服务切换。
