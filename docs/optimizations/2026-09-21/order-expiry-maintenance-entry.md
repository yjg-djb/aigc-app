# 订单取消主线：正式维护入口接线

主线位置：维护切换准备 → 正式入口本地接线与工具包核验通过，尚未交付或切换线上。

order-expiry-entry.py 保留 --check，新增 --execute <trusted-manifest-sha>。维护请求从标准输入读取，最大 2048 字节，仅接受 mode（apply/recover/finish）和 authorization（order-expiry-image-only-0123）两字段。范围字符串是程序检查，不替代用户真实授权。独立核验 entry/verifier 摘要仍是调用前提。

apply 先执行原完整只读检查，再通过固定工具安装验证器加载 context.prepare，结束重新比对工具字节，随后调用 context.execute。该调度使用真实 Host 工厂和既有 Progress 锁。recover/finish 不执行要求运行中原服务的 preflight.run，而由上下文、现存日志、停止状态、证据和维护时间检查决定后续行为。入口错误仅输出固定错误代码及需接手状态，不输出异常中的敏感内容。

5 项入口路由测试、10 项执行控制测试、9 项隔离 Linux 工具包测试全部通过。覆盖首次执行前置检查、恢复分支、缺少授权拒绝、准备后整包变化拒绝、失败不继续调度、参数超限和逐文件篡改。路由/执行测试中的服务对象是替身，整包测试使用真实文件权限与摘要；未完成真正 Host 工厂实例化与端到端服务器切换验收，不据此宣称可以无条件上线。

新包 .tmp/business-release/expiry-tools-f6aca4952d6cf4ee，31 文件：

- manifest SHA256：f6aca4952d6cf4ee10d9ea5a181565e9d8370170658ba58649fabaf7d88143c1
- entry SHA256：db125b563db8f9602474c51c5743f05c302e647a9e80948969c1fa66e90deb22
- verifier SHA256：5537a1ca48bcc0587987f256062d35c1693013c46a8b9b6ee5434db1544f77cc

服务器仍是旧 30 文件包。本次没有上传或改写远端工具、获取维护锁、执行备份或停启服务，没有构建镜像或手机安装包。下一步应完成真实 Host 工厂非切换验证，再交付新包并重新核验；实际切换需明确覆盖维护范围的授权。

变更前检查点 checkpoint/expiry-maintenance-entry-before-20260921，基线 03081dc27f780ad5858565da1bb082b4d8c1ecdf。源码可经审阅 revert，本步无远端变更。git diff --check 通过。
