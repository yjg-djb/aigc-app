# AI 个性化定制平台

移动端演示应用，覆盖场景内容、AI 创作、数字化展示、商品市场、购物车、订单与个人中心。

## 本地运行

```bash
pnpm install
pnpm run api
pnpm run dev
# 已配置真实 Supabase、需要账号与订单联调时改用：
pnpm run dev:staging
```

- 前端：`http://localhost:5173`
- API：`http://127.0.0.1:8787`
- 默认运行模式为 `development`。未配置 AI 时会返回明确错误，不会伪造已完成结果；本地数据适配器只允许 `development` 或 `demo`。

## 运行模式

- `production`：必须配置 Supabase；禁止 Demo 请求和本地 JSON 降级。
- `staging`：与生产一样要求 Supabase，用于真实账号和订单联调。
- `development`：允许本地 API 适配器，但不会自动注入演示账号资产或 AI 成功结果。
- `demo`：前后端都必须显式配置为 `demo`，且前端 URL 必须包含 `?demo=1` 才启用演示数据和请求头。

默认 `vite build` 只允许 `production` 运行模式；错误配置会在生成产物前失败。

## 配置 OpenAI 与 Supabase

1. 复制 `.env.example` 为 `.env.local`，真实密钥不得提交到代码仓库。
2. 填写服务端环境变量：
   - `APP_RUNTIME_MODE`：服务端运行模式。
   - `VITE_APP_RUNTIME_MODE`：可选的前端运行模式覆盖；本地真实联调优先使用 `pnpm dev:staging`，避免影响 production build。
   - `OPENAI_API_KEY`：OpenAI 项目 API Key。
   - `SUPABASE_URL`：Supabase 项目 URL。
   - `SUPABASE_SECRET_KEY`：仅服务端使用的 Secret/Service Role Key，禁止使用 `VITE_` 前缀。
   - `DEMO_USER_ID`：仅在 `demo` 模式连接 Supabase 时使用的演示用户 UUID。
3. 重启 API 服务。

也可以运行 `pnpm run configure:secrets`，在本机交互式生成 `.env.local`。

## 数据库

迁移文件位于 `supabase/migrations`。线上项目已包含商品、店铺、创作、AI 任务、购物车、订单、通知与展示场景等表，并启用 RLS。

数据库类型文件：`src/app/types/database.ts`。

## 已预留能力

- OpenAI 产品图与场景图生成。
- Supabase 商品目录、店铺、创作项目、收藏、购物车、地址、订单和通知。
- 用户可提交开店申请，由平台管理员在独立审核入口中通过或驳回；审核通过后才开放本店商品管理。
- 已开通店铺的商家可管理本店商品：单条上架、批量导入、编辑、上下架、归档，以及颜色/尺寸规格、规格 SKU、价格与库存。
- 市场统一展示为“店铺”和“商品”，商品只区分“支持定制”与“直接购买”。
- Supabase Auth 登录、注册、登出和会话恢复；access token 通过 `setApiAccessTokenProvider` 注入 API 请求。
- 仅在显式演示会话中启用的本地演示适配器。

## 上线前仍需完成

- 配置真实 OpenAI 与 Supabase 服务端密钥。
- 接入支付创建、回调验签、退款和对账。
- 将生产素材迁移到 Supabase Storage/CDN。
- 配置生产域名、HTTPS、日志监控、限流、备份和密钥托管。
