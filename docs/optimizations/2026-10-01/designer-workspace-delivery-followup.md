# 独立草稿配套交付：主 API 入口修复与现场版本核对

2026-10-01。用户要求继续下一步，明确“没有我的指示先不要弄安装包”。本轮仅推进服务端入口联调、草稿 schema 维护验证和源码交付准备；没有修改 UI、上传手机源码、创建 IPA/APK/EAS 任务或调用付费模型。

服务器已收到 `workspace-live` 实际切换回执，草稿配套 schema 和两份修复镜像已上线；外部 HTTPS 11 项只读核验通过。详见[上线结果、证据边界与原计划下一步](designer-workspace-live-acceptance.md)。手机安装包未更新，真实生成/体验验收仍待完成。

## 2026-10-01 第四次回执：切换成功，外部入口核验通过

用户终端完成 stage/check/apply，`workspace-live`、`admissionOpen=true`，新镜像与 schema checksum 对齐；未触发失败恢复。独立 HTTPS 确认 API/Agent 健康、推荐首屏 20 项、搜索 1 项、下一页 11 项且不重复；4 个个人入口及无效令牌均按预期 401，封面资源 HEAD 可达。共 11 项只读通过。原模板匿名 401 卡点已消除；备份文件摘要未另读，登录后草稿写入/恢复、山形真实效果、新界面真机体验不由这份匿名验收代替。后续回到原创作—保存—展示验收，不重跑切换或新增打包。详见[本次完整记录](designer-workspace-live-acceptance.md)。

## 2026-10-01 第三次回执：镜像已构建，切换材料已验证

API/Agent 分别验证 522/143 个文件，来源与候选提交一致，新增草稿配套命令验证成功；最终状态为 `workspace-images-ready-not-deployed`。根据实际镜像 ID 封装单文件切换器，沿用既有用户切换授权。34 项运维测试、90 文件 Linux 发布输入、真实 PostgreSQL 安装与独立备份恢复演练通过，静态与封装摘要检查通过。线上 stage/check/apply 尚待用户在阿里云终端执行；受理关闭、备份、草稿 schema、模板读取健康检查和一次旧版恢复均纳入固定范围。没有构建手机安装包、改 UI 或调用付费模型。详见[切换交付、命令、测试及恢复界限](designer-workspace-server-switch-delivery.md)。

## 2026-10-01 第二次回执：Agent 与数据库核对完成

用户提供 `codex-clipboard-433e58a8-0b01-446c-bc7d-9b3762ee89e9.png`，命令返回 `IDO_NEXT_READONLY_OK`。API/Agent/应用数据库镜像均符合已保存运行清单；Agent 的 6 个源码、校验器及启动摘要与历史材料逐字节匹配，生产 `presentation.py` 同时与 Git 基线 `8b4cbee5a` 精确一致，最小候选 `10905c012` 适用。

数据库名称为固定候选库，systemIdentifier=`7683155203019587622`，OID=`16384`，大小 28,089,367 字节，历史迁移头 `0138_designer_order_intents`。已有 `designer_generation` version 1/checksum 匹配；`designer_workspace` 和其版本表均不存在。9 类未完成生成/Agent/对话/媒体/意图/支付/退款计数均为 0，**仅是本次读取快照，正式切换仍要关闭受理并重新读取**。

[第二次回执与六项摘要](designer-workspace-agent-db-observed-evidence.json)。这消除了 Agent 版本和数据库目标未知的阻塞；没有执行备份、schema 安装或服务切换。

已准备固定父镜像的离线构建脚本：API 27 个生产文件，Agent 1 个生产文件；不带当前分支的额外 Agent 计时/v4 依赖。完整历史源码复原并叠加后，API 522、Agent 143 个文件及实际校验器导入均通过；12 项交付边界测试通过。两者属于本地源码/工具证据，实际服务器 Docker 构建回执仍待执行。交付阶段先生成并验证两份服务端镜像，取得实际 ID 后再形成精确运行清单和带备份的 schema 切换材料，不虚构镜像 ID。

本轮检查点 `checkpoint/workspace-image-delivery-before-20261001-63eaf224d`。原主线 C06/C07、D01/D04、X01/X02/X06 继续；山形真实展示与新 UI 真机验收均未关闭，不创建手机安装包。

## 2026-10-01 用户终端回执：API 基线已核对

用户回传 `codex-clipboard-c5863d50-d862-40b0-8ff0-6f4872d04148.png`，显示只读命令成功结束并返回提示符。已逐项转录核对，证据来源是用户截图，尚未恢复直接 SSH/Edge 主机通道。

- 实际 API 镜像 `sha256:4bd765730726335c4ee44470c0d8b41908b0582b1ddeb11083722fe493e7f5fe`，容器运行中；启动路径属于 `native-admission-20260927-v1`。
- 宿主 manifest 为 25,765 字节、`3e75f106b4aea03c3322acdfa2389c1cba0cf65675a719d4527edd1ae8bad3da`，与保留的 9 月 27 日交付材料一致。
- 本次读取的 29 个 server 文件与 API 源码基线 `7fe4a77f5535d1bf018301d8f11d2cbf49194e34` 对齐：15 个 Git 原字节相同，3 个准确转换 LF→CRLF 后字节/摘要相同，11 个在两侧均不存在。这是指定文件核对，不冒充完整镜像验真。
- 三处 CRLF 文件为 `designer-session-routes.ts`、`agent-app-host.ts` 和 `display-try-on-repository.ts`，属于旧基础镜像文件；没有把换行差异误判成业务修改或直接忽略摘要。
- 新草稿 repository/schema、进度与计时等文件尚未进入运行 API。数据库是否存在新 schema 仍未读取，不能由镜像缺文件推断数据库为空。

[现场截图转录与逐文件比对](designer-workspace-api-observed-evidence.json)。原命令输出中的 `deploymentApproved: false` 是只读工具的固定字段，不代表用户未授权继续切换；用户既有授权保留。

已按实际 API 基线重新形成独立源码核对包：27 个生产源码、30 个归档成员，90,493 字节，SHA-256 `55e5ec1eeb5e485d3351551806eea7c9bf0d2f9ad95a038cee4acdf4bf131eaa`。旧 8b4cbee5a 参考包保留历史记录；本轮材料用于接续匹配，不能直接覆盖服务器，也不能盲目把 LF 补丁套在 CRLF 文件上。每个归档成员均重新读取核对。详见[新材料摘要](designer-workspace-api-observed-source.json)。

下一条[合并只读命令](designer-workspace-agent-db-readonly-command.txt)核对固定 API/Agent/数据库容器身份和重启时间、Agent 6 个源码/清单/启动摘要、数据库身份/大小、草稿结构存在性及未完成业务数量；前后核对容器及父清单，数据库使用 READ ONLY / ROLLBACK。只输出摘要、结构和计数，不输出凭据或用户记录。命令 Python/内嵌 Python 语法已验证，**尚未远端执行**；结果采用分行展示。

实际剩余：Agent 源码与运行配置、数据库 schema/备份与恢复准备、临近切换的受理及任务空闲复核、完整新镜像验证与受控切换。当前不是仅等待原 API 取证；也还没有部署、安装 schema 或完成新一轮真机验收。原展示 P0 保持未关闭。

本轮检查点 `checkpoint/workspace-observed-readback-before-20261001-2168da472`；只新增诊断/交付材料与记录，没有修改业务 UI 或构建手机安装包。

## 本轮实际修复

发现上轮仅验证设计师路由、没有覆盖主 API 入口的遗漏：`bootstrap.mjs` 对所有托管 AI 路径先强制登录，因此原本公开的“推荐模板/搜索”到不了新路由。使用真实 PostgreSQL、真实主 API、设计师 companion 宿主与签名 JWT 夹具复现 **预期 200、实际 401**。

修复提交 `fc06ed76c98b7c72bf79a0f83b9e37302a7f4a10`：

- 主入口与具体路由共用严格的匿名推荐模板 GET 判定，仅允许准确路径、默认或 recommended 栏目及限定查询字段。
- 草稿、余额、关注和收藏仍需要登录；显式无效令牌不降级为匿名，错误管理身份域仍返回 403。
- 完整入口用例覆盖匿名模板读取、真实用户建会话/保存草稿/读取列表、商家身份拒绝和不触发生成；原商家/平台/消费者隔离回归通过。
- 补齐现有 `startServer` 的准确类型声明，使完整宿主测试接受严格 TypeScript 检查，没有添加隐式 any 或跳过类型检查。

## 配套数据库命令验证

在专用合成 PostgreSQL 上实际启动 `ops/designer-workspace/schema-operation.mjs` 子进程：错误库名、错误 schema checksum、缺少 `--apply` 的安装均拒绝。默认 check 返回尚未安装且数据库没有新增 schema；准确目标的显式安装成功，后续只读检查通过，重复安装保留历史迁移账本。

这是本地真实数据库命令验证，**不是线上安装回执**。安装 `designer_workspace` 的新命令与原有 `designer_generation` 运维命令不同，交付时必须保留新入口及其仓库相对路径。

## 最终验证

|范围|结果|
|---|---|
|完整主 API/companion/JWT 与路由边界|2 个文件，43 项通过|
|草稿、积分、模板、分页及真实 schema 命令|1 个文件，7 项通过|
|既有 App、私有运维和下单入口兼容|3 个文件，59 项通过|
|合计|109 个不同用例通过，无最终失败/跳过；不与上一轮 428/946/33 项累加|
|类型与静态|服务端、三份相关测试严格类型通过；修改文件 ESLint 通过；498 模块架构门禁与 Git diff 通过|

中间失败保留：Windows 保留 56441 导致首次测试数据库启动失败；新增唯一固定回环备用 DSN 25437 后才进行复现。此环境失败不计为业务复现。修复前完整入口 401 失败是实际问题；错误管理身份域的测试初稿期望 401，核对原协议后修为准确的 403，没有放松权限。

临时测试库结束剩余 0；精确容器 ID `ada2f2c97b3ddfa0aadbdef559c6f57db3f29f04c683fa1eb063bebd6e16bb6b`、任务标签 `designer-workspace-delivery-20261001` 已核对并停止，tmpfs 数据随专用容器移除。其它容器和原有两处 `__pycache__` 保留。

## 候选现场与阻塞

北京时间 10 月 1 日 00:28 的一次只读核对：

- HTTPS readiness 返回 200，自报 releaseSha 为 `a203f32d46aaf85ff95cb9488507e09f2d0ac470`，schema 0138，compatible=true。这只是服务自报信息，不是实际镜像/文件摘要验真。
- 匿名推荐模板搜索、草稿和余额均返回 401。草稿/余额匿名拒绝是预期行为，不能据此判断路由是否存在；推荐模板当前仍未体现新的匿名读取行为。
- 固定服务器 `47.115.73.81:22` 单次 TCP 检查约 8.03 秒超时，未进入 SSH 认证。本轮没有读取密钥、修改安全组、放宽主机检查或循环重试。
- 沿用用户暂不配合浏览器排障的边界，没有重启 Edge 或重复要求其排查连接。

[现场只读记录](designer-workspace-live-readback.json)。这是人工回执前的历史检查。现已取得上节 API 实际镜像、指定源码及父清单证据；Agent/数据库与切换准备仍待完成，未切换服务或安装线上 schema。

## 已准备的具体材料

从固定提交 `fc06ed76c98b7c72bf79a0f83b9e37302a7f4a10` 提取 API 源码差异、草稿 schema 命令、完整补丁和逐文件摘要。历史参考基线为 `8b4cbee5a2d26c857f93b6a7360f417f3f8f3a0d`，**不是本轮观察到的当前版本**。

本地材料 `.tmp/designer-workspace-api-source-fc06ed76c98b/api-source-review.tar.gz`，共 33 个普通文件、96,136 字节，SHA256 `c5ff9016ff03269013e21bbd7aa4e1a360b1ee9d20afe11d5b36e6ddca92766a`。逐成员名称、类型、字节及摘要均核对，状态 `source-only-not-deployable`。包括历史基线后已完成的 API 创作来源/版本修复、进度/计时和新草稿/模板功能；不含手机端、Python Agent、凭据、环境文件、用户数据、运行镜像或自动切换命令。

[材料范围与摘要](designer-workspace-api-source.json)。它只能用于与实际父运行时核对，不可直接覆盖服务器。原 Python 展示重绘候选继续单独管理，不能把 API 修复当作山形展示 P0 已解决。

还准备了[固定候选 API 的只读取证命令](designer-workspace-readonly-command.txt)：在对应阿里云 Linux 终端整段执行可返回一行 JSON，核对容器身份/镜像、明确源码与清单摘要、启动挂载和宿主 manifest 摘要，并在结束重查容器未变。只打印摘要和存在性，不输出源码、环境变量或凭据，不操作数据库或模型；每条子进程等待上限 20 秒。Python 和 Node 语法已验证；**现已收到用户远端成功截图并完成上节核对**。不应在本机 PowerShell 中运行。

## 接续与回退

1. API 指定源码/父镜像/启动清单已由用户截图核对；接续合并只读命令，补齐 Agent、数据库目标和现有任务状态。
2. 按实际父运行时形成匹配交付，完成数据库备份/恢复准备，再执行新增 schema 和受控 API 切换。当前不能用历史版本、自报 releaseSha 或本地源码补齐这些事实。
3. 服务端就绪后验证新接口及既有创建/保存/展示协议。没有用户新的明确指示前，不启动任何手机安装包构建。
4. 原 C06/C07 的草稿及 X03 恢复验收继续跟进；原山形展示 P0、来源矩阵、真实耗时和图像质量不关闭。

本轮基线 `5537f028d`，检查点 `checkpoint/designer-workspace-delivery-before-20261001-5537f028d`。源码可审阅后 revert `fc06ed76c`，不重写历史；本轮未改变线上数据或运行状态，不存在已执行的远端切换需要回滚。
