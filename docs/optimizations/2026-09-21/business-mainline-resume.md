# 业务主线恢复推进

本轮用户同意优先推进待上线改动与业务闭环，停止扩展登录维护演练。修改前标签 `checkpoint/business-release-before-20260921`。

## 当前线上只读证据

执行原固定 SHA256 的 session-review-preflight --check，通过：runtimeRevision=1844、progressRevision=225、selected=after、admissionOpen=true、businessIdle=true、newReviewPresent=true。本次 leaseAcquired=false、moderationPosts=0、serviceSwitches=0。仍未部署最新业务源码或修改登录期限，证明存在不代表后续维护时永久有效。

## 更新业务交付基线

新增 `scripts/prepare-business-source.mjs`，从已提交 Git HEAD 生成源码 tar 和完整迁移清单，不包含未提交文件；确认半小时取消修复提交为祖先，并与既有审核清单逐条核对。拒绝覆盖已有交付目录。不是服务镜像或手机安装包构建。

已生成 `.tmp/business-release/mainline-20260921-v1/`：

- sourceCommit=`b24627cfdd8e7930eb74a3bbe9838192288d59ad`，sourceTree=`8a19b66b052f08e5ccb94d9353e1005c7a38f53c`。
- 包含取消修复 `da45c291c859980a9e7299ab0cbc06caee4808af`。
- source.tar：174489600 bytes，SHA256=`ad0055c70cd400f41e722494682456b5e563859870897ac487f462303400555f`。
- 0123 基线123条；0138候选127条，追加0135–0138四条。完整清单摘要仍为 `50422f6ff02048400fe724d9760cac5e3406aa8733f0cd9961e092baa526ce28`。

## 优先次序

1. 半小时未支付取消修复优先准备同0123数据库版本的服务器镜像及兼容验收，无需等待0138数据库升级。
2. 定制购买0138仍须完成数据库迁移、私有存储及配套进程交付；当前候选限制 staging/local-acceptance-only，禁止真实 AI 用户流量，不能直接视为现有完整服务的替换品。
3. 真实店铺登录、已付款定制订单及生产图下载仍缺真实验收；支付与手机发布缺口保留。每次手机安装包构建仍单独批准。

本轮源码交付脚本实际运行和 ESLint 通过。此前订单取消266项验证是既有证据，本轮没有重新计算为新增测试。上述归档尚未上传或部署。
