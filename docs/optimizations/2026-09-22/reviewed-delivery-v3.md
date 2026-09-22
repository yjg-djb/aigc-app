# 新版独立交付审阅单

状态：本地已固定并逐项验真，尚未上传。源码提交 `fb0e2ef4eb6ca727676e151bc77f3b8bf50c146e`。现有旧v2上传授权仅针对旧归档，不覆盖本清单；本次需要新载荷的具体上传/独立安装授权。

| 本地文件（.tmp/business-release） | 字节数 | SHA256 |
|---|---:|---|
| designer-runtime-20260922-v6.tar.gz | 3402861 | 8c80f9cc4be9956bcc6a20cb08532df6826518b1bdc2807cee0f1a2be8db20d6 |
| designer-maintenance-tools-20260922-v3.tar.gz | 68440 | 7a3f2d0f134a036259c5c0a3d1da34631a3a7a84c81ba1f8acb4dee676117445 |

运维包含37份源码及清单，候选含84份文件及清单；无新增镜像或手机构建。候选包含既有发布配置及内部运维代码，不含凭据。工具manifest SHA256=ec5fe5a3f622d2e9c93e736ddae6d8478c45ac1212ec8bbedef261fce9b490dd；安装器=b2b696d6dae10a2857e3c036133297447350095b0d90e0b7bd399ab19f763c5c；宿主入口=f39d8451b2a71f0f393792cba6b535870b494d22cd24964a9674dee70b49a031。

## 授权后的限定操作

1. 向 `ecs-user@47.115.73.81:/home/ecs-user/designer-prestage-20260922-1e8f5f1fb/` 上传这两个精确归档。沿用已固定SSH主机密钥和本地密钥，不输出密钥内容。
2. 先核对远端长度/归档SHA，再核对归档内安装器SHA。以固定maintenance-installation原子安装到 `/srv/ido-mobile-candidate-v1/designer-maintenance-tools-review-20260922-v1`，不覆盖旧工具目录。核对完整manifest与37份源码。
3. 调用已验真的stage-reviewed-delivery，将精确候选原子暂存到 `/srv/ido-mobile-candidate-v1/designer-orders-0138-review-20260922-v1`。拒绝异物或已修改文件，admission为空，服务不选择该目录。
4. 通过验真宿主入口调用 `renew_review(mode='check')`，只核对旧opened235完整基线、健康/空闲、实际预算历史及新记录是否存在。允许原Progress锁取得/释放；不写审核意图，不获取审核密钥，不调用提供方，不调用execute。
5. 校验v6实际发布材料与空admission，确认旧服务配置仍有效。任何不符即停止并报告真实原因；不放宽检查或覆盖异物。

明确排除：付费审核、停服、业务数据库迁移/写入、服务切换、安装包构建/EAS/构建源上传。完整维护check在新有效回执尚不存在时应拒绝，本次只执行审核准备check和候选静态预检。

## 恢复及后续

两个新目录独立于旧运行目录，安装/预检不切换服务，失败保留原现场以便核对。不要用Git回退声称恢复远端文件或数据库。源码阶段恢复优先审阅revert，原基线6dbdfa9ed及checkpoint/designer-review-binding-before-20260922保留。

只读预检通过后，依据当时真实结果再审阅至多一次固定图片审核和有界维护窗口；当前没有这些新增外部动作的授权。真实定制下单、库存、超时取消、店铺生产发货及平台售后仍待线上验收。
