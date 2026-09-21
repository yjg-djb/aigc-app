# 0138 跨进程维护通道

日期：2026-09-21。主线位置：真实 Progress 加载及中断恢复之后，线上宿主证据与整体维护演练之前。

TypeScript 客户端实现已有 MigrationHost 接口；Python 服务函数连接已验证、已持锁的 MaintenanceJournal 和显式提供的 inspect 函数。没有端口监听、默认成功证据、进程启动、凭据发现或线上执行 CLI。调用方必须持有同一维护锁，直到迁移子进程退出并完成状态核对；begin/end 仅为协议会话，不代替实际锁生命周期。

每条请求和回复绑定随机会话编号、递增序号和计划摘要，帧限制 8192 字节。客户端单次最多等待 10 秒，可明确配置至最多 30 秒；拒绝并发请求、重复会话、超长帧、序号不符、额外行和错误计划。断流、超时或失败后销毁通道，不重试写入，不自动产生完成记录。写入已经落盘但回复丢失时，应重新取得可信宿主状态，读取日志和数据库后再决定恢复动作。

Python 每次操作前后重新检查日志锁与磁盘一致性。真实 Progress.set 输出的进度 JSON 转到 stderr，协议回复使用独立传入的 writer；固定错误码不包含底层异常或宿主数据。后续监督器还须隔离并处理 stderr，不能用日志行判定迁移完成。

验证结果：

- Node 测试 8 项通过、无跳过：超时、过期序号、错误会话、超长回复、多余行，以及三项真实 Node/Python 管道测试。
- 管道集成使用固定真实 Progress 模块和隔离 Linux 临时目录：正常意图/完成读写；错误证据计划拒绝；写入实际落盘后 Python 立即退出、无成功回复时客户端失败。
- Python 协议拒绝测试 5 项通过：未开始会话、重放序号、未知操作/超长帧、锁失败错误脱敏、EOF 不写完成记录。
- 新增 TypeScript 源码与测试的严格类型检查、ESLint、Git diff 检查通过。

运行：设置 `DESIGNER_CHANNEL_DOCKER_TEST=1` 后执行 `node --test tests/integration/designer-maintenance-channel.test.ts`；执行 `python -B tests/ops/test_designer_maintenance_channel.py -v`。Docker 集成需要固定公开运行时副本 `.tmp/business-release/expiry-runtime-20260921-v1/runtime/operations/deployment-common.py`，内容摘要由加载器校验。测试容器禁网、只读根目录、无 capabilities，只写临时 /run，退出自动清理。

本轮的 inspect 返回合成证据，未连接数据库，也未运行真实迁移协调器与数据库的整链组合。真实停写、维护期限、当前数据库身份、停写后备份恢复证明、子进程监督及锁生命周期仍须在宿主入口落实。通信完成不能据此认定生产维护条件满足。未访问或改动线上服务，未构建手机安装包。

阶段基线 `52b6d0c59`，检查点 `checkpoint/designer-maintenance-bridge-before-20260921`。源码回退使用审查后的 revert；不会撤销数据库或服务器状态。
