# 订单取消主线：部署日志接线

主线位置：订单半小时取消修复 → 上线切换准备 → 部署日志接线及组合演练完成。

## 线上只读基线

通过已固定 SHA256 的 session-review-preflight.py 在服务器内存中核验前后状态及进度文件未变化，只输出摘要，不下载进度内容。结果：progressRevision=225、runtimeRevision=1844、selected=after、admissionOpen=true、businessIdle=true、newReviewPresent=true；maintenanceAuthorized=false、leaseAcquired=false、serviceSwitches=0、moderationPosts=0。

当前进度规范化 SHA256 为 `4933195f7c8a265b651c65b8bd46f9ddc770922bd7b13a5140d57f58d3cc73a0`。这只证明读取当时的状态，不是未来切换授权，也不证明旧审核回执在未来窗口仍有效。

## 实现与验证

新增 order-expiry-switch-journal.py，验证原日志算法源码摘要后，在私有模块中绑定新字段 orderExpirySwitch、格式 ido-order-expiry-switch-v1、上述基线及225版次。复用原 Progress 文件和 flock，不新增锁，不改旧部署字段。构造时拒绝非固定订单修复计划；保留的全部历史均参与基线核对，不能修改旧记录后继续。

scripts/rehearse-order-expiry-journal.py 在无网络、无宿主挂载的 Linux 容器中通过20项测试：原15项故障用例，加旧切换历史保留/篡改、旧计划拒绝、生产基线拒绝合成数据、与新服务控制记录组合执行。覆盖并发进程抢锁、替换锁文件、写入成功响应丢失、强制终止后启动意图恢复、禁止回到启动前阶段。实际使用 Progress、文件锁、日志落盘和启停记录文件；systemctl、授权和历史内容为合成数据，不代表线上完整演练。

测试进程仅为合成历史临时替换内存摘要，生产文件的基线固定不变。首次19项通过后增加组合用例，最终20项全部通过；容器已清理。git diff --check通过。

仍待完成：服务配置选择、最终静默备份与真实宿主接线、完整切换演练、线上交付与切换后业务验收。本轮未上传镜像、未切换服务、未调用收费审核、未构建手机安装包。订单修复尚未上线。

Git前置回退标签：checkpoint/expiry-journal-before-20260921。
