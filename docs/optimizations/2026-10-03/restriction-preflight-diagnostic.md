# 限制简化预检查诊断（2026-10-03）

用户截图显示 stage 成功后 check 报 AI_DEPLOY_COMMAND_FAILED，尚未到 apply。不能据此宣称服务器当前健康或新版已上线。

已确认 common.command 在子进程非零退出时丢弃原有脱敏回执；内层初始化也会加载独立 common。新诊断完整复用上一份已校验的 16 个源码模块，增加仅调用 check 的 runner 与跨模块子进程观察。先后核对旧 API/Agent/app-db、开放入口和已准备版本；操作记录已存在即拒绝。

不重新 stage/apply，不改 schema，不构建镜像或手机包，不调用模型。检查可能创建并清理自有临时校验容器和进程锁；数据库只读，现有服务不切换。仅输出固定阶段/命令类别/退出码/输出长度；精确维护 check 可输出严格白名单回执，参数、stdin、环境和原始 stderr 均不输出。后置状态未验证时不能宣称未变。

实际 Docker 合成 fixture 已排除 stdin EOF、namespace、init、log-driver 参数兼容性猜测，临时容器已清理；远端具体原因仍待用户执行诊断。

原脚本 SHA256: 57075216bc7cf9bb0cdb20db8fb342cf908bd7b9460435ee78ee27032327bb80
截图 SHA256: 0c61679583f1d5960da4f49b8f04248f2ff5039e0c1b5d54cf33250ae4c01745
基线检查点: checkpoint/restriction-diagnostic-20261003-cf1191384
