# 上线推进：入口目录绑定修正与交付阻塞

用户授权上传、安装约 48 KB 新工具包并在最多 30 分钟维护窗口内备份、切换、恢复和验收。已上传 f6aca495 包（48043 字节，归档 SHA256 31683c22ee78347d53e63d80ac262ceb50e6d49d00d1792721c7f03e7894f468），安装到 /srv/ido-mobile-candidate-v1/order-expiry-tools-20260921-v1。旧工具完整保留在同级 order-expiry-tools-previous-8c6a2b97；安装持有原 Progress 锁，进度未变，未停启服务。

新包只读 check 通过。真实 context.build 构造成功，但随后 Host.verify_ready 因 admission.admission 拒绝。根因是 context 直接复用历史 session-review-admission，其 before/after 指向前一轮目录，而本次 Host 的 before/after 指向当前及订单修复候选。未开始 apply，无服务停止、入口关闭或最终备份。

修正为从已验证旧源码加载独立 admission 模块，并绑定本次 BEFORE/AFTER 的 admission 目录；不修改历史 preflight 的模块。新增测试验证两目录正确且旧模块不变，入口控制测试 11 项通过。仍须现场确认新候选 admission 目录存在且为空（关闭状态），不创建 open.json 或绕过目录校验。

修正版 31 文件清单 SHA256：0fd4950e53f293a956e1267657d5284dd332d20fb405fd8d6b7caa88b4dc3f51。本地归档 .tmp/business-release/expiry-maintenance-0fd4950e.tar.gz，48158 字节，SHA256 46fab7e9a05407003b222916b5dc52afcdd247cbdec6dc4e3b3f87d0b51a63bf。入口/verifier 摘要与 f6aca495 包相同。

修正版再次上传被自动审批拒绝，理由是前次授权只覆盖上一版包，没有明确覆盖摘要不同的修正版。拒绝发生在复合命令执行前，该命令中的 Git 提交、整理归档和 SCP 均未执行；之后单独完成本地整理和验证。修正版未上传，未通过其他路径替代传输。需要针对本修正版及本主线必要的同范围修正补充授权。

当前主线仍是上线准备，线上业务继续旧版本。维护窗口尚未启动，无收费审核或安装包构建。Git 检查点 checkpoint/expiry-deployment-before-20260921 指向 117095d8a；Git 不能恢复远端工具，远端工具回退需在持有原锁、核验清单与路径后使用保留的旧工具目录，不代表业务或数据库回退。
