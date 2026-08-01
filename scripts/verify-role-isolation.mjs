import crypto from "node:crypto";
import { spawn } from "node:child_process";
import http from "node:http";
import net from "node:net";
import {
  createClient,
} from "@supabase/supabase-js";

import {
  rootDir,
  SUPABASE_SECRET_KEY,
  SUPABASE_URL,
} from "../server/config.mjs";

const remoteTestAllowed = process.env.ALLOW_REMOTE_ROLE_TEST === "true";
const expectedProjectRef = String(
  process.env.ROLE_TEST_PROJECT_REF || "",
).trim();
const publishableKey = String(
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY || "",
).trim();

if (!remoteTestAllowed) {
  throw new Error(
    "远端角色验收会临时写入并清理测试数据；请显式设置 ALLOW_REMOTE_ROLE_TEST=true",
  );
}
if (!SUPABASE_URL || !SUPABASE_SECRET_KEY || !publishableKey) {
  throw new Error("缺少 Supabase URL、Secret Key 或 Publishable Key");
}
const actualProjectRef = new URL(SUPABASE_URL).hostname.split(".")[0];
if (!expectedProjectRef || expectedProjectRef !== actualProjectRef) {
  throw new Error(
    "ROLE_TEST_PROJECT_REF 必须与当前 Supabase 项目 Ref 完全一致",
  );
}

const runId = crypto.randomBytes(6).toString("hex");
const marker = `zdy-role-audit-${runId}`;
const serviceClient = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, {
  auth: {
    autoRefreshToken: false,
    detectSessionInUrl: false,
    persistSession: false,
  },
});
const createdUsers = [];
const createdOrderIds = [];
const createdProductIds = [];
const createdStoreIds = [];
const checks = [];
let apiProcess = null;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function record(name) {
  checks.push(name);
}

function decodeBase32(value) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const character of value.toUpperCase().replace(/=+$/u, "")) {
    const index = alphabet.indexOf(character);
    if (index < 0) throw new Error("TOTP 密钥包含无效的 Base32 字符");
    bits += index.toString(2).padStart(5, "0");
  }
  const bytes = [];
  for (let offset = 0; offset + 8 <= bits.length; offset += 8) {
    bytes.push(Number.parseInt(bits.slice(offset, offset + 8), 2));
  }
  return Buffer.from(bytes);
}

function currentTotp(secret, now = Date.now()) {
  const counter = Math.floor(now / 30000);
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(counter));
  const digest = crypto
    .createHmac("sha1", decodeBase32(secret))
    .update(counterBuffer)
    .digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const value = (
    ((digest[offset] & 0x7f) << 24)
    | (digest[offset + 1] << 16)
    | (digest[offset + 2] << 8)
    | digest[offset + 3]
  ) % 1_000_000;
  return String(value).padStart(6, "0");
}

async function reserveAvailablePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function waitUntil(predicate, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error("等待隔离 API 启动超时");
}

async function startApi() {
  const port = await reserveAvailablePort();
  const records = [];
  const unstructuredLines = [];
  const buffers = { stdout: "", stderr: "" };
  apiProcess = spawn(process.execPath, ["server/index.mjs"], {
    cwd: rootDir,
    env: {
      ...process.env,
      API_PORT: String(port),
      APP_ORIGIN: "http://localhost:5173",
      DEMO_USER_ID: "",
      ENABLE_PRESENTATION_DEMO: "false",
      NODE_ENV: "test",
      SKIP_LOCAL_ENV_FILE: "true",
      SUPABASE_SECRET_KEY,
      SUPABASE_URL,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const collect = (stream, chunk) => {
    buffers[stream] += chunk;
    const lines = buffers[stream].split(/\r?\n/);
    buffers[stream] = lines.pop() || "";
    for (const line of lines.filter(Boolean)) {
      try {
        records.push(JSON.parse(line));
      } catch {
        unstructuredLines.push(line);
      }
    }
  };
  apiProcess.stdout.setEncoding("utf8");
  apiProcess.stderr.setEncoding("utf8");
  apiProcess.stdout.on("data", chunk => collect("stdout", chunk));
  apiProcess.stderr.on("data", chunk => collect("stderr", chunk));
  await waitUntil(
    () => records.some(item => item.event === "server_started")
      || apiProcess.exitCode !== null,
  );
  assert(apiProcess.exitCode === null, "隔离 API 在启动前退出");
  assert(unstructuredLines.length === 0, "隔离 API 输出了非结构化日志");
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    records,
    unstructuredLines,
  };
}

async function stopApi() {
  if (!apiProcess || apiProcess.exitCode !== null) return;
  apiProcess.kill();
  await Promise.race([
    new Promise(resolve => apiProcess.once("exit", resolve)),
    new Promise(resolve => setTimeout(resolve, 3000)),
  ]);
  if (apiProcess.exitCode === null) apiProcess.kill("SIGKILL");
}

function createBrowserClient() {
  return createClient(SUPABASE_URL, publishableKey, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
  });
}

async function createActor(kind, appMetadata = {}) {
  const email = `${marker}-${kind}@example.com`;
  const password = `Zdy!${crypto.randomBytes(18).toString("base64url")}9aA`;
  const { data, error } = await serviceClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: appMetadata,
    user_metadata: {
      display_name: `角色隔离测试-${kind}`,
      zdy_test_run: runId,
    },
  });
  if (error || !data.user) {
    throw new Error(`创建 ${kind} 测试账号失败：${error?.message || "未知错误"}`);
  }
  createdUsers.push({ id: data.user.id, kind });
  const client = createBrowserClient();
  const signIn = await client.auth.signInWithPassword({ email, password });
  if (signIn.error || !signIn.data.session?.access_token) {
    throw new Error(`登录 ${kind} 测试账号失败：${signIn.error?.message || "无会话"}`);
  }
  return {
    id: data.user.id,
    kind,
    client,
    token: signIn.data.session.access_token,
  };
}

async function elevateActorWithTotp(actor) {
  const enrollment = await actor.client.auth.mfa.enroll({
    factorType: "totp",
    friendlyName: `${marker}-${actor.kind}`,
  });
  if (enrollment.error || !enrollment.data?.totp?.secret) {
    throw new Error(`绑定 ${actor.kind} 测试 TOTP 失败：${enrollment.error?.message || "无密钥"}`);
  }
  const verified = await actor.client.auth.mfa.challengeAndVerify({
    factorId: enrollment.data.id,
    code: currentTotp(enrollment.data.totp.secret),
  });
  if (verified.error || !verified.data?.access_token) {
    throw new Error(`验证 ${actor.kind} 测试 TOTP 失败：${verified.error?.message || "无 AAL2 会话"}`);
  }
  actor.token = verified.data.access_token;
}

async function apiRequest(baseUrl, actor, path, init = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      "X-Request-Id": `${marker}-${crypto.randomBytes(4).toString("hex")}`,
      ...(actor?.token ? { Authorization: `Bearer ${actor.token}` } : {}),
      ...(init.headers || {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await response.text();
  let payload = null;
  if (text.trim()) {
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error(`${init.method || "GET"} ${path} 返回了非 JSON 响应`);
    }
  }
  return { status: response.status, payload };
}

async function discardJsonResponse(baseUrl, actor, path, body, expectedStatus = 200) {
  const payload = JSON.stringify(body);
  await new Promise((resolve, reject) => {
    let settled = false;
    const request = http.request(new URL(path, baseUrl), {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${actor.token}`,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(payload),
        "X-Request-Id": `${marker}-discarded-action-response`,
      },
    }, response => {
      const status = response.statusCode || 0;
      response.on("error", () => {});
      response.destroy();
      settled = true;
      if (status !== expectedStatus) {
        reject(new Error(`丢弃响应的订单操作期望 ${expectedStatus}，实际 ${status}`));
        return;
      }
      resolve();
    });
    request.once("error", error => {
      if (!settled) reject(error);
    });
    request.end(payload);
  });
}

function expectStatus(result, status, label) {
  assert(
    result.status === status,
    `${label}：期望 ${status}，实际 ${result.status}（${result.payload?.code || result.payload?.message || "无错误码"}）`,
  );
  return result.payload;
}

async function cleanupRemoteData() {
  const createdUserIds = new Set(createdUsers.map(item => item.id));
  const discoveredStores = await serviceClient
    .from("stores")
    .select("id,owner_id,name")
    .like("name", `${marker}%`);
  if (discoveredStores.error) throw discoveredStores.error;
  assert(
    (discoveredStores.data || []).every(item => (
      createdUserIds.has(item.owner_id)
      && String(item.name || "").startsWith(marker)
    )),
    "按运行标记发现了所有者不匹配的店铺，已停止清理",
  );
  for (const store of discoveredStores.data || []) {
    if (!createdStoreIds.includes(store.id)) createdStoreIds.push(store.id);
  }
  const safeStoreIds = new Set(createdStoreIds);
  const discoveredProducts = await serviceClient
    .from("products")
    .select("id,store_id,name")
    .like("name", `${marker}%`);
  if (discoveredProducts.error) throw discoveredProducts.error;
  assert(
    (discoveredProducts.data || []).every(item => (
      safeStoreIds.has(item.store_id)
      && String(item.name || "").startsWith(marker)
    )),
    "按运行标记发现了店铺归属不匹配的商品，已停止清理",
  );
  for (const product of discoveredProducts.data || []) {
    if (!createdProductIds.includes(product.id)) {
      createdProductIds.push(product.id);
    }
  }

  const discoveredOrders = await serviceClient
    .from("orders")
    .select("id,user_id,note")
    .like("note", `${marker}%`);
  if (discoveredOrders.error) throw discoveredOrders.error;
  assert(
    (discoveredOrders.data || []).every(item => (
      createdUserIds.has(item.user_id)
      && String(item.note || "").startsWith(marker)
    )),
    "按运行标记发现了买家归属不匹配的订单，已停止清理",
  );
  for (const order of discoveredOrders.data || []) {
    if (!createdOrderIds.includes(order.id)) createdOrderIds.push(order.id);
  }

  if (createdOrderIds.length) {
    const orders = await serviceClient
      .from("orders")
      .select("id,user_id,note")
      .in("id", createdOrderIds);
    if (orders.error) throw orders.error;
    assert(
      (orders.data || []).every(item => (
        createdUserIds.has(item.user_id)
        && String(item.note || "").startsWith(marker)
      )),
      "测试订单标记或买家归属与本次运行不匹配，已停止清理",
    );
    const removed = await serviceClient
      .from("orders")
      .delete()
      .in("id", createdOrderIds);
    if (removed.error) throw removed.error;
    const remaining = await serviceClient
      .from("orders")
      .select("id")
      .in("id", createdOrderIds);
    if (remaining.error) throw remaining.error;
    assert((remaining.data || []).length === 0, "测试订单未完全清理");
  }

  if (createdProductIds.length) {
    const products = await serviceClient
      .from("products")
      .select("id,store_id")
      .in("id", createdProductIds);
    if (products.error) throw products.error;
    assert(
      (products.data || []).every(item => safeStoreIds.has(item.store_id)),
      "测试商品的店铺归属与本次运行不匹配，已停止清理",
    );
    const removed = await serviceClient
      .from("products")
      .delete()
      .in("id", createdProductIds);
    if (removed.error) throw removed.error;
    const remaining = await serviceClient
      .from("products")
      .select("id")
      .in("id", createdProductIds);
    if (remaining.error) throw remaining.error;
    assert((remaining.data || []).length === 0, "测试商品未完全清理");
  }

  if (createdStoreIds.length) {
    const stores = await serviceClient
      .from("stores")
      .select("id,owner_id,name")
      .in("id", createdStoreIds);
    if (stores.error) throw stores.error;
    assert(
      (stores.data || []).every(item => (
        createdUserIds.has(item.owner_id)
        && String(item.name || "").startsWith(marker)
      )),
      "测试店铺标记或所有者与本次运行不匹配，已停止清理",
    );
    const removed = await serviceClient
      .from("stores")
      .delete()
      .in("id", createdStoreIds);
    if (removed.error) throw removed.error;
    const remaining = await serviceClient
      .from("stores")
      .select("id")
      .in("id", createdStoreIds);
    if (remaining.error) throw remaining.error;
    assert((remaining.data || []).length === 0, "测试店铺未完全清理");
  }

  for (const user of [...createdUsers].reverse()) {
    const current = await serviceClient.auth.admin.getUserById(user.id);
    if (current.error) continue;
    assert(
      current.data.user?.user_metadata?.zdy_test_run === runId,
      `测试账号 ${user.kind} 标记与本次运行不匹配，已停止删除`,
    );
    const removed = await serviceClient.auth.admin.deleteUser(user.id);
    if (removed.error) throw removed.error;
    const remaining = await serviceClient.auth.admin.getUserById(user.id);
    assert(remaining.error || !remaining.data.user, `测试账号 ${user.kind} 未完全清理`);
  }
  if (createdUsers.length) {
    const userIds = createdUsers.map(item => item.id);
    const remainingProfiles = await serviceClient
      .from("profiles")
      .select("id")
      .in("id", userIds);
    if (remainingProfiles.error) throw remainingProfiles.error;
    assert(
      (remainingProfiles.data || []).length === 0,
      "测试账号对应的 profile 未完全清理",
    );
    const remainingNotifications = await serviceClient
      .from("notifications")
      .select("id")
      .in("user_id", userIds);
    if (remainingNotifications.error) throw remainingNotifications.error;
    assert(
      (remainingNotifications.data || []).length === 0,
      "测试账号对应的通知未完全清理",
    );
  }
}

let result = null;
let primaryError = null;

try {
  const activeProducts = await serviceClient
    .from("products")
    .select("id")
    .eq("status", "active")
    .limit(2);
  if (activeProducts.error) throw activeProducts.error;
  assert((activeProducts.data || []).length >= 2, "至少需要两个已上架商品完成隔离验收");
  const [favoriteProduct, attackProduct] = activeProducts.data;

  let api = await startApi();
  const normal = await createActor("normal");
  const merchant = await createActor("merchant");
  const secondaryMerchant = await createActor("merchant-secondary");
  const admin = await createActor("admin", { role: "admin" });
  expectStatus(
    await apiRequest(api.baseUrl, admin, "/api/admin/store-applications"),
    403,
    "AAL1 管理员访问平台接口",
  );
  record("admin_aal2_required");
  await elevateActorWithTotp(admin);
  record("four_real_auth_sessions");

  expectStatus(
    await apiRequest(api.baseUrl, null, "/api/favorites"),
    401,
    "未登录访问用户数据",
  );
  record("anonymous_user_data_denied");

  expectStatus(
    await apiRequest(api.baseUrl, normal, "/api/favorites", {
      method: "POST",
      body: { productId: favoriteProduct.id },
    }),
    201,
    "普通用户创建收藏",
  );
  const normalFavorites = expectStatus(
    await apiRequest(api.baseUrl, normal, "/api/favorites"),
    200,
    "普通用户读取收藏",
  );
  assert(
    normalFavorites.items.some(item => item.product_id === favoriteProduct.id),
    "普通用户无法读回自己的收藏",
  );
  const merchantFavorites = expectStatus(
    await apiRequest(api.baseUrl, merchant, "/api/favorites"),
    200,
    "候选店主读取收藏",
  );
  const adminFavorites = expectStatus(
    await apiRequest(api.baseUrl, admin, "/api/favorites"),
    200,
    "管理员读取个人收藏",
  );
  assert(merchantFavorites.items.length === 0, "候选店主读到了普通用户收藏");
  assert(adminFavorites.items.length === 0, "管理员读到了普通用户收藏");

  const merchantDelete = await merchant.client
    .from("favorites")
    .delete()
    .eq("user_id", normal.id)
    .eq("product_id", favoriteProduct.id)
    .select("product_id");
  if (merchantDelete.error) throw merchantDelete.error;
  assert(
    (merchantDelete.data || []).length === 0,
    "候选店主通过 Data API 删除了普通用户收藏",
  );
  const crossInsert = await merchant.client.from("favorites").insert({
    user_id: normal.id,
    product_id: attackProduct.id,
  });
  assert(crossInsert.error, "候选店主通过 Data API 为普通用户写入了收藏");
  const normalFavoritesAgain = expectStatus(
    await apiRequest(api.baseUrl, normal, "/api/favorites"),
    200,
    "普通用户再次读取收藏",
  );
  assert(
    normalFavoritesAgain.items.length === 1
      && normalFavoritesAgain.items[0].product_id === favoriteProduct.id,
    "A → B → A 后普通用户收藏发生串号或丢失",
  );
  record("user_data_a_b_a_isolated");
  record("direct_data_api_rls_denied_cross_user_write");

  expectStatus(
    await apiRequest(api.baseUrl, normal, "/api/merchant/store"),
    403,
    "普通用户访问店主管理",
  );
  expectStatus(
    await apiRequest(api.baseUrl, normal, "/api/admin/store-applications"),
    403,
    "普通用户访问平台审核",
  );
  expectStatus(
    await apiRequest(api.baseUrl, merchant, "/api/merchant/store"),
    403,
    "未审核候选店主访问店主管理",
  );
  expectStatus(
    await apiRequest(api.baseUrl, secondaryMerchant, "/api/merchant/store"),
    403,
    "第二个未审核候选店主访问店主管理",
  );

  const store = expectStatus(
    await apiRequest(api.baseUrl, merchant, "/api/store-application", {
      method: "POST",
      body: {
        name: `${marker}-store`,
        store_type: "merchant",
        entity_type: "individual",
        entity_name: "角色隔离测试经营主体",
        contact_name: "测试联系人",
        contact_phone: "13800000000",
        product_categories: ["服装"],
        description: "仅用于自动化角色隔离验收，执行结束后会立即删除全部测试数据。",
        accept_agreement: true,
      },
    }),
    201,
    "候选店主提交申请",
  );
  createdStoreIds.push(store.id);
  assert(store.owner_id === merchant.id && store.status === "pending", "店铺申请归属错误");

  const pending = expectStatus(
    await apiRequest(
      api.baseUrl,
      admin,
      "/api/admin/store-applications?status=pending",
    ),
    200,
    "管理员读取店铺申请",
  );
  assert(pending.items.some(item => item.id === store.id), "管理员看不到待审核店铺");
  expectStatus(
    await apiRequest(api.baseUrl, merchant, "/api/admin/store-applications"),
    403,
    "候选店主访问管理员审核队列",
  );

  const approvedStore = expectStatus(
    await apiRequest(
      api.baseUrl,
      admin,
      `/api/admin/store-applications/${encodeURIComponent(store.id)}`,
      {
        method: "PATCH",
        body: { decision: "approve" },
      },
    ),
    200,
    "管理员审核店铺",
  );
  assert(approvedStore.status === "active", "店铺审核后未激活");
  const managedStore = expectStatus(
    await apiRequest(api.baseUrl, merchant, "/api/merchant/store"),
    200,
    "已审核店主进入管理",
  );
  assert(managedStore.store.id === store.id, "店主进入了不属于自己的店铺");
  expectStatus(
    await apiRequest(api.baseUrl, admin, "/api/merchant/store"),
    403,
    "无店铺管理员访问店主管理",
  );
  record("consumer_merchant_admin_boundaries");
  record("store_application_review_activation");

  const product = expectStatus(
    await apiRequest(api.baseUrl, merchant, "/api/products", {
      method: "POST",
      body: {
        name: `${marker}-product`,
        category: "服装",
        description: "角色隔离验收临时商品",
        cover_url: "/product-assets/fashion-collection/ski-lava-ridge.webp",
        base_price: 199,
        status: "pending_review",
        idempotency_key:crypto.randomUUID(),
      },
    }),
    201,
    "店主提交商品审核",
  );
  createdProductIds.push(product.id);
  assert(product.store_id === store.id, "测试商品绑定了错误店铺");
  expectStatus(
    await apiRequest(
      api.baseUrl,
      merchant,
      `/api/merchant/products/${encodeURIComponent(favoriteProduct.id)}`,
      {
        method: "PATCH",
        body: {
          description:"越权修改",
          expected_updated_at:favoriteProduct.updated_at || favoriteProduct.created_at,
          idempotency_key:crypto.randomUUID(),
        },
      },
    ),
    404,
    "店主修改其他店铺商品",
  );
  expectStatus(
    await apiRequest(api.baseUrl, normal, "/api/admin/product-reviews"),
    403,
    "普通用户访问商品审核",
  );
  const reviews = expectStatus(
    await apiRequest(api.baseUrl, admin, "/api/admin/product-reviews"),
    200,
    "管理员读取商品审核",
  );
  const productReview = reviews.items.find(item => item.id === product.id);
  assert(productReview, "管理员看不到待审核商品");
  assert(productReview.review_version?.id, "待审核商品缺少固定审核版本");
  const approvedProduct = expectStatus(
    await apiRequest(
      api.baseUrl,
      admin,
      `/api/admin/product-reviews/${encodeURIComponent(product.id)}`,
      {
        method: "PATCH",
        body: {
          review_version_id: productReview.review_version.id,
          decision: "approve",
          reason: "角色隔离验收临时上架",
        },
      },
    ),
    200,
    "管理员审核商品",
  );
  assert(approvedProduct.status === "active", "商品审核通过后没有上架");
  record("merchant_product_ownership_enforced");
  record("platform_product_review_authorized");

  const secondaryStore = expectStatus(
    await apiRequest(api.baseUrl, secondaryMerchant, "/api/store-application", {
      method: "POST",
      body: {
        name: `${marker}-secondary-store`,
        store_type: "merchant",
        entity_type: "individual",
        entity_name: "第二店铺角色隔离测试主体",
        contact_name: "第二测试联系人",
        contact_phone: "13900000000",
        product_categories: ["配饰"],
        description: "仅用于自动化多店履约隔离验收，执行结束后立即清理。",
        accept_agreement: true,
      },
    }),
    201,
    "第二个候选店主提交申请",
  );
  createdStoreIds.push(secondaryStore.id);
  assert(
    secondaryStore.owner_id === secondaryMerchant.id
      && secondaryStore.status === "pending",
    "第二个店铺申请归属错误",
  );
  const approvedSecondaryStore = expectStatus(
    await apiRequest(
      api.baseUrl,
      admin,
      `/api/admin/store-applications/${encodeURIComponent(secondaryStore.id)}`,
      {
        method: "PATCH",
        body: { decision:"approve" },
      },
    ),
    200,
    "管理员审核第二个店铺",
  );
  assert(approvedSecondaryStore.status === "active", "第二个店铺审核后未激活");
  const secondaryManagedStore = expectStatus(
    await apiRequest(api.baseUrl, secondaryMerchant, "/api/merchant/store"),
    200,
    "第二个店主进入管理",
  );
  assert(
    secondaryManagedStore.store.id === secondaryStore.id,
    "第二个店主进入了不属于自己的店铺",
  );

  const secondaryProduct = expectStatus(
    await apiRequest(api.baseUrl, secondaryMerchant, "/api/products", {
      method: "POST",
      body: {
        name: `${marker}-secondary-product`,
        category: "配饰",
        description: "多店履约隔离验收临时商品",
        cover_url: "/product-assets/fashion-accessories/fashion-accessories-1.jpg",
        base_price: 299,
        status: "pending_review",
        idempotency_key:crypto.randomUUID(),
      },
    }),
    201,
    "第二个店主提交商品审核",
  );
  createdProductIds.push(secondaryProduct.id);
  assert(secondaryProduct.store_id === secondaryStore.id, "第二个测试商品绑定了错误店铺");
  const secondaryReviews = expectStatus(
    await apiRequest(api.baseUrl, admin, "/api/admin/product-reviews"),
    200,
    "管理员读取第二个商品审核版本",
  );
  const secondaryProductReview = secondaryReviews.items.find(item => item.id === secondaryProduct.id);
  assert(secondaryProductReview?.review_version?.id, "第二个待审核商品缺少固定审核版本");
  const approvedSecondaryProduct = expectStatus(
    await apiRequest(
      api.baseUrl,
      admin,
      `/api/admin/product-reviews/${encodeURIComponent(secondaryProduct.id)}`,
      {
        method: "PATCH",
        body: {
          review_version_id: secondaryProductReview.review_version.id,
          decision: "approve",
          reason: "多店履约验收临时上架",
        },
      },
    ),
    200,
    "管理员审核第二个商品",
  );
  assert(approvedSecondaryProduct.status === "active", "第二个商品审核通过后没有上架");
  expectStatus(
    await apiRequest(
      api.baseUrl,
      merchant,
      `/api/merchant/products/${encodeURIComponent(secondaryProduct.id)}`,
      {
        method: "PATCH",
        body: {
          description:"跨店越权修改",
          expected_updated_at:secondaryProduct.updated_at || secondaryProduct.created_at,
          idempotency_key:crypto.randomUUID(),
        },
      },
    ),
    404,
    "第一个店主修改第二个店铺商品",
  );
  record("second_store_and_product_ownership_enforced");

  const address = expectStatus(
    await apiRequest(api.baseUrl, normal, "/api/addresses", {
      method: "POST",
      body: {
        recipient: "角色隔离测试买家",
        phone: "13700000000",
        province: "上海市",
        city: "上海市",
        district: "静安区",
        detail: "自动化测试地址 1 号",
        isDefault: true,
      },
    }),
    201,
    "普通用户创建测试地址",
  );
  const order = expectStatus(
    await apiRequest(api.baseUrl, normal, "/api/orders", {
      method: "POST",
      body: {
        items: [
          {
            product_id: approvedProduct.id,
            quantity: 2,
            unit_price: 0.01,
            line_total: 0.02,
            customization: { material:"测试材质 A" },
          },
          {
            product_id: approvedSecondaryProduct.id,
            quantity: 1,
            unit_price: 0.01,
            line_total: 0.01,
            customization: { material:"测试材质 B" },
          },
        ],
        addressId: address.id,
        idempotencyKey: crypto.randomUUID(),
        note: `${marker}-multistore-order`,
        subtotal: 0.03,
        total: 0.03,
      },
    }),
    201,
    "普通用户创建多店订单",
  );
  createdOrderIds.push(order.id);
  assert(order.user_id === normal.id, "测试订单绑定了错误买家");
  assert(order.status === "pending_payment", "新订单状态不是待付款");
  assert(Number(order.total) === 697, "服务端没有忽略客户端伪造总额");
  assert(order.order_items?.length === 2, "多店订单没有生成两条商品明细");
  const primaryLine = order.order_items.find(item => item.product_id === approvedProduct.id);
  const secondaryLine = order.order_items.find(item => item.product_id === approvedSecondaryProduct.id);
  assert(
    Number(primaryLine?.unit_price) === 199 && Number(primaryLine?.line_total) === 398,
    "第一个商品没有使用数据库价格计价",
  );
  assert(
    Number(secondaryLine?.unit_price) === 299 && Number(secondaryLine?.line_total) === 299,
    "第二个商品没有使用数据库价格计价",
  );
  assert(order.order_fulfillments?.length === 2, "多店订单没有拆分为两条店铺履约单");
  const primaryFulfillment = order.order_fulfillments.find(item => item.store_id === store.id);
  const secondaryFulfillment = order.order_fulfillments.find(item => item.store_id === secondaryStore.id);
  assert(primaryFulfillment && secondaryFulfillment, "店铺履约单归属不完整");
  record("server_pricing_and_multistore_order_creation");

  const buyerFulfillments = await normal.client
    .from("order_fulfillments")
    .select("id,order_id,store_id,status")
    .eq("order_id", order.id);
  if (buyerFulfillments.error) throw buyerFulfillments.error;
  assert((buyerFulfillments.data || []).length === 2, "买家无法读取整单的两条履约单");
  const primaryStoreFulfillments = await merchant.client
    .from("order_fulfillments")
    .select("id,order_id,store_id,status")
    .eq("order_id", order.id);
  if (primaryStoreFulfillments.error) throw primaryStoreFulfillments.error;
  assert(
    (primaryStoreFulfillments.data || []).length === 1
      && primaryStoreFulfillments.data[0].store_id === store.id,
    "第一个店主通过 RLS 读到了其他店铺履约单",
  );
  const secondaryStoreFulfillments = await secondaryMerchant.client
    .from("order_fulfillments")
    .select("id,order_id,store_id,status")
    .eq("order_id", order.id);
  if (secondaryStoreFulfillments.error) throw secondaryStoreFulfillments.error;
  assert(
    (secondaryStoreFulfillments.data || []).length === 1
      && secondaryStoreFulfillments.data[0].store_id === secondaryStore.id,
    "第二个店主通过 RLS 读到了其他店铺履约单",
  );
  const primaryStoreItems = await merchant.client
    .from("order_items")
    .select("id,order_id,store_id,product_id")
    .eq("order_id", order.id);
  if (primaryStoreItems.error) throw primaryStoreItems.error;
  assert(
    (primaryStoreItems.data || []).length === 1
      && primaryStoreItems.data[0].store_id === store.id,
    "第一个店主通过 RLS 读到了其他店铺订单项",
  );
  const secondaryStoreItems = await secondaryMerchant.client
    .from("order_items")
    .select("id,order_id,store_id,product_id")
    .eq("order_id", order.id);
  if (secondaryStoreItems.error) throw secondaryStoreItems.error;
  assert(
    (secondaryStoreItems.data || []).length === 1
      && secondaryStoreItems.data[0].store_id === secondaryStore.id,
    "第二个店主通过 RLS 读到了其他店铺订单项",
  );
  const merchantPersonalOrders = expectStatus(
    await apiRequest(api.baseUrl, merchant, "/api/orders"),
    200,
    "店主读取自己的消费者订单",
  );
  assert(
    !merchantPersonalOrders.items.some(item => item.id === order.id),
    "店主通过买家订单接口读到了测试买家的整单",
  );
  record("buyer_and_store_order_rls_isolated");

  expectStatus(
    await apiRequest(api.baseUrl, normal, "/api/admin/orders"),
    403,
    "普通用户访问平台订单",
  );
  expectStatus(
    await apiRequest(api.baseUrl, merchant, "/api/admin/orders"),
    403,
    "店主访问平台订单",
  );
  expectStatus(
    await apiRequest(
      api.baseUrl,
      merchant,
      `/api/merchant/orders/${encodeURIComponent(secondaryFulfillment.id)}`,
      {
        method: "PATCH",
        body: {
          action:"start_processing",
          idempotencyKey:crypto.randomUUID(),
          note:"跨店越权处理",
        },
      },
    ),
    404,
    "第一个店主处理第二个店铺履约单",
  );
  record("merchant_cross_store_fulfillment_denied");

  const pendingOrders = expectStatus(
    await apiRequest(api.baseUrl, admin, "/api/admin/orders?status=pending_payment"),
    200,
    "管理员读取待付款订单",
  );
  assert(pendingOrders.items.some(item => item.id === order.id), "管理员看不到测试订单");
  const adminActionPath = `/api/admin/orders/${encodeURIComponent(order.id)}`;
  const adminActionKey = crypto.randomUUID();
  const adminActionBody = {
    action:"confirm_payment",
    idempotencyKey:adminActionKey,
    note:"角色隔离验收确认收款",
  };
  await discardJsonResponse(api.baseUrl, admin, adminActionPath, adminActionBody);
  await stopApi();
  api = await startApi();
  const paidOrder = expectStatus(
    await apiRequest(api.baseUrl, admin, adminActionPath, {
      method: "PATCH",
      body: adminActionBody,
    }),
    200,
    "管理员收款响应丢失后的幂等重放",
  );
  assert(
    paidOrder.status === "paid"
      && paidOrder.payment_status === "paid"
      && paidOrder.order_fulfillments.every(item => item.status === "paid"),
    "管理员确认收款后整单或履约单状态不正确",
  );
  expectStatus(
    await apiRequest(api.baseUrl, admin, adminActionPath, {
      method: "PATCH",
      body: { ...adminActionBody, note:"同键不同收款备注" },
    }),
    409,
    "管理员复用操作键提交不同内容",
  );
  record("platform_action_response_loss_replays_after_api_restart");
  const primaryQueue = expectStatus(
    await apiRequest(api.baseUrl, merchant, "/api/merchant/orders"),
    200,
    "第一个店主读取本店履约队列",
  );
  assert(
    primaryQueue.items.length === 1
      && primaryQueue.items[0].id === primaryFulfillment.id
      && primaryQueue.items[0].store_id === store.id,
    "第一个店主履约队列包含了其他店铺数据",
  );
  const secondaryQueue = expectStatus(
    await apiRequest(api.baseUrl, secondaryMerchant, "/api/merchant/orders"),
    200,
    "第二个店主读取本店履约队列",
  );
  assert(
    secondaryQueue.items.length === 1
      && secondaryQueue.items[0].id === secondaryFulfillment.id
      && secondaryQueue.items[0].store_id === secondaryStore.id,
    "第二个店主履约队列包含了其他店铺数据",
  );
  const primaryActionPath = `/api/merchant/orders/${encodeURIComponent(primaryFulfillment.id)}`;
  const primaryActionKey = crypto.randomUUID();
  const primaryActionBody = {
    action:"start_processing",
    idempotencyKey:primaryActionKey,
    note:"第一店铺开始生产",
  };
  await discardJsonResponse(api.baseUrl, merchant, primaryActionPath, primaryActionBody);
  await stopApi();
  api = await startApi();
  const processingPrimary = expectStatus(
    await apiRequest(api.baseUrl, merchant, primaryActionPath, {
      method: "PATCH",
      body: primaryActionBody,
    }),
    200,
    "店铺履约响应丢失后的幂等重放",
  );
  assert(processingPrimary.status === "processing", "第一个店铺履约状态没有更新");
  expectStatus(
    await apiRequest(api.baseUrl, merchant, primaryActionPath, {
      method: "PATCH",
      body: { ...primaryActionBody, note:"同键不同生产备注" },
    }),
    409,
    "店铺复用操作键提交不同内容",
  );
  expectStatus(
    await apiRequest(api.baseUrl, merchant, primaryActionPath, {
      method: "PATCH",
      body: {
        action:"start_processing",
        idempotencyKey:crypto.randomUUID(),
        note:"新键重复开始生产",
      },
    }),
    409,
    "第一个店主重复开始生产",
  );
  record("store_action_response_loss_replays_after_api_restart");
  const processingSecondary = expectStatus(
    await apiRequest(
      api.baseUrl,
      secondaryMerchant,
      `/api/merchant/orders/${encodeURIComponent(secondaryFulfillment.id)}`,
      {
        method: "PATCH",
        body: {
          action:"start_processing",
          idempotencyKey:crypto.randomUUID(),
          note:"第二店铺开始生产",
        },
      },
    ),
    200,
    "第二个店主开始生产",
  );
  assert(processingSecondary.status === "processing", "第二个店铺履约状态没有更新");
  const buyerOrders = expectStatus(
    await apiRequest(api.baseUrl, normal, "/api/orders"),
    200,
    "买家读取更新后的订单",
  );
  const processingOrder = buyerOrders.items.find(item => item.id === order.id);
  assert(
    processingOrder?.status === "processing"
      && processingOrder.order_fulfillments?.length === 2
      && processingOrder.order_fulfillments.every(item => item.status === "processing"),
    "两家店开始生产后父订单没有正确汇总",
  );
  const actionNotificationResult = await serviceClient
    .from("notifications")
    .select("id,type,data")
    .eq("user_id", normal.id)
    .in("type", ["order_status", "store_fulfillment"])
    .contains("data", { order_id: order.id });
  if (actionNotificationResult.error) throw actionNotificationResult.error;
  const actionNotifications = actionNotificationResult.data || [];
  assert(
    actionNotifications.filter(item => item.type === "order_status").length === 1
      && actionNotifications.filter(item => item.type === "store_fulfillment").length === 2,
    "订单操作重放生成了重复通知或缺少通知",
  );
  record("order_action_notifications_remain_unique_after_replay");
  record("platform_payment_and_multistore_fulfillment_rollup");

  result = {
    ok: true,
    runId,
    checks,
    created: {
      users: createdUsers.length,
      stores: createdStoreIds.length,
      products: createdProductIds.length,
      orders: createdOrderIds.length,
    },
  };
} catch (error) {
  primaryError = error;
} finally {
  await stopApi();
  try {
    await cleanupRemoteData();
  } catch (cleanupError) {
    primaryError ||= cleanupError;
    if (primaryError !== cleanupError) {
      primaryError = new AggregateError(
        [primaryError, cleanupError],
        "角色隔离验收失败，且清理未完全成功",
      );
    }
  }
}

if (primaryError) throw primaryError;

console.log(JSON.stringify({
  ...result,
  cleanup: "confirmed",
}, null, 2));
