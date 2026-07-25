import crypto from "node:crypto";
import { spawn } from "node:child_process";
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

  const api = await startApi();
  const normal = await createActor("normal");
  const merchant = await createActor("merchant");
  const admin = await createActor("admin", { role: "admin" });
  record("three_real_auth_sessions");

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
        cover_url: "/product-assets/fashion-collection/ski-lava-ridge.png",
        base_price: 199,
        status: "pending_review",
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
        body: { description: "越权修改" },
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
  assert(reviews.items.some(item => item.id === product.id), "管理员看不到待审核商品");
  const rejectedProduct = expectStatus(
    await apiRequest(
      api.baseUrl,
      admin,
      `/api/admin/product-reviews/${encodeURIComponent(product.id)}`,
      {
        method: "PATCH",
        body: {
          decision: "reject",
          reason: "角色隔离验收完成后清理",
        },
      },
    ),
    200,
    "管理员审核商品",
  );
  assert(rejectedProduct.status === "rejected", "商品审核状态没有更新");
  record("merchant_product_ownership_enforced");
  record("platform_product_review_authorized");

  result = {
    ok: true,
    runId,
    checks,
    created: {
      users: createdUsers.length,
      stores: createdStoreIds.length,
      products: createdProductIds.length,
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
