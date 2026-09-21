# 订单取消主线：真实宿主密钥保护验证通过

主线位置：维护切换准备 → 真实宿主密钥保护与重新只读检查通过。修复仍未切换上线。

用户在阿里云安全组添加 113.84.139.142/32 的 SSH 入方向规则，随后在既有 authorized_keys 第 2 行来源列表中追加相同地址并自动保留备份。只读 SSH 已恢复，实际主机名 ido-staging-app-01。此前超时与后续密钥来源拒绝分别得到处理；没有删除旧规则或重启服务器。

执行基线 eea1bdbea 中 scripts/check-expiry-host-key.py，经 SSH stdin 在 root Python 隔离模式内存执行，不安装新远端文件。先读取 systemd-creds --help 核对实际能力；使用既有主机密钥和随机测试字节执行实际封装与解封。结果：

```json
{"hostKeyMetadataUnchanged":true,"liveDatabaseAccess":false,"offHostRecoveryVerified":false,"roundTripMatched":true,"serviceSwitches":0,"status":"existing-host-key-check-passed","tamperedEnvelopeRejected":true,"wrongNameRejected":true}
```

随后独立核验已交付 entry/verifier 摘要，重新执行固定清单 8c6a2b974e2901d137f404ec4146bc9896de2bc4602fd5e833003ac7dc5bb41b 的只读检查，返回 order-expiry-readonly-check-passed，schema 0123_management_account_domains，maintenanceAuthorized=false、leaseAcquired=false、serviceSwitches=0、moderationPosts=0。

边界：密钥检查证明同机既有主机密钥可保护及恢复测试备份密钥，不证明主机丢失后的异机恢复；检查未备份实际业务数据库，也未运行实际维护切换。审核时效及运行状态结论仅对本次检查时点成立。下一步仍是维护入口整体流程验证、最终备份与经授权的切换及上线后验收。无手机安装包构建、无收费审核调用。

本步只新增验收记录，沿用维护验证阶段检查点 checkpoint/expiry-maintenance-verification-before-20260921。Git 仅保存源码及记录，不能撤销用户已执行的安全组或服务器密钥来源修改；远端 authorized_keys 回退应核对用户命令生成的实际备份，并保留有效控制台通道。
