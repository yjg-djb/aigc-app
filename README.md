# IDO｜享你所想

Make Ideas Real。IDO 是面向个性化实体产品的 AI 设计与交易平台，覆盖场景内容、AI 创作、数字化展示、商品市场、购物车、订单与个人中心。

## 本地运行

```bash
pnpm install
pnpm run dev:all
```

`pnpm run dev:all` 会一次启动前端、API 和后台 Worker，等待三者健康检查通过后打印访问地址与状态；按一次 `Ctrl+C` 可统一关闭。需要单独调试某个进程时，仍可分别运行 `pnpm run dev`、`pnpm run api` 或 `pnpm run worker`。

- 前端：`http://localhost:5173`
- API：`http://127.0.0.1:8787`
- 后台 Worker：独立运行 `pnpm run worker`；除商品效果、虚拟试穿和三视图任务外，也会分片处理商家批量改价、库存、上下架、商品导入、账号数据导出和到期注销任务。
- 虚拟试穿与三视图使用服务端展示会话，刷新或重新进入展示页后可在 7 天内恢复；浏览器不保存上传照片或任务组数据。
- Worker 每 15 秒写入服务端心跳；`/api/health/worker` 在心跳中断、队列积压或一小时失败数达到阈值时返回 `503`，可直接接入部署平台探针。心跳、待处理任务和超时恢复均按 `AI_WORKER_DEPLOYMENT_SCOPE` 隔离：本地默认 `development`，朋友预览固定为 `preview`，避免不同发布版本交叉认领任务。详细队列与 Worker 信息只允许平台管理员访问 `/api/admin/operations/ai`。
- API 在本地开发默认只监听 `127.0.0.1`；`NODE_ENV=production` 时默认监听 `0.0.0.0`。托管平台可注入标准 `PORT`，也可用 `API_HOST` / `API_PORT` 显式覆盖；`API_PORT` 优先于 `PORT`。
- Supabase Cron 每小时分批清理过期展示会话和 7 天前的 Worker 心跳；生成素材、成本和安全审计数据不由该任务删除。
- 创作页通过服务端版本化价格读取本次预计额度，并在任务入队时原子预占；完成、失败、取消、超时及 Worker 恢复统一幂等结算。模板最近使用按账号隔离，余额、流水和最近历史均不直接开放给浏览器角色。
- 未配置外部服务时，AI 使用演示结果，数据写入 `server/data/local-db.json`，核心交互仍可运行。

## 配置 OpenAI 与 Supabase

1. 复制 `.env.example` 为 `.env.local`，真实密钥不得提交到代码仓库。
2. 填写服务端环境变量：
   - `OPENAI_API_KEY`：OpenAI 项目 API Key。
   - `SUPABASE_URL`：Supabase 项目 URL。
   - `SUPABASE_SECRET_KEY`：仅服务端使用的 Secret/Service Role Key，禁止使用 `VITE_` 前缀。
   - `DEMO_USER_ID`：未接入登录 UI 前，可填写一个真实的 `auth.users` 用户 UUID。
3. 重启 API 服务。

也可以运行 `pnpm run configure:secrets`，在本机交互式生成 `.env.local`。

## 数据库

迁移文件位于 `supabase/migrations`。线上项目已包含商品、店铺、创作、AI 任务、购物车、订单、通知与展示场景等表，并启用 RLS。

数据库类型文件：`src/app/types/database.ts`。

## 日志与请求追踪

- API 与 Worker 只输出单行 JSON 日志；`info` 使用 stdout，`warn/error` 使用 stderr。
- 每个 API 响应都带 `X-Request-Id`。失败响应还会在 JSON 中返回 `requestId`，可用于客服反馈和服务端日志定位。
- HTTP 日志只记录请求方法、无查询参数的路径、状态码和耗时；不会记录 Authorization、Cookie、请求体、提示词、图片或 base64。
- 预期的 4xx 不记录堆栈；生产环境的 5xx 默认也不输出堆栈。只有日志接收端已经限制访问时，才可显式设置 `LOG_INCLUDE_STACK=true`。

## API 来源与限流

- 本地开发默认允许 `http://localhost:5173` 和 `http://127.0.0.1:5173`。生产环境必须显式配置一个或多个逗号分隔的 HTTPS `APP_ORIGIN`；缺失、通配符、HTTP 或包含路径时 API 会拒绝启动。
- 默认每个客户端地址每分钟最多 180 个 API 请求，其中写请求最多 60 个；健康探针和 CORS 预检不计数。429 响应包含剩余额度、窗口重置时间、`Retry-After` 和请求追踪 ID。
- 默认 `TRUST_PROXY_HOPS=0`，不会相信客户端伪造的 `X-Forwarded-For`。只有确认部署平台的反向代理拓扑后才设置实际跳数。
- 当前限流器按单个 API 进程工作并限制最多 10000 个客户端桶；多实例生产部署仍必须在网关、边缘平台或共享存储层配置全局限流。

## API 生命周期

- `/api/health` 是存活探针，只表示 API 进程仍能响应；`/api/health/ready` 是就绪探针，只有进程可以继续接收业务请求时才返回 `200/ready`。Worker 与队列状态继续由 `/api/health/worker` 独立检查。
- API 收到 `SIGTERM` 或 `SIGINT` 后会先把就绪状态切换为 `503/stopping`，再停止接收新连接并等待在途请求完成。等待超过 `API_SHUTDOWN_TIMEOUT_MS`（默认 30 秒）时才强制关闭连接并以非零状态退出。
- 生产部署应把存活探针与就绪探针分别接入平台，并确保平台终止宽限期大于 `API_SHUTDOWN_TIMEOUT_MS`；仓库内逻辑不能替代平台进程托管。

## 真实角色隔离验收

`pnpm run verify:role-isolation` 会在明确指定的 Supabase 项目中临时创建普通用户、候选店主和平台管理员，通过真实 Auth 与 API 验证 A → B → A 用户数据隔离、RLS 越权拒绝、店铺申请/审核、店主商品归属和平台商品审核，最后按精确 ID 反向清理商品、店铺、账号、Profile 与通知。

该命令会短暂写入远端，只应在开发或预发布项目运行，并要求同时确认写入开关和目标项目 Ref：

```powershell
$env:ALLOW_REMOTE_ROLE_TEST="true"
$env:ROLE_TEST_PROJECT_REF="<Supabase project ref>"
pnpm run verify:role-isolation
Remove-Item Env:\ALLOW_REMOTE_ROLE_TEST
Remove-Item Env:\ROLE_TEST_PROJECT_REF
```

脚本不会输出测试密码；删除前会复核本次运行标记、账号所有者和资源归属，任何不匹配都会停止清理。

## Supabase 上线预检

`pnpm run verify:supabase-readiness` 会在本机检查服务端/浏览器密钥边界、现代 Key 格式、环境文件 Git 忽略、构建产物是否误带当前服务端密钥，以及本地迁移文件的命名和版本唯一性。命令不会输出密钥明文，也不会连接或修改远端项目。

泄露密码保护、管理员 MFA、生产 SMTP、远端迁移一致性和备份恢复仍会明确显示为 `MANUAL`；这些项目必须通过 Supabase 控制台或独立预发布项目验收，不能因为本地预检通过而自动关闭。

## 已预留能力

- OpenAI 产品图与场景图生成。
- Supabase 商品目录、店铺、创作项目、收藏、购物车、地址、订单和通知。
- 私人创作可通过服务端发布状态机提交为公开作品；公开内容流只读取独立公开字段，并支持敏感规则、人工复核、版本校验、幂等事件与稳定游标分页。
- 用户可提交开店申请，由平台管理员在独立审核入口中通过或驳回；审核通过后才开放本店商品管理。
- 已开通店铺的商家可管理本店商品：单条上架、批量导入、编辑、上下架、归档，以及颜色/尺寸规格、规格 SKU、价格与库存。
- 市场统一展示为“店铺”和“商品”，商品只区分“支持定制”与“直接购买”。
- 前端登录接入点：通过 `setApiAccessTokenProvider` 向 API 请求注入 Supabase access token。
- 账户中心支持版本化公开资料、2 MB 账号目录头像、跨设备隐私偏好、私有数据导出和 7 天可撤销注销；注销执行采用旧 JWT 状态门禁、Auth 不可逆软删除、个人数据清理与业务凭证去标识化留存。
- AI 创作支持账号级最近模板、版本化额度报价、原子预占、追加式额度流水，以及按供应商是否已开始处理决定失败/取消是否计费。
- 外部服务不可用时的本地演示降级。

## 上线前仍需完成

- 接入 Supabase Auth 登录、注册、登出和会话恢复。
- 配置真实 OpenAI 与 Supabase 服务端密钥。
- 接入支付创建、回调验签、退款和对账。
- 将生产素材迁移到 Supabase Storage/CDN。
- 配置生产域名、HTTPS、集中日志/错误监控、限流、备份和密钥托管。
