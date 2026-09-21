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

## 同0123服务器 API 镜像已准备

提交业务交付基线后，复用 `scripts/prepare-management-api-image.mjs` 生成干净已提交源码上下文；初次缺少输出父目录，创建本地父目录后正常完成。固定原有基础镜像 `sha256:94971749994c8ef944491364cd951c048e3134943fb3c7de8f47c51cb347d187`，执行禁网、禁止拉取的服务器 Docker 构建，无依赖安装或升级。

- 镜像源码：`7b4a76a12a5a825b362c9db66dc986a0ec499c84`，包含半小时取消修复。
- 本地标签：`ido-management-api:7b4a76a12a5a`。
- 镜像 ID：`sha256:7a8117250553f56a24ece39aa3cfb72f1303a72f2317392cffa7173681947e3e`。
- 源码清单：487 文件，摘要 `3bb41099df12a324eea71bac35db15cb3045d55595e9866fdafff727470de74b`。
- 独立验证原基础层前缀完全保留，最终 USER=1000:1000、NODE_ENV=production、APP_RUNTIME_MODE=staging、APP_SCHEMA_VERSION=0123_management_account_domains；真实 AI 用户流量保持关闭。
- 在额外的只读、禁网、去除 capabilities 的临时容器中再次核对源码摘要、文件集合和模块导入，通过后自动清理。

镜像内包含当前完整 server 源码，因此不是仅一个文件的热补丁。此次检查未启动连接真实数据库/存储的 staging host，尚不能证明新旧配套进程完全兼容；旧管理升级计划的读取验证不是执行0121→0123迁移，实际目标仍为既有0123，未执行任何迁移。

本地回执 `.tmp/management-check/order-expiry-api-image-receipt.json`，上下文 `.tmp/management-check/api-image-7b4a76a12a5a/`。下一项是候选镜像在0123及当前配套配置下的业务运行验收、固定新运行包与切换恢复方案，再推进线上切换。新镜像尚未上传或部署；本次是服务器镜像，不是手机安装包。
