# 0138统一服务与Linux独立签名验收

基线 `e7915975e`，检查点 `checkpoint/designer-signer-linux-before-20260921`。2026-09-21 19:41（上海时间）完成。

## 环境与实际结果

使用已有API镜像 `sha256:7a8117250553f56a24ece39aa3cfb72f1303a72f2317392cffa7173681947e3e`，只读挂载当前server、scripts、测试fixtures与AI迁移目录。这是当前源码在旧镜像运行环境内的验收，不是旧镜像自身已具备新功能，也没有构建新镜像或安装包。

固定PostgreSQL镜像 `sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94`，network=none、无端口发布、数据位于tmpfs。API验收容器共享该隔离网络命名空间，只读根文件系统、删除全部capabilities、no-new-privileges；/run与/tmp为临时内存目录。未挂载线上密钥或数据。

`scripts/probe-designer-signer-linux.mjs`（执行字节SHA256 `fbe3d55b231ead8144a42fc2ad40fbd9f30507aeecaadc95f3992eec17994b64`）完成：

- 在空合成数据库应用真实迁移，统一服务实际报告0138。
- 独立子进程生成合成商户私钥，仅通过IPC返回公钥；运行真实Unix socket签名服务器、策略校验和API签名客户端。
- 实际生成App支付签名串并用公钥验证RSA2签名，未调用支付网关。
- 实际experience入口装配Agent host、设计订单API、支付宝调度器与bootstrap，整体健康返回200。
- 停止签名服务后，真实socket检查与签名请求失败，健康返回503，付款入口返回503（ALIPAY_WORKER_NOT_READY）。
- 同一子进程用同一密钥重新监听，签名验签通过，整体健康恢复200；API与Agent正常关闭，无强制终止请求。

最终报告：`readySequence=[200,503,200]`、`rsa2Verified=true`、`outagePaymentStatus=503`、`channelRequests=0`、`realPayment=false`、`releaseReady=false`。ESLint与差异检查通过。验收容器已清理，本轮标签容器列表为空。

## 证据边界

身份JWKS与私有存储使用合成测试传输，AI上游无任务且明确禁止实际执行，未证明真实AI、存储、消费者登录或支付渠道成功。正常签名验证直接使用真实签名客户端，未创建一笔真实支付、未证明付款成功回调。故障付款测试仅证明就绪门禁拦截，不替代正常订单支付端到端验收。

首次脚本缺少AI迁移文件挂载，第二次合成策略多传keyMode被严格拒绝，第三次漏接实际试衣媒体清理组件导致worker不就绪；分别补齐挂载、修正夹具字段、接入原清理服务后重新在空库执行通过，没有修改生产判断或替换健康检查结果。

## 主线位置

已完成隔离共存、订单自动取消幂等、Linux真实签名正常/故障/恢复验证。下一步为受控服务器网络入口适配及其验证，随后重新冻结交付与维护恢复方案；当前部署overlay仍不能直接上线。真实店铺付款后生产图下载与真机验收仍待完成。

回退为审阅后revert本步脚本和文档；本次没有线上变更需要远程回退。
