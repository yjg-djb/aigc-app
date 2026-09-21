# 0138配套配置准备

runtime-overlay.json 是统一 API/Agent 候选配置的增量清单，不是完整启动模板，也不是迁移或发布命令。仅准备深圳 OSS 路线；真实 bucket、owner、路由及权限尚未核验。

fixedEnvironment 为可审的非秘密值。requiredPrivateEnvironment 只列变量名，实际值由服务器密封配置提供，不写入仓库或日志。数据库必须与统一 API 使用同一个已核验的0138数据库；消费者身份必须绑定真实消费者issuer/audience，不得复用店铺或平台身份。两个 STORAGE_IDENTITY 必须由实际存储参数通过现有 ossPrivateStorageIdentity 算法计算并相等，不手写虚构摘要。

在完整宿主配置副本中应用这些字段；保留原来已验证的 API/Agent、支付签名和身份配置。PAYMENT_QUERY_INLINE_WORKER=false 与 REFUND_COMMAND_INLINE_WORKER=false 关闭的是旧worker，不是独立支付宝候选调度器。server/bootstrap.mjs 通过 maintenance: commerceRepository 为 createAlipayServerRuntime 注入到期处理；后续组合演练必须检查其 workerReady 和真实数据库到期结果，不能仅凭配置清单证明调度器已启动。

密封输入准备好后，沿用现有入口：

1. `node scripts/check-designer-order-configuration.mjs --check-env`：离线字段/profile检查。
2. 在隔离迁移副本上运行 `node scripts/check-designer-order-resources.mjs --probe-resources`：数据库/JWKS/存储策略检查；不是登录或实际生产图读取验收。
3. 同一隔离环境启动统一API与Agent，验证普通订单、定制下单、未支付取消、库存只释放一次和商家权限；保留0123→0138前后完整账本及备份恢复证据。

正式升级前仍需固定完整运行配置与镜像、共享数据库进程清单、停写后新备份及维护恢复方案。原订单到期上线备份不能覆盖随后产生的新数据。不要给旧0123服务直接设置这份overlay，也不要绕过 local-acceptance-only 或真实AI流量关闭限制。

测试：`node --test tests/unit/designer-runtime-overlay.test.mjs`。测试使用不存在的合成端点及内存配置，不访问网络，不启动服务，不接触真实凭据。

`bind-resources.mjs` 提供显式内存绑定：可信启动器完成原密封帧校验和注入后，将同一数据库、已验证消费者身份及OSS资料映射到 DESIGNER_ORDERS_*。调用前必须已经选择0138完整profile并验证目标身份；函数不推断身份信任、不解密、不修改process.env或文件，不接管服务。已有目标字段与来源冲突时拒绝，不覆盖秘密。它尚未接入已安装启动器；当前0123启动器不能直接调用后用于0138启动，需另行准备精确版本绑定并重新冻结运行时清单。
