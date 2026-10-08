# 首页基础推荐服务部署 v1

准备日期：2026-10-08；上线确认：2026-10-09（北京时间）。用户授权：部署到服务端。推荐版本已成功切换，公网推荐与结算健康复核通过。证据见 [observed-service-live.json](observed-service-live.json)。

## 来源和部署前服务

- 功能提交：`93d1177402dfb98ed30a0793001a97b095d7cb92`。
- 部署前基线：`24a47200ca950a9017316777fa44c3a28279b0ff`。
- 检查点：`codex/checkpoint-feed-server-rollout-20261008`。
- 服务器：`ido-staging-app-01`，部署 ID `34bcd68236c945dcaa6c181b1d505867`。
- 部署前经用户回执确认的镜像：`sha256:b6d7467e266a422397a23c32d677cac2c14c99b35df47547d015938ce62ea4f9`。
- 部署前源码制备提交：`3504cb7ebf0417153da4daab386bfe8977ac20a6`。
- 部署前运行目录：`/srv/ido-mobile-candidate-v1/studio-personal-photo-20261008-v1`。
- 部署前公开运行清单摘要：`35ee426ca4f02ebe3632b81fe3a461662eb6258f85976b9701bd3cb7f38377c1`。

上线版本是逐次审查的增量源码，不能用整个开发分支直接覆盖。prepare-image.py 从已归档的源码重建 545 个服务端文件，仅移植功能提交的七个改动，形成 548 个文件；其他文件逐字节保留，包括本人照片解析、素材和 commerce-checkout-v2。部署工具不修改支付提供方、原生 SDK 或 APP 配置。

## 第一阶段：镜像准备

将提交后的工具提交 SHA 传给 `prepare-image.py COMMIT DESTINATION`。工具只读取固定 Git 内容，导出可复现的 tar.gz、上传执行命令、进度命令和 image-handoff.json；所有产物有真实摘要、长度、功能提交和工具提交。

在原服务器按既有人工上传流程执行。启动器验证主机、上传文件类型、长度和 SHA-256，以持有的已校验字节安全展开到独占 root 目录；校验失败或重复启动会停止。后台任务 Restart=no、UMask=0077，日志 0600。镜像回执通过独占创建和 fchmod 强制为 0600，不依赖继承的 umask。

构建器再次核对正在运行的父镜像、89 个公开运行文件和父源码证明。构建仅继承固定本机镜像，不拉取依赖；校验完整文件清单、镜像层/配置继承以及隔离环境的模块加载、HTTP 启动和正常关闭。验证容器不挂载现有存储、无网络、只读、非 root，不带部署凭据。最终核对原运行目录和 API 镜像仍一致，输出 `feed-recommendations-image-built-not-deployed`。

本步不会切换服务、安装表、访问支付或构建手机安装包。真实服务器镜像摘要必须来自该回执，不能使用本地替代基础镜像的验证结果充当部署证据。

## 后续切换门槛

收到第一阶段成功回执后，依据实际镜像摘要制作下一阶段包，并验证当前运行状态和私有部署进度。沿用维护锁、关闭入口、待处理任务检查、加密备份和隔离恢复验证；安装并验证新增的三张推荐表，接入每天执行的 30 天会话数据清理，再启用 CONTENT_RECOMMENDATIONS_ENABLED 并切换服务。校验失败按已有流程恢复旧服务；不自动回退数据库，不删除新表或用户反馈。

服务端启用须有实际执行回执、初始维护任务及游客接口验收证据。已登录个性化行为须单独验收，不以公网检查代替。播放/暂停的客户端呈现仍需对应安装包和真机验证，服务端部署不能替代它。

## 本地验证

- 13 项部署检查通过：三项 Windows 源码增量/历史产物检查，十项 Linux 构建器/启动器/回执权限检查。真实 receipt writer 在 umask 022 下仍产出 0600，重复写入拒绝且保留原内容。
- 增量重建的全部 548 个服务端文件，在本机已有依赖镜像中完成离线、只读、非 root 的完整启动和兼容验证。该镜像仅是源码验证夹具，不是服务器实际父镜像；服务器会用实际父镜像再次完成验证。
- 第一轮夹具 Dockerfile 使用原始 image ID 被 BuildKit 解释为仓库名，导致元数据请求失败；改用已核对 ID 的本地别名后成功，无依赖变更。交付用的构建器本来就使用已验证的本地别名，不受影响。
- 现有功能实现已完成 72 项相关测试以及服务端/移动端 TypeScript、架构门禁；见功能文档。本轮未重复原生/安装包验收。
- 2026-10-08T15:31:11.720Z 公开 checkout readiness 通过，health/ready 均为 commerce-checkout-v2。该探测不是已登录购买或真实支付验收，也不是新推荐版本部署证明。

Linux 检查命令：`python3 -B -m unittest test_image.RecommendationImageTests test_image.UploadLauncherTests test_image.ReceiptModeTests -v`（只读挂载本目录，无网络）。
Windows 源码检查命令：`python -B -m unittest discover -s ops/feed-recommendations -p test_image.py -k RecommendationOverlayTests -v`。


## 第二阶段：已据实际镜像回执准备切换

2026-10-09：用户提供第一阶段成功回执。真实镜像为 `sha256:c01276afb3746e7433bf5c0a54e3ea858c036734c5f85d97fd1fb4d866078e97`，完整回执在 observed-image-receipt.json；这仍不表示服务已切换。

切换脚本读取 root 私有回执并比较全部字段，重新运行父/新镜像离线证明。运行目录仅更改路径、API 镜像与 CONTENT_RECOMMENDATIONS_ENABLED=true；其余 89 项公开资产及结算/照片/素材功能保持来源约束。共享维护锁贯穿切换，独占意图、时间窗、前进启动一次和恢复启动一次规则继续生效。

关闭入口并确认空闲后：加密备份全部应用表，在无网络临时 PostgreSQL 容器恢复，核对数据摘要，再在同一恢复容器试装新推荐表和验证精确 catalog。临时容器删除确认、源库摘要未变后，才运行生产库的单事务增量 DDL。不会修改历史迁移记录，不会自动还原数据库。新表按列、默认值、约束、索引有效性、RLS、授权和策略数量完整核对。

清理任务使用独占 root 脚本，固定每天北京时间 04:20（最多随机延后 10 分钟），与部署共用维护锁；持锁冲突跳过一次，避免同部署并发。仅在该版本切换回执成功、入口正常、运行镜像/目录/数据库身份匹配时执行。SQL 只删除超过 30 天的推荐会话，明细级联删除，保留“不感兴趣”。初始清理在新服务验收期间执行；定时器启用和 active/enabled 验证成功后才写完成回执。恢复旧服务时先停用该定时器。未来更换服务版本须接管或停用此绑定任务，不可把旧任务成功日志当新版本清理证明。

验收包含新服务健康、commerce-checkout-v2、素材公开路由、管理端资源和内外两条游客推荐路径，明确要求 strategy=rules-v1。游客检查会产生必要的推荐快照，不能称此阶段数据库写入为零。没有发布作品、支付或替用户发送互动。已登录 APP 的个性化行为与真机播放仍是后续验收事项。

本轮验证：32 项 Linux fixture 测试通过，覆盖源码清单、回执安全、实际 public release readers、维护锁、状态迁移、部分选择恢复、启动失败恢复、DDL/定时器失败恢复、定时器所有权、游客策略字段、密封入口组装。另有独立 PostgreSQL 16 测试验证实际 SQL 安装、精确 catalog、重复安装拒绝、错误数据库身份拒绝、过期清理/级联和持久偏好保留。minimal Python fixture 不含 cryptography，因此密封入口组装测试显式替身仅替换该既有依赖的导入，不执行备份；实际加密恢复和升级演练必须在服务器切换前成功。真实 systemd timer 的运行验收也在服务器执行，不宣称已在本机启动 timer。

修复了本地测试发现的 DDL search_path 问题（建表明确使用 public），没有把失败测试产生的脚本交付服务器。夹具需要 root 所有权/权限模拟的能力；生产验证容器仍使用原来的受限权限。

## 上线结果：2026-10-09

用户回传切换任务 `ido-feed-recommendations-switch-335213957538.service` 成功结束：Result=success、ExecMainStatus=0；inactive/dead 是一次性任务结束状态。最终回执为 `feed-recommendations-service-live`，入口开放、三张推荐表已安装、规则 `rules-v1` 已启用，素材和本人照片解析仍启用。

- 镜像：`sha256:c01276afb3746e7433bf5c0a54e3ea858c036734c5f85d97fd1fb4d866078e97`。
- 镜像源码制备提交：`18f3e40077fff96230ba8103205dc2609b50b50b`；切换控制器：`3352139575385f649475a9d8ebe494bf39fb04c1`。
- 该控制器成功路径选择的运行目录：`/srv/ido-mobile-candidate-v1/feed-recommendations-20261008-v1`。运行清单摘要 `00fe6d53a846cd7075de2214f631283b7a8b4a72557a5eec0fc4e8a4a7afddae`，模板摘要 `39fefd4c8e777a107134e58bbaede4b2cf0b3a6b4dba4c7ac84e93c8234105d4`，与封存 switch-handoff.json 对应。
- 成功回执表明控制器的加密备份、隔离恢复/升级演练、表验证、初始清理和定时器 active/enabled 门槛已通过。每日清理定时器为 `ido-feed-retention-34bcd68236c945dcaa6c181b1d505867.timer`，保留窗口 30 天；尚未独立观察后续日程触发。
- 2026-10-08T16:21:09.844Z（北京时间 10 月 9 日 00:21）独立公网结算健康检查通过，contract 为 commerce-checkout-v2。接口自报 releaseSha 是继承的基线标记，不能代替本次镜像源码 SHA。
- 2026-10-08T16:21:10.512Z 独立请求游客推荐接口成功，strategy=rules-v1，返回 2 条且有下一页，每条含会话标识、tracking=false；未存储内容正文或用户标识。

本次没有构建 APP 或执行真实支付。已登录个性化反馈、手机播放/暂停以及实际推荐效果仍需对应客户端验收。历史 image/switch-handoff 与 validation 文件保留导出时状态，当前上线状态以 observed-service-live.json 为准；不要重复运行已完成的启动命令。
