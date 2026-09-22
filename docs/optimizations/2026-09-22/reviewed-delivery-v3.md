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

### v3/v6真实交付及只读预检已通过

用户在精确交付授权问题后明确“继续下一步”，按已列明上传/独立安装/只读范围执行。两份原摘要归档SCP成功；服务器验证工具归档及安装器后原子安装37份源码。通过完整源码验真上下文执行固定stage-reviewed-delivery，v6返回candidate-staged、serviceSelected=false。原旧目录保留。

真实renew_review(check)返回review-renewal-preflight-passed：Progress235基线、旧服务健康、schema/空闲通过；maxCalls=18、used=13、otherCount=13、unresolved=2，新记录不存在，newFresh=false。完整历史SHA256=aaf0511a53279367f94fc7169340dbc135a9e19ae8708754ddf56a032c203f1b；预算SHA256=8a8f66e130f038c686b52f832d8e98a3121fd7bc96cd4ce45ae24b79e318e171。moderationPosts=0，serviceSwitches=0。

候选84份清单文件、既有镜像及实际linux-release的16项启动/realm材料通过；admission仍关闭，旧服务选择未改，deploymentReady=false。首次只读调用错误地将VerifiedRelease当作context manager，报TypeError；按已有close接口修正检查脚本后通过，未改服务器源码或放宽检查。服务器固定测试图片再次核验1,839,859字节、SHA256=079c8876216e8e504ca8630082655f565ff44ccf033b45357a0b7e4648136847，未发送给供应商。

主线位置：里程碑1的新版真实交付与只读预检完成，下一项为取得新有效审核证据；0138尚未激活或迁移，业务闭环未验收。下一次审核需新增明确许可（旧一次许可已消耗）：同一图片发送阿里云cn-shenzhen ImageModeration/baselineCheck，固定probeId=69717a06-9661-4654-84f0-3d023aa994cd，至多一次POST，可能产生一次费用；预期占用13至14，不删历史/未决，不重试未知结果。成功后仅执行完整只读maintenance check；不包含停服、迁移或手机构建。自动化维持PAUSED等待该外部动作授权。

### 单次新审核及完整维护预检通过

用户在单次审核具体范围后明确“继续”。验真已安装v3后只执行一次renew，返回accepted；moderationPostsTotal=1，modelCalls=0，serviceSwitches=0。固定新记录completed/allow且fresh，额度13→14，上限18、原13条历史及2条未决保持；历史和预算摘要与审核前相同。不可变意图/回执保存在/var/lib/ido-designer-review-20260922-v1。该次付费许可已经使用，后续不能重复renew或换编号重试。

随后真实entry.check通过：sourceSchema=0123_management_account_domains，targetSchema=0138_designer_order_intents，progressRevision=235，maintenanceAuthorized=false，servicesStopped=0，containersCreated=0，moderationPosts=0，candidateAdmissionOpened=false。这证明完整维护预检当次通过，不是0138已迁移，也不是证明永不过期。

当前下一项为具体受控维护授权，见maintenance-v3-execution-scope.md。没有执行execute、停服或迁移，未构建安装包。自动化继续保持暂停，等待这个外部执行范围的确认。
