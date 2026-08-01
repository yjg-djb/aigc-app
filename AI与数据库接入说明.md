# AI 与数据库接入说明

## 1. 本地演示

1. 将 `.env.example` 复制为 `.env.local`。
2. 启动 API：`pnpm run api`。
3. 启动前端：`pnpm run dev`。
4. 打开 `http://localhost:5173/`。

未填写 OpenAI 或 Supabase 密钥时，系统自动使用演示图片和本地 JSON 数据，不影响 UI 流程演示。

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
DEMO_USER_ID=
AI_ASSET_BUCKET=ai-assets
```

- `SUPABASE_SECRET_KEY` 仅供后端使用。
- `DEMO_USER_ID` 必须是 `auth.users` 中真实存在的 UUID，仅用于登录 UI 接入前的演示数据归属。
- 正式上线后应删除对 `DEMO_USER_ID` 的依赖，所有用户请求都携带 Supabase access token。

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
- `PATCH /api/merchant/products/:id`：编辑、上下架或归档当前店铺商品；请求必须携带稳定 UUIDv4 `idempotency_key` 和列表返回的 `expected_updated_at`，响应丢失后保持原内容重试会回放原结果，版本变化则返回冲突。
- `GET/POST /api/merchant/products/:id/variants`：读取或新增当前店铺商品的规格、SKU、价格与库存。
- `PATCH/DELETE /api/merchant/products/:id/variants/:variantId`：更新或删除当前店铺商品规格。
- `POST /api/products`：已开店商家创建或提审商品，服务端强制绑定当前店铺；请求必须携带稳定 UUIDv4 `idempotency_key`，同一账号/店铺/请求指纹只创建一次。
- `POST /api/products/assets`：已开店商家上传商品主图到本店 Storage 目录。
- `POST /api/products/import`：批量导入当前店铺商品。
- `GET/POST/DELETE /api/favorites`：收藏管理。
- `GET/POST/PATCH/DELETE /api/cart`：购物车管理。
- `GET/POST /api/orders`：订单管理。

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

1. 配置真实 OpenAI 与 Supabase 密钥。
2. 接入 Supabase Auth，并向 `setApiAccessTokenProvider` 提供 session access token。
3. 将市场页、创作页和展示页逐步切换到真实 API 数据。
4. 接入支付服务和订单状态回调。
5. 完成生产部署、监控、备份与安全审计。
