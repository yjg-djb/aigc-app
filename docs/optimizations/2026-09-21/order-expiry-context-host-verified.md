# 维护上下文：真实宿主加载准备通过

用户明确回复“允许”，授权将新增上下文源码发送至 47.115.73.81，以 root 在内存中运行加载检查，不保存远端源码、不执行数据库备份或停启服务。此前自动审批阻塞已由本次明确授权解除。

执行源码为提交 5b04bb4b1 引入的 ops/mobile-candidate/order-expiry-context.py，本步执行时 HEAD b3d71ce26。通过 SSH stdin 使用 sudo python3 -I -B 执行。先独立检查安装验证器的 root 目录、0444 单链接文件和固定摘要，再从已检查的字节加载验证器；验证服务器现有工具包清单 8c6a2b974e2901d137f404ec4146bc9896de2bc4602fd5e833003ac7dc5bb41b。随后加载固定 preflight，执行上下文 prepare 并比较前后 preflight 结果。

实际返回：

```json
{"status":"installed-maintenance-context-prepared","modules":["admission","database","evidence","health","host","maintenance","operator","renewal","window","worker"],"runtimePairVerified":true,"backupCryptoImported":true,"stateUnchanged":true,"leaseAcquired":false,"serviceSwitches":0,"newBundleTested":false}
```

证明真实宿主能够加载上述模块、新旧运行文件与备份加密依赖，并保持前后只读检查状态一致。未调用 build/execute，未取得 Progress 或维护锁，未创建最终备份，未验证运行中的实际切换/恢复流程。前后 preflight 属只读查询，不修改业务数据或调用收费审核。

主线位置：维护切换准备 → 已安装组件的真实宿主加载准备通过。修复尚未上线。新版 31 文件包 4de121393053d58197f68a2d965fc400a031ab31f88f0edcd810ee3c302f15f6 未上传或验收；服务器现有切换器也不含上一阶段启动后 schema 复核修复。下一步仍需完成实际入口构造、授权及恢复流程验证，再交付对应新包并推进切换。不能把本次 prepare 成功等同于整体切换验收。

本步仅新增记录，沿用维护阶段检查点；无安装包或镜像构建。Git 保存源码和证据记录，不代表可恢复远端数据库或服务状态。
