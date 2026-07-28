# AI 与数据库接入说明

## 1. 本地开发与显式演示

1. 将 `.env.example` 复制为 `.env.local`。
2. 启动 API：`pnpm run api`。
3. 真实账号联调启动前端：`pnpm run dev:staging`；无远端配置的普通开发使用 `pnpm run dev`。
4. 打开 `http://localhost:5173/`。

`development` 模式未填写 Supabase 密钥时允许使用本地 JSON 适配器，但不会自动注入演示账号资产，也不会把未配置的 AI 请求伪装为成功。

如需完整 UI 演示，前后端必须都显式设置为 `demo`，并通过带 `?demo=1` 的页面进入。`production` 与 `staging` 缺少 Supabase 配置时会拒绝启动或构建。

## 2. OpenAI 接入

服务端变量：

```env
OPENAI_API_KEY=
OPENAI_IMAGE_MODEL=gpt-image-2
OPENAI_IMAGE_QUALITY=low
```

真实 Key 只能保存在服务端 `.env.local` 或部署平台的密钥管理中，不能写入前端代码，也不能使用 `VITE_` 前缀。

接口：

- `POST /api/ai/generations`：生成产品初版，并写入 `generation_jobs`。
- `POST /api/ai/scenes`：生成数字化展示场景，并写入 `display_scenes`。

两类记录都会绑定当前用户；请求带 `projectId` 时，服务端会验证项目归属。

## 3. Supabase 接入

服务端变量：

```env
SUPABASE_URL=
SUPABASE_SECRET_KEY=
VITE_SUPABASE_URL=
VITE_SUPABASE_PUBLISHABLE_KEY=
DEMO_USER_ID=
AI_ASSET_BUCKET=ai-assets
```

- `SUPABASE_SECRET_KEY` 仅供后端使用。
- `VITE_SUPABASE_URL` 与 `VITE_SUPABASE_PUBLISHABLE_KEY` 供浏览器执行 Supabase Auth；Publishable Key 不能替代服务端 Secret Key。
- 正式账号请求通过当前 Supabase session 的 access token 鉴权，服务端再校验用户并按 `user_id` 读写。
- `DEMO_USER_ID` 仅允许显式 `demo` 模式连接 Supabase 时使用，不能进入 production/staging 配置。

前端未来只允许使用浏览器安全的项目 URL 与 Publishable/Anon Key；这些值不能替代服务端 Secret Key。

## 4. 数据库结构

迁移文件位于 `supabase/migrations`，包括：

- 用户资料与店铺。
- 商品、规格与商品元数据。
- 创作项目、AI 生成任务和展示场景。
- 收藏、购物车、地址、订单、订单明细、支付记录与通知。
- RLS、安全授权和外键索引加固。

生成的 TypeScript 数据库类型位于 `src/app/types/database.ts`。

## 5. 核心 API

- `GET /api/health`：检查 OpenAI 与 Supabase 配置状态。
- `GET/POST /api/creations`：读取或保存当前用户的创作项目。
- `GET /api/products`：读取已上架商品。
- `GET /api/store-application`：读取当前用户的开店申请及审核状态。
- `POST /api/store-application`：提交或重新提交开店申请。
- `GET /api/admin/store-applications`：平台管理员读取店铺审核队列。
- `PATCH /api/admin/store-applications/:id`：平台管理员通过或驳回待审核申请。
- `GET /api/merchant/store`：检查当前账号是否拥有已审核通过的店铺。
- `GET /api/merchant/products`：读取当前店铺全部商品（包括草稿和归档）。
- `PATCH /api/merchant/products/:id`：编辑、上下架或归档当前店铺商品。
- `GET/POST /api/merchant/products/:id/variants`：读取或新增当前店铺商品的规格、SKU、价格与库存。
- `PATCH/DELETE /api/merchant/products/:id/variants/:variantId`：更新或删除当前店铺商品规格。
- `POST /api/products`：已开店商家上架商品，服务端强制绑定当前店铺。
- `POST /api/products/assets`：已开店商家上传商品主图到本店 Storage 目录。
- `POST /api/products/import`：批量导入当前店铺商品。
- `GET/POST/DELETE /api/favorites`：收藏管理。
- `GET/POST/PATCH/DELETE /api/cart`：购物车管理。
- `GET/POST /api/orders`：当前用户订单管理；创建订单必须携带 `Idempotency-Key`，同一请求重试返回原订单。

## 6. 安全原则

- 私有数据表全部启用 RLS。
- 匿名用户只能读取公开商品和店铺，不可读取购物车、订单或个人创作。
- 开店申请中的主体、联系人和电话等资料不授予浏览器公开读取权限，只能通过已鉴权的服务端接口访问。
- 平台审核权限使用服务端验证过的 `app_metadata.role=admin`，与店铺经营者权限相互独立。
- 后端即使使用 Secret Key 绕过 RLS，也必须显式写入和过滤 `user_id`。
- Storage 不允许匿名枚举对象；公开展示只能通过已知资源 URL 访问。
- 商品管理以 `stores.owner_id` 和店铺 `active` 状态为准；普通用户、待审核店铺和已停用店铺都无权进入。
- 商品写入、编辑和图片目录均由服务端绑定当前店铺，不接受客户端伪造 `store_id`，也不能跨店铺修改。
- 规格接口会同时校验商品与店铺归属；数据库约束禁止负数价格、负库存、空规格名称和非对象属性数据。
- 数据库下单函数只授予服务端角色执行，浏览器用户不能绕过 API 伪造订单归属。
- Supabase Secret Key 只保存在 API 服务端，商品图片写入也只经过已鉴权的服务端接口。

## 7. 下一步

1. 配置真实 OpenAI、Supabase 服务端密钥及浏览器 Publishable Key。
2. 先对齐本地与远端迁移历史，再在预发布环境验证迁移；不要直接覆盖远端已有的订单幂等 RPC。
3. 接入支付服务、验签回调、退款和对账；当前“微信/支付宝”仍只是支付偏好。
4. 完成生产部署、监控、备份与安全审计。
