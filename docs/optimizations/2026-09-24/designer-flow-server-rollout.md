# 创作与展示服务端切换交付

当前状态：用户于 2026-09-24 回传的服务器结果确认 **`designer-flow-live`、`admissionOpen=true`**。stage、preflight、数据库备份与扩展、服务切换和健康检查均按脚本完成。回执镜像、schema checksum 与本文件固定值一致，`paidCalls=0`、`mobileBuilds=0`、`deviceAccepted=false`。服务端已上线；不能据此认定真机或 5–10 轮付费模型测试完成。

## 固定来源

- 应用源码：`d4b3d7894265847908ea3d6ac66152987d7fbc51`。
- 部署工具源码：`fcd6c91805fb4d65c88c0c116f89cf6137497e94`。
- 工具修改前基线：`a9bb5c617`，标签 `checkpoint/designer-flow-rollout-before-20260924-a9bb5c617`。
- 旧运行目录：`/srv/ido-mobile-candidate-v1/display-stability-20260923-v1`。
- 旧 manifest：`073911a4499a1eff7c58d39978cbad90ffabc119f2bcf1dd6cae8900fdc29ce6`。
- 旧模板：`afcfeabc8468c48de0519e0555f6a3cc6f2b29f8dc6a56facec8261be6408b12`。
- 已观察网关 SHA：`8229dc368e44fdf67ca5b2b5f5abd74fb83bd3ea9c01296a25e57c63bba7da19`，与本地完整运行目录一致。
- 新 API 镜像：`sha256:bbdcad0974d08394ff90d8e4d7f3b2074746314818a0792bdf2d4a934965cd99`。
- 新 agent 镜像：`sha256:0eaa6f7e149bac07fb7a669f1002cfa7273bb595a8da6f105a70e00cb1213426`。

## 单文件交付

文件：`.tmp/designer-flow-rollout-fcd6c91805fb/designer-flow-rollout-v1.py`，35,402 字节。

- 文件 SHA-256：`6f8f0a54682bce5cd5b6ccdaa9f376fa0109a62ceb47ae6d2639ea16cbc0ad0b`。
- 操作 scope SHA：`ed4bba4592230b6289266900f0bce77019a733b62e645238ff7b710bb318efb9`。
- 新运行目录：`/srv/ido-mobile-candidate-v1/designer-flow-20260924-v1`。
- 新 manifest：`cd328d8df4e5138ce1c1e19daf1e0c29af3f4de89c54f9bf2b415a7c4c825f1b`。
- 新模板：`666d9c755111c554990cabc988c409ff6726b1a2e8f8737caf1d950d07ed78ed`。
- 数据库扩展 checksum：`cf1962c17feaec19a34ceafc3179986c0f688b385e4f173d34fe5da777ca29dd`。

`stage` 重新核对实际旧运行目录全部文件、当前镜像与挂载、已构建镜像的离线源码检查，然后派生新目录，并用实际启动器校验公开输入。该步骤不安装数据库扩展、不切换服务、不调用模型。

`check` 持有既有运维锁，验证当前服务、空闲业务队列、连续运营配置、登录页面与新目录。失败时不停止当前服务。

`apply <scope>` 暂停接收新业务，复核空闲状态，保存数据库 custom-format 备份并验证目录；事务安装扩展；切换两个固定镜像及网关文件、启用生成流程开关；验证服务、后台页面和登录主题后重新开放。过程输出阶段状态。没有新手机安装包构建、目录/额度扩大或付费模型请求。

数据库变更不只包括新表，还包括参考图授权、路由提交校验函数的兼容扩展、未派发任务终止原因及对应字段扩展。历史迁移账本不重写。备份放在独立操作目录 `designer-flow-switch-20260924-v1` 下的 `app-before.dump`，权限 0400，并保存摘要回执；此备份完成目录验证，不宣称完成全库恢复演练。

## 失败与回退

切换前数据库步骤失败时，先确认旧服务健康再重新开放，不重复重启。切换或新服务检查失败时，只尝试一次恢复旧目录及镜像。恢复失败则关闭入口并停止服务，保存错误阶段，不循环重试。只回退运行时，保留新增数据库证据，不自动删除扩展或整库恢复。Git 回退仅影响跟踪源码，不撤销数据库或服务器操作。

如果最终不是 `designer-flow-live`，保留输出，不重复 `apply`。特别是已有 intent、阶段目录或启动 claim 时，必须依据回执分析；不能绕过限制换一个目录重跑。

## 验证证据

- 最终 Linux 隔离容器中，交付工具及部署/回退测试 **25 项通过**，无网络，无 Docker socket。
- 本地专用 PostgreSQL 临时库：实际 psql 执行安装成功，重复直接执行拒绝，历史迁移记录一致，custom-format dump 目录验证通过。
- 实际派生的网关 bundle：8 类图片路径使用 8 MiB / 30 秒规则，方法/服务/非法路径测试通过；普通 API 限制保持不变。Node 语法校验通过。
- 在一次性 Linux 容器的临时 `/srv` 下，用实际 `linux-release.py` 验证新目录成功，`credentialsRead=false`、`dockerActionsExecuted=false`。最初测试夹具的临时目录权限不匹配，修正为实际部署的 0755 后通过；未放松真实启动器校验。
- Ruff 及 Node 语法检查通过。

后续只读外网验证：`/api/health` 返回 200；固定已确认服务器 IP、保留 TLS 校验访问 `/api/health/ready` 返回 200（约 0.079 秒），无效参考图 token 返回 401（约 0.047 秒）；再通过正常域名访问 ready 返回 200（约 0.198 秒）。这只是三次请求的客户端总耗时，不是出图时长。先前两次 PowerShell 请求出现传输异常，未把它误报为模型失败，也未关闭 TLS 校验。

客户端差距已核对：现有安卓 `0.1.0 (11)` 来源为 `71af6fded1b8a2730b8c331beb3dd941480b2d77`，与本轮应用源码相比移动端共 17 个源码/测试文件存在差异，不能当作最新版验收。已请求批准再构建、安装一次安卓测试包，不包括 iOS 或自动重试；授权回复前不创建构建任务或上传源码。

剩余验收：实际请求成功率/生成时长/模型一致性、最新 App 客户端的用户流程。新的 APK/IPA 构建仍需用户针对该次构建的授权。
