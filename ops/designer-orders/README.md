# 0138配套配置准备

后续新增独立 `staging-edge-0138` 服务端部署模式，绑定root只读合同及源码/范围摘要，见 [部署模式验收](../../docs/optimizations/2026-09-21/designer-deployment-profile.md)。`deployment-contract.mjs`只准备公开合同内容，不安装、不启用模式。现有overlay/组装器尚未包含新镜像和合同挂载，不可据此直接部署；以下本地模式限制仍有效。

当前部署阻塞：真实统一入口要求设计师 API/worker 分别显式启用，仅允许回环监听，并拒绝支付宝/Stripe 配置。现网0123模板不能直接叠加本配置后运行0138。`check-startup.mjs` 调用两个实际入口的配置检查；`prepare-runtime.mjs` 在创建输出目录前，用公开配置和合成凭据执行检查，失败不生成交付。检查通过也只代表配置通过，不代表服务已启动或发布已获准。不得通过移除支付配置、放宽监听限制或跳过检查宣称具备部署能力。

隔离支付共存验证增加显式 `CANDIDATE_DESIGNER_ORDER_PAYMENT_PROFILE=alipay-loopback-acceptance`：必须同时启用设计师 API/worker 和 Agent，提供绝对路径的支付宝公开配置，且保持回环监听。默认配置仍拒绝支付，Stripe仍拒绝，启动前后profile漂移仍拒绝。实际 bootstrap 继续校验公开密钥和独立签名 socket，不接受私钥回退。此入口用于先验证同进程兼容性，未加入部署overlay，也不授权公网发布；签名服务缺失时不得宣称整体ready。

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

`startup-0123.mjs` 是与当前线上清单摘要一致的公开启动器快照，保留原样。`prepare-launcher.mjs` 只接受该精确摘要，生成0138启动器和同目录资源绑定模块；原帧格式、角色/执行编号校验、审核范围和启动入口不变。新启动器先在副本中完成全部资源校验，再注入环境，拒绝时不留下部分修改。Git固定这些mjs使用LF，避免Windows换行改变固定摘要。

本地准备命令：`node ops/designer-orders/prepare-launcher.mjs .tmp/business-release/<新目录名>`。只允许仓库忽略输出目录下的新子目录，不覆盖已有交付。生成清单明确deploymentReady=false；两个脚本需作为独立只读文件挂载到同一启动目录，配套镜像必须包含 `/app/server/candidates/designer-order-offline-check.ts` 及依赖。当前已安装运行时清单和挂载均未改变，禁止只替换单个启动文件。

完整公开运行时准备：`node ops/designer-orders/prepare-runtime.mjs <固定0123运行时目录> .tmp/business-release/<新目录名>`。先验证父清单及全部80个原文件，再派生配置、两个启动文件、同目录只读挂载及模板摘要，输出82个清单内文件和清单/拒绝部署入口，共84个文件。OSS超时明确继承已验证的AGENT_APP值，不能用不同默认值造成启动绑定冲突。API镜像和源码引用保持固定；其他服务、审核字段和原支付配置保持不变。输出中的deploy.py仅拒绝执行，实际0138升级需要专用迁移维护流程，不能调用原image-only部署流程。
