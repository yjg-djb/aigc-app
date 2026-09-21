# 订单取消修复：固定镜像与运行包

基线 `f06ee62fb`，修改前标签 `checkpoint/expiry-runtime-before-20260921`。本轮固定只读线上预检再次通过：当前 selected=after、runtimeRevision=1844、progressRevision=225、admissionOpen/businessIdle/newReviewPresent=true；无租约、停服、审核或服务切换。

## 本地交付物

目录 `.tmp/business-release/expiry-runtime-20260921-v1/`：

- 已验收的 API 镜像导出 api-image.tar.gz，83604097 bytes，SHA256 `6da78a6f277f03b89089334b6c743340062b18355b5754a19b028d4602349491`。
- 镜像 ID `sha256:7a8117250553f56a24ece39aa3cfb72f1303a72f2317392cffa7173681947e3e`，源码 `7b4a76a12a5a825b362c9db66dc986a0ec499c84`。本次没有再次构建镜像。
- runtime/ 共82个公开文件；父清单固定为当前已选用的 `8913f216239d98a23c3c7c8db24c7b7be0e9941f8956311b2ae9cfbf6a857378`。
- 新清单 SHA256 `426b0e8e90f0421c72b4cdf6e3374133b62970816ced53728016c0b4bcf3f4e5`。
- 新模板 SHA256 `41484d9577a4d5bb8c71235a73f5c1bcf62f73de7f6854bb85f708310cd8a8a0`。
- 安装器 SHA256 `02a6224102cf03c728acec30a41b63aa3fff0bfa35a15760d1cd95ad2f9e07f6`。
- 拟就位目录 `/srv/ido-mobile-candidate-v1/order-expiry-20260921-v1`，尚未上传或创建。

新增纯本地派生器 `ops/mobile-candidate/derive-order-expiry-runtime.py`，验证整个父文件集，再更换API镜像及release SHA，同步operations配置、模板摘要和安装器摘要。其余模板配置在消除目录重定位后必须逐项完全相等；数据库仍0123，无迁移或新凭据。历史审核记录和预算保留原值，不生成新审核、不延长证明期限。

两次派生逐字节相同；全部82个父文件逐一篡改均被拒绝；其他清单字段及非API镜像完全保留；归档重新读取的大小和SHA一致。Python生成源码编译检查与git diff --check通过。

## 切换与恢复的具体约束

现有 session-review-entry 明确只允许旧的 same-schema-startup-binding-only 计划，且 apply 要求 selected=before。当前已是 after，本次又改变API镜像，因此不能复用该入口、伪造旧状态或只修改其摘要来启动新镜像。新包明确标为 deploymentReady=false，保留必须使用专用绑定切换入口的拒绝标记。

后续切换入口需要绑定上述父/子清单、实际镜像ID与当前原部署日志，沿用原独占锁。实施前核对完整0123账本、独立Agent任务存储、全部配套进程、支付与订单空闲、审核启动证明覆盖维护窗口，以及当前镜像和新镜像各自可启动性；准备最终停写备份。当前“证明存在”不代替上述窗口检查。

入口关闭前的失败不应停止原健康服务。停止后只在持久日志确认状态、锁仍归本次且启动条件有效时恢复；启动结果不明时先检查已运行容器，禁止盲目重复启动或删除日志。即使schema不变，订单取消会产生真实数据变化，回退旧镜像也不能声称撤销已取消订单、库存变化或付款事实。不能自动从旧库覆盖新业务事实。

切换后应核对新release、0123完整账本、身份/管理/API健康、订单后台任务及入口恢复，再独立只读复核。当前尚缺这份真实绑定切换入口及其验收；82文件运行包和镜像不等于可直接上线的完整操作交付。

没有上传文件、修改systemd、停服、迁移、调用支付/审核或构建手机安装包。源码需要回撤时使用本次提交的 reviewed revert，Git不恢复线上数据库。
