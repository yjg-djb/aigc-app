# 真实控制器：策略写入成功但响应丢失

基线 `30a9a13c4`；修改前标签 `checkpoint/session-response-loss-before-20260921`。

演练入口：`scripts/rehearse-consumer-session-keycloak.py --local-synthetic --controller --lost-put-response`。只接受这个明确的参数组合，不连接线上。

## 故障模型与验收

仍使用真实隔离 Keycloak/PostgreSQL 和已有维护控制器。测试 transport 在每次实际 PUT 前向 Python 记录请求计数；只有收到真实 204 后才丢弃响应并抛出错误。故障注入发生在客户端接收层，不是伪造数据库成功或模拟整个身份服务，也不是实际拔网线。

控制器不知道此次 PUT 是否成功，必须通过真实 API 再读完整状态确认已生效，不能重发 PUT 或盲目覆盖数据库。随后撤销临时管理员、核对数据库不存在、停止维护进程、恢复同版本服务，并用三个域的原账号实际登录、刷新、退出。

探测器只接受 `ConsumerSessionMaintenanceFailed` 的结构化报告；Python 同时要求：确实丢失一次真实 204、PUT 尝试一次、故障阶段 apply-policy、policyState=applied、管理员已撤销、运行和入口状态已恢复、handoffRequired=false。恢复顺序必须经 recover-current-runtime，不能把失败场景按正常完成放行。

演练通过不改变维护报告的 failed 状态：它表示“本次维护发生异常，但已查明修改结果并恢复服务”。

## 实测结果

完整隔离演练退出码 0，输出 expectedFailureVerified=true。维护本身的报告保持 status=failed、stage=apply-policy，policyState=applied，putAttempts=1、lostResponses=1；adminRevoked/runtimeRestored/admissionRestored 均为 true，handoffRequired=false。三个域恢复后的登录、刷新、退出均通过，测试容器及网络全部清理。

修改前加密备份与独立恢复核对 100 张表、3066 行一致，摘要 `266e7ce7352f6e21f880cd4d13d1a48dfe66c917be14a2033e1bf31c7144df38`。41 项相关维护流程/HTTP 测试、Node ESLint、Python 语法与 git diff --check 通过。

## 范围

入口开关、授权、锁和运行绑定仍为本地测试模型；真实组件包括身份服务、数据库、加密备份/恢复、API、管理员撤销及恢复后登录。本次不证明其他故障分支，也不证明生产入口和业务 API 可用。

没有修改生产代码的故障处理策略、连接线上、调整线上登录期限、调用内容审核或构建安装包。源码回撤使用本次提交的 reviewed revert；Git 不恢复数据库和服务状态。
