# 首页播放与基础推荐 v1

日期：2026-10-08。范围：用户确认的首页视频播放反馈、审核后公开内容推荐、有效观看与“不感兴趣”。

- 基线：`770796c371b1991b23e2e9ef5cb8bb4c039459c1`。
- 基线分支：`codex/checkpoint-feed-recommendations-20261008`。
- 实现提交：`93d1177402dfb98ed30a0793001a97b095d7cb92`。
- 状态：源码和本地验证完成；2026-10-09 服务端部署成功，三张推荐表和每日清理已安装，公网 rules-v1 与结算健康复核通过。上线证据见 [observed-service-live.json](../../../../ops/feed-recommendations/observed-service-live.json)。本次未构建 EAS/IPA/APK，已登录个性化和真机播放验收尚待完成。

## 播放体验

点击视频暂停，画面中央显示半透明白色播放三角；再次点击继续播放。保留同一轮首页中的手动暂停和播放位置，覆盖弹层开关、页面返回、播放器因窗口回收而重新挂载的情况。后台或离开当前页面停止播放；最多保留三个原生播放器，仅当前可见且未遮挡的一条播放。

暂停图标使用现有图标和设计令牌，尊重减少动态效果设置。播放位置内存按账号、推荐/关注分页隔离，最多 100 条，不保证杀进程后的恢复。原生位置恢复失败会进入可重试错误态，不把从零重播当作恢复成功。

## 发布与推荐规则

左上角加号仍为发布入口。作品经现有审核流程成为 `published + moderation active + public` 后，才具有进入首页公开内容池的资格；审核规则、发布权限和私有作品保存流程未改。进入内容池不代表立即向每个人展示。

“关注”保持按发布时间读取关注作者。新的“推荐”由服务端 `CONTENT_RECOMMENDATIONS_ENABLED=true` 显式启用，版本为 `rules-v1`，不是随机洗牌，也不是已训练的机器学习模型。

候选集最多为最近 300 条、互动较多的 100 条、已关注作者最近 100 条的并集。每轮最多排出 100 条：

- 新鲜度：`3 / (1 + 发布时间距今小时数 / 72)`。
- 质量：有效参与、点赞、收藏、分享按独立账号统计，以观看数平滑归一化；收藏权重 2，其余权重 1。每项计数不超过有效观看人数，分母额外加 20，避免一次互动形成异常高分。
- 兴趣：关联商品类别来自点赞、收藏作品、收藏商品、用户已有创作，以及授权下的有效观看/打开关联商品。类别加分合计封顶 4，关注作者加 1。
- 已有效看过的作品在个性化模式减 6 分。
- 有可选内容时避免连续同一作者或同一关联商品；每五个位置优先给一条低曝光且未看过的作品。

新用户和关闭个性化的用户使用新鲜度、质量和多样性。关闭个性化后不使用其兴趣或观看历史，主动选择的“不感兴趣”仍有效。游客共用最多五分钟的推荐快照；全部缓存作品已不可展示时重新取候选，避免空缓存遮住新作品。

这些权重是可审查的初始规则，尚无线上效果实验，不能承诺转化率或推荐准确率。当前没有计算完播率；10 秒有效观看是长停留信号，不等同于完播。

## 有效观看与接口

- `GET /api/content/feed?feed=recommend` 返回作品以及可选的 `recommendation.session_id/tracking`，兼容未启用功能的旧服务。
- `PUT /api/content/recommendations/events`：必须登录，累计提交 `watch_ms` 和 `product_opened`。
- `PUT /api/content/recommendations/:id/dismissal`：必须登录，幂等保存“不感兴趣”。客户端只有收到匹配回执才移除作品，失败保留作品并允许手动重试。入口为长按推荐内容；无障碍提供同名操作。

视频只统计播放器真实前进且前台可见的时间；暂停、缓冲、遮挡、后台、跳播和循环回绕不补算。图片独立统计可见停留。客户端通常累计 5 秒发送一次，暂停或离开时补交至少 2 秒的累计记录，单项上限 120 秒。服务端再按首次实际返回时间限制累计值，用最大值合并重复请求。跨账号、未返回、版本改变、过期内容反馈被拒绝。

只在登录、个性化和统计授权均开启且服务端允许时上报。关闭开关会停止发送，服务端重新检查偏好版本。请求绑定原登录会话，不离线排队、不自动重放；单条最多三次失败，重试至少间隔 15 秒且由后续实际事件触发，不运行循环重连计时器。

分页快照有效期 30 分钟，游标绑定账号、偏好版本和固定位置。后续页仍检查内容当前可见性；排序变化不会造成同一轮重复。偏好变化在客户端取消旧分页；过期时刷新操作新开一轮。登录账号每小时最多创建 120 轮快照，接口同时受已有网关限流约束。

## 上线准备与回退

新增三张独立表：`content_recommendation_sessions/items/dismissals`。启用行级安全、撤销 public 权限，由服务端数据库身份访问；应用启动只验证，不隐式迁移。源代码默认关闭推荐开关；2026-10-09 已通过审查后的部署控制器在当前服务器显式启用。

运维脚本为 `scripts/content-recommendation-schema.mjs`，使用既有可信运行环境注入的 `DATABASE_URL`，不自行读取 .env 或输出连接凭据。必须传入真实数据库名，名称不匹配即拒绝操作：

```text
node scripts/content-recommendation-schema.mjs install --database EXACT_DATABASE_NAME
node scripts/content-recommendation-schema.mjs verify --database EXACT_DATABASE_NAME
node scripts/content-recommendation-schema.mjs prune --database EXACT_DATABASE_NAME
```

以上是操作格式，不能把占位名直接当实际部署参数。当前部署已通过专用控制器完成加密备份、隔离恢复及升级演练、安装验证表结构和开关切换，并通过游客接口验收。不要重复运行 install；已登录行为与对应客户端的播放验收单独记录。

### 2026-12-06 限权账号的本地升级与复验

用建表和维护函数的账号，在本地测试库对照实际名称执行下列安装命令。业务账号须事先存在，使用普通非表主账号。安装在同一事务创建或更新函数，保留已有会话、反馈和“不感兴趣”记录，并向指定角色授予八个固定入口的执行权。

```text
node scripts/content-recommendation-schema.mjs install --database LOCAL_TEST_DB --grant-role APP_ROLE
```

接着把 `DATABASE_URL` 切换到同一库的业务账号，运行 `node scripts/content-recommendation-schema.mjs verify --database LOCAL_TEST_DB`。验证会检查三张表的行级安全、函数的固定搜索路径、权限和内部排除列表的隔离。统计清理仍由维护账号执行。

登录身份由应用验证后，在每次数据库事务内写入 `app.account_id`；游客请求显式清空这个值。该角色由可信服务持有，数据库不独立验证用户令牌，也不应把这个角色交给移动端或任意 SQL 客户端。函数核对会话归属、有效期、当前同意版本、作品公开状态及屏蔽设置。推荐读写无需 AI 积分权限，创建额度仍由额度相关业务流程办理。

观看/分页数据按 30 天使用窗口查询；`prune` 删除超过 30 天的会话及其明细。当前部署已完成初始清理并启用每日北京时间 04:20（最多延后 10 分钟）的维护任务；后续日程触发尚未独立观察。“不感兴趣”是持久用户偏好，随对应用户或作品物理删除级联清理。没有将私人创作内容公开，类别匹配只在服务端完成。

回退时关闭推荐开关，服务端恢复原时间排序。仍持有新游标的客户端需刷新；新客户端能读取旧返回格式。数据库为增量表，回退代码不删除表或用户反馈。源码采用审查后的 revert，基线见上；Git 不替代数据库恢复，也不能回退已安装的手机包。

## 本地验证

累计 72 项相关测试通过，覆盖：

- 推荐规则、有效观看计时、授权门控、并发累计提交、失败限流、绑定原登录、API 路由认证与回执。
- 独立 Docker PostgreSQL 16：完整既有迁移加新表；冻结分页、下架过滤、跨账号拒绝、幂等累计、兴趣类别、偏好切换、游客空缓存、过期与级联清理。
- React Native 受控原生边界：30 条切换、最多三个播放器、单条播放、背景/弹层暂停、手动暂停恢复、原生位置恢复失败、偏好改变取消旧请求和首页返回。
- 视频候选源审计规则测试。仅更新已审查适配器文件的摘要，未变更 SDK 版本、候选例外期限或发布许可。

检查：服务端与移动端 TypeScript、移动端架构门禁、离线 staging 构建绑定、服务端依赖架构、diff 空白检查均通过。定向 ESLint 无错误，保留 `PublicDiscoverScreen` 原有 effect 内 setState 警告。表操作脚本在隔离测试库的 install/verify/prune 均成功，错误数据库绑定按预期拒绝。

原有门禁仍提示 expo-video 等原生能力仅是内测候选；真实 iOS/Android 播放解码、弱网、音频焦点、帧率与安装包验收尚未完成。上述组件测试不能替代真机证据。大规模数据下的延迟、索引与清理耗时需在分批启用前观察。

参考测试命令（TEST_DATABASE_URL 仅指向隔离测试库）：

```text
node node_modules/vitest/vitest.mjs run tests/unit/content-recommendation.test.ts tests/unit/content-recommendation-routes.test.ts tests/integration/content-recommendation-postgres.test.ts tests/unit/content-community.test.ts tests/unit/content-community-routes.test.ts tests/unit/mobile-video-candidate-admission.test.ts
node node_modules/vitest/vitest.mjs run --config apps/mobile/tests/navigation-lifecycle.config.ts apps/mobile/tests/main-video-player.test.tsx apps/mobile/tests/content-feed-lifecycle.test.tsx apps/mobile/tests/home-feed-return.test.tsx
node node_modules/typescript/bin/tsc -p tsconfig.server.json --noEmit
node apps/mobile/node_modules/typescript/bin/tsc -p apps/mobile/tsconfig.json --noEmit
node scripts/check-mobile-guardrails.mjs
node scripts/check-mobile-staging-build-binding.mjs
node scripts/check-architecture.mjs
```
