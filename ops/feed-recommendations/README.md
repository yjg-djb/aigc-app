# 首页基础推荐服务部署 v1

日期：2026-10-08。用户授权：部署到服务端。当前仅交付第一阶段镜像准备，不代表已经部署或启用推荐。

## 来源和当前服务

- 功能提交：`93d1177402dfb98ed30a0793001a97b095d7cb92`。
- 部署前基线：`24a47200ca950a9017316777fa44c3a28279b0ff`。
- 检查点：`codex/checkpoint-feed-server-rollout-20261008`。
- 服务器：`ido-staging-app-01`，部署 ID `34bcd68236c945dcaa6c181b1d505867`。
- 最后经用户回执确认的镜像：`sha256:b6d7467e266a422397a23c32d677cac2c14c99b35df47547d015938ce62ea4f9`。
- 已上线源码制备提交：`3504cb7ebf0417153da4daab386bfe8977ac20a6`。
- 当前运行目录：`/srv/ido-mobile-candidate-v1/studio-personal-photo-20261008-v1`。
- 当前公开运行清单摘要：`35ee426ca4f02ebe3632b81fe3a461662eb6258f85976b9701bd3cb7f38377c1`。

上线版本是逐次审查的增量源码，不能用整个开发分支直接覆盖。prepare-image.py 从已归档的源码重建 545 个服务端文件，仅移植功能提交的七个改动，形成 548 个文件；其他文件逐字节保留，包括本人照片解析、素材和 commerce-checkout-v2。部署工具不修改支付提供方、原生 SDK 或 APP 配置。

## 第一阶段：镜像准备

将提交后的工具提交 SHA 传给 `prepare-image.py COMMIT DESTINATION`。工具只读取固定 Git 内容，导出可复现的 tar.gz、上传执行命令、进度命令和 image-handoff.json；所有产物有真实摘要、长度、功能提交和工具提交。

在原服务器按既有人工上传流程执行。启动器验证主机、上传文件类型、长度和 SHA-256，以持有的已校验字节安全展开到独占 root 目录；校验失败或重复启动会停止。后台任务 Restart=no、UMask=0077，日志 0600。镜像回执通过独占创建和 fchmod 强制为 0600，不依赖继承的 umask。

构建器再次核对正在运行的父镜像、89 个公开运行文件和父源码证明。构建仅继承固定本机镜像，不拉取依赖；校验完整文件清单、镜像层/配置继承以及隔离环境的模块加载、HTTP 启动和正常关闭。验证容器不挂载现有存储、无网络、只读、非 root，不带部署凭据。最终核对原运行目录和 API 镜像仍一致，输出 `feed-recommendations-image-built-not-deployed`。

本步不会切换服务、安装表、访问支付或构建手机安装包。真实服务器镜像摘要必须来自该回执，不能使用本地替代基础镜像的验证结果充当部署证据。

## 后续切换门槛

收到第一阶段成功回执后，依据实际镜像摘要制作下一阶段包，并验证当前运行状态和私有部署进度。沿用维护锁、关闭入口、待处理任务检查、加密备份和隔离恢复验证；安装并验证新增的三张推荐表，接入每天执行的 30 天会话数据清理，再启用 CONTENT_RECOMMENDATIONS_ENABLED 并切换服务。校验失败按已有流程恢复旧服务；不自动回退数据库，不删除新表或用户反馈。

必须补齐服务器实际执行回执、维护任务结果、游客和登录推荐接口验收后，才可声明启用完成。播放/暂停的客户端呈现仍需用户授权的新安装包和真机验证，服务端部署不能替代它。

## 本地验证

- 13 项部署检查通过：三项 Windows 源码增量/历史产物检查，十项 Linux 构建器/启动器/回执权限检查。真实 receipt writer 在 umask 022 下仍产出 0600，重复写入拒绝且保留原内容。
- 增量重建的全部 548 个服务端文件，在本机已有依赖镜像中完成离线、只读、非 root 的完整启动和兼容验证。该镜像仅是源码验证夹具，不是服务器实际父镜像；服务器会用实际父镜像再次完成验证。
- 第一轮夹具 Dockerfile 使用原始 image ID 被 BuildKit 解释为仓库名，导致元数据请求失败；改用已核对 ID 的本地别名后成功，无依赖变更。交付用的构建器本来就使用已验证的本地别名，不受影响。
- 现有功能实现已完成 72 项相关测试以及服务端/移动端 TypeScript、架构门禁；见功能文档。本轮未重复原生/安装包验收。
- 2026-10-08T15:31:11.720Z 公开 checkout readiness 通过，health/ready 均为 commerce-checkout-v2。该探测不是已登录购买或真实支付验收，也不是新推荐版本部署证明。

Linux 检查命令：`python3 -B -m unittest test_image.RecommendationImageTests test_image.UploadLauncherTests test_image.ReceiptModeTests -v`（只读挂载本目录，无网络）。
Windows 源码检查命令：`python -B -m unittest discover -s ops/feed-recommendations -p test_image.py -k RecommendationOverlayTests -v`。
