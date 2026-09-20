# 统一源码入口与组件组合演练

新增 `ops/mobile-candidate/session-review-switch-operator.py` 的SwitchOperator.execute(mode)，整合flow、SwitchJournal、RestartWindow、ServiceControl、UnitSelection。没有CLI、自动加载生产模块或隐含主机访问；构造时须传入已验真模块、common、已持锁Progress、Host实现、原始单元基准和时钟。实际Host实现尚未完成，因此仍不可直接执行线上维护。

停服前在live审核/额度核对通过后准备不可刷新的时效文件；停止后只使用preserved证据与本地时钟，不对停止的数据库发查询。select-intent下先请求服务用户状态迁移，确认候选状态，再完成两单元文件切换。start-intent下先核对候选状态、生效单元、服务已停和时间预算，再由ServiceControl派发一次启动。finish模式只走完成预算与就绪核对，不重发启动。已完成记录的finish仅核对现状，不要求重新采集已过期的维护时间窗口。

失败时关闭入口不依赖尚未过期的审核证明；仍须持有锁并确认公开运行文件绑定。只有原流程尚未尝试停止、原服务仍正常时可恢复原入口，不重启旧配置。停服后开放入口要求open-intent、有效完成预算、候选选择和应用就绪同时通过。

## 组合验证

scripts/rehearse-session-switch-operator.py 共10项Linux测试通过，真实使用Progress/flock、切换事件、0400时效证据、独占派发记录、两份单元文件的原子替换。Host、systemctl、原始unit/theme字节和ecs-user跨用户状态迁移均为合成实现；本次没有实际调用普通用户状态迁移组件。该组件此前的独立16项测试不等于组合跨用户验收。

覆盖：成功完成且仅一次停止/启动、原入口关闭保持关闭、无授权零服务动作、公开文件变化零服务动作、审核核对失败不关闭入口、停止后时间不足保持关闭且不启动、状态迁移响应丢失向前恢复、单元部分切换恢复、启动响应丢失仅finish且使用完成时间预算、完成后窗口过期仍可只读核对。后续阶段测试断言不能走live数据库依赖检查，证明查询仅一次。

容器使用固定镜像sha256:782412e85d0f0984994c290652577d4018aff08145c85b262bb63dc0c7522254，无网络/主机挂载/Docker socket、只读根、cap-drop ALL、no-new-privileges、128MB内存、64进程、32MB/work tmpfs。10份公开源码经标准输入写入/work/src，运行python -I -B /work/src/rehearse-session-switch-operator.py。容器按ID/标签核对后删除，未操作线上。tmpfs不能证明掉电耐久性。

## Host适配层尚需实现

Host.authorize绑定具体计划、模式与批准维护窗口；verify_public_files验真目标和控制链；verify_effective_units核对实际生效单元。入口读写需要归属检查，verify_ready需要实际应用与管理端就绪，verify_all_stopped需要同时检查服务、容器/网络和运行状态。verify_review_and_budget必须分别验证实时回执/额度与停服后的不可变证据，不能仅返回时效结果。

transition_candidate必须在root持锁期间通过可认证的父子进程协议以ecs-user执行已验真状态迁移代码，并将维护锁、select-intent、入口、停止状态和时效检查传入子进程；不能用恒真guard替代。verify_selectable_state应允许固定旧/新两种停止状态，以恢复部分迁移；verify_candidate_state必须严格确认新模板。之后才可准备实际交付和完整服务隔离演练。

本轮未生成真实新审核证明、未部署、未停止/启动线上服务、未构建安装包。30/90天登录期限未应用。
