import crypto from "node:crypto";
import http from "node:http";
import net from "node:net";
import { spawn } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import { createServer as createViteServer } from "vite";

import {
  rootDir,
  SUPABASE_SECRET_KEY,
  SUPABASE_URL,
} from "../server/config.mjs";

const remoteTestAllowed = process.env.ALLOW_REMOTE_ORDER_HTTP_TEST === "true";
const expectedProjectRef = String(
  process.env.ORDER_HTTP_TEST_PROJECT_REF || "",
).trim();
const publishableKey = String(
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY || "",
).trim();
const recoveryRunId = String(
  process.env.ORDER_HTTP_TEST_CLEANUP_RUN_ID || "",
).trim();

if (!remoteTestAllowed) {
  throw new Error(
    "远端订单 HTTP 验收会临时创建账号和业务数据；请显式设置 ALLOW_REMOTE_ORDER_HTTP_TEST=true",
  );
}
if (!SUPABASE_URL || !SUPABASE_SECRET_KEY || !publishableKey) {
  throw new Error("缺少 Supabase URL、Secret Key 或 Publishable Key");
}
const actualProjectRef = new URL(SUPABASE_URL).hostname.split(".")[0];
if (!expectedProjectRef || expectedProjectRef !== actualProjectRef) {
  throw new Error(
    "ORDER_HTTP_TEST_PROJECT_REF 必须与当前 Supabase 项目 Ref 完全一致",
  );
}

const runId = recoveryRunId || crypto.randomBytes(6).toString("hex");
const marker = `ido-order-http-audit-${runId}`;
const serviceClient = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, {
  auth: {
    autoRefreshToken: false,
    detectSessionInUrl: false,
    persistSession: false,
  },
});

const checks = [];
let apiProcess = null;
let apiStdout = "";
let apiStderr = "";
let viteServer = null;
let actor = null;
let createdUser = null;
let storeId = null;
let productIds = [];
let variantIds = [];
let addressId = null;
let cartIds = [];
let createdOrderIds = [];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function record(name) {
  checks.push(name);
}

function corruptAccessToken(token) {
  const parts = String(token).split(".");
  assert(parts.length === 3 && parts[2], "测试访问令牌格式不正确");
  const first = parts[2][0];
  parts[2] = `${first === "a" ? "b" : "a"}${parts[2].slice(1)}`;
  return parts.join(".");
}

function requireData(result, label) {
  if (result.error) throw new Error(`${label}失败：${result.error.message}`);
  return result.data;
}

async function waitUntil(predicate, label, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = await predicate();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`${label}超时${lastError ? `：${lastError.message}` : ""}`);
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
  assert(port > 0, "无法分配隔离 API 端口");
  return port;
}

async function startApi(port) {
  assert(!apiProcess, "隔离 API 已经运行");
  apiStdout = "";
  apiStderr = "";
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
  apiProcess.stdout.setEncoding("utf8");
  apiProcess.stderr.setEncoding("utf8");
  apiProcess.stdout.on("data", chunk => {
    apiStdout = `${apiStdout}${chunk}`.slice(-100000);
  });
  apiProcess.stderr.on("data", chunk => {
    apiStderr = `${apiStderr}${chunk}`.slice(-100000);
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  await waitUntil(async () => {
    if (apiProcess?.exitCode !== null) {
      throw new Error(`隔离 API 提前退出：${apiStderr || apiStdout || "无日志"}`);
    }
    const response = await fetch(`${baseUrl}/api/health`).catch(() => null);
    return response?.ok ? true : null;
  }, "等待隔离 API 启动");
  return baseUrl;
}

async function stopApi() {
  const processToStop = apiProcess;
  if (!processToStop) return;
  apiProcess = null;
  const hasExited = () => (
    processToStop.exitCode !== null || processToStop.signalCode !== null
  );
  if (hasExited()) return;
  const gracefulExit = new Promise(resolve => processToStop.once("exit", resolve));
  processToStop.kill();
  await Promise.race([
    gracefulExit,
    new Promise(resolve => setTimeout(resolve, 3000)),
  ]);
  if (!hasExited()) {
    const forcedExit = new Promise(resolve => processToStop.once("exit", resolve));
    processToStop.kill("SIGKILL");
    await Promise.race([
      forcedExit,
      new Promise(resolve => setTimeout(resolve, 3000)),
    ]);
    assert(hasExited(), "隔离 API 无法停止");
  }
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

async function createActor() {
  const email = `${marker}@example.com`;
  const password = `Ido!${crypto.randomBytes(18).toString("base64url")}9aA`;
  const created = await serviceClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: {
      display_name: "IDO 订单 HTTP 恢复测试",
      ido_order_http_test_run: runId,
    },
  });
  if (created.error || !created.data.user) {
    throw new Error(`创建订单 HTTP 测试账号失败：${created.error?.message || "未知错误"}`);
  }
  createdUser = created.data.user;

  const client = createBrowserClient();
  const signedIn = await client.auth.signInWithPassword({ email, password });
  const session = signedIn.data.session;
  if (signedIn.error || !session?.access_token || !session.refresh_token) {
    throw new Error(`登录订单 HTTP 测试账号失败：${signedIn.error?.message || "无会话"}`);
  }
  actor = {
    id: createdUser.id,
    client,
    token: session.access_token,
    refreshToken: session.refresh_token,
  };
  await waitUntil(async () => {
    const profile = await serviceClient
      .from("profiles")
      .select("id")
      .eq("id", actor.id)
      .maybeSingle();
    if (profile.error) throw profile.error;
    return profile.data?.id ? true : null;
  }, "等待测试账号 Profile");
}

async function createFixture() {
  const store = requireData(await serviceClient
    .from("stores")
    .insert({
      owner_id: actor.id,
      name: `${marker}-store`,
      slug: marker,
      store_type: "merchant",
      description: "Temporary HTTP idempotency recovery audit",
      status: "active",
    })
    .select("id")
    .single(), "创建测试店铺");
  storeId = store.id;

  const products = requireData(await serviceClient
    .from("products")
    .insert([
      {
        store_id: storeId,
        sku: `${marker}-response-product`,
        name: `${marker}-response-product`,
        category: "audit",
        description: "Temporary response-loss recovery product",
        cover_url: "https://example.invalid/ido-response-loss.png",
        base_price: 519,
        currency: "CNY",
        customizable: false,
        status: "active",
        metadata: { audit_marker: marker, case: "response_loss" },
      },
      {
        store_id: storeId,
        sku: `${marker}-refresh-product`,
        name: `${marker}-refresh-product`,
        category: "audit",
        description: "Temporary auth-refresh recovery product",
        cover_url: "https://example.invalid/ido-auth-refresh.png",
        base_price: 619,
        currency: "CNY",
        customizable: false,
        status: "active",
        metadata: { audit_marker: marker, case: "auth_refresh" },
      },
    ])
    .select("id,metadata"), "创建测试商品");
  const responseProduct = products.find(item => item.metadata?.case === "response_loss");
  const refreshProduct = products.find(item => item.metadata?.case === "auth_refresh");
  assert(responseProduct && refreshProduct, "测试商品返回结果不完整");
  productIds = [responseProduct.id, refreshProduct.id];

  const variants = requireData(await serviceClient
    .from("product_variants")
    .insert([
      {
        product_id: responseProduct.id,
        name: "Response loss variant",
        sku: `${marker}-response-variant`,
        attributes: { audit_marker: marker, case: "response_loss" },
        price: 519,
        stock: 2,
      },
      {
        product_id: refreshProduct.id,
        name: "Auth refresh variant",
        sku: `${marker}-refresh-variant`,
        attributes: { audit_marker: marker, case: "auth_refresh" },
        price: 619,
        stock: 2,
      },
    ])
    .select("id,attributes"), "创建测试规格");
  const responseVariant = variants.find(item => item.attributes?.case === "response_loss");
  const refreshVariant = variants.find(item => item.attributes?.case === "auth_refresh");
  assert(responseVariant && refreshVariant, "测试规格返回结果不完整");
  variantIds = [responseVariant.id, refreshVariant.id];

  const address = requireData(await serviceClient
    .from("addresses")
    .insert({
      user_id: actor.id,
      recipient: "IDO Audit",
      phone: "00000000000",
      province: "Audit",
      city: "Audit",
      district: "Audit",
      detail: marker,
      is_default: false,
    })
    .select("id")
    .single(), "创建测试地址");
  addressId = address.id;

  const carts = requireData(await serviceClient
    .from("cart_items")
    .insert([
      {
        user_id: actor.id,
        product_id: responseProduct.id,
        variant_id: responseVariant.id,
        quantity: 1,
        customization: { audit_marker: marker, case: "response_loss" },
      },
      {
        user_id: actor.id,
        product_id: refreshProduct.id,
        variant_id: refreshVariant.id,
        quantity: 1,
        customization: { audit_marker: marker, case: "auth_refresh" },
      },
    ])
    .select("id,customization"), "创建测试购物车");
  cartIds = carts.map(item => item.id);

  return {
    responseProduct,
    refreshProduct,
    responseVariant,
    refreshVariant,
  };
}

async function loadAppApi(baseUrl) {
  process.env.VITE_API_BASE_URL = baseUrl;
  viteServer = await createViteServer({
    root: rootDir,
    configFile: false,
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
    define: {
      "import.meta.env.VITE_API_BASE_URL": JSON.stringify(baseUrl),
    },
  });
  const client = await viteServer.ssrLoadModule("/src/app/services/api/client.ts");
  const commerce = await viteServer.ssrLoadModule("/src/app/services/api/commerce.ts");
  return { client, commerce };
}

async function discardOrderResponse(baseUrl, token, body) {
  const payload = JSON.stringify(body);
  await new Promise((resolve, reject) => {
    let settled = false;
    const request = http.request(new URL("/api/orders", baseUrl), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(payload),
        "X-Request-Id": `${marker}-discarded-response`,
      },
    }, response => {
      const status = response.statusCode || 0;
      response.on("error", () => {});
      response.destroy();
      settled = true;
      if (status !== 201) {
        reject(new Error(`丢弃响应的下单请求期望 201，实际 ${status}`));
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

async function findSingleOrder(note) {
  return waitUntil(async () => {
    const result = await serviceClient
      .from("orders")
      .select("id,user_id,note,total")
      .eq("user_id", actor.id)
      .eq("note", note);
    if (result.error) throw result.error;
    if ((result.data || []).length !== 1) return null;
    return result.data[0];
  }, `等待订单 ${note}`);
}

async function verifySingleOrder({
  note,
  orderId,
  variantId,
  cartCase,
  expectedTotal,
}) {
  const orders = await serviceClient
    .from("orders")
    .select("id,total")
    .eq("user_id", actor.id)
    .eq("note", note);
  if (orders.error) throw orders.error;
  assert((orders.data || []).length === 1, `${note} 不是唯一订单`);
  assert(orders.data[0].id === orderId, `${note} 重试返回了不同订单`);
  assert(Number(orders.data[0].total) === expectedTotal, `${note} 服务端计价错误`);

  const items = await serviceClient
    .from("order_items")
    .select("id", { count: "exact", head: true })
    .eq("order_id", orderId);
  if (items.error) throw items.error;
  assert(items.count === 1, `${note} 订单明细数量错误`);

  const fulfillments = await serviceClient
    .from("order_fulfillments")
    .select("id", { count: "exact", head: true })
    .eq("order_id", orderId);
  if (fulfillments.error) throw fulfillments.error;
  assert(fulfillments.count === 1, `${note} 履约单数量错误`);

  const notifications = await serviceClient
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("user_id", actor.id)
    .eq("data->>order_id", orderId);
  if (notifications.error) throw notifications.error;
  assert(notifications.count === 1, `${note} 通知数量错误`);

  const variant = await serviceClient
    .from("product_variants")
    .select("stock")
    .eq("id", variantId)
    .single();
  if (variant.error) throw variant.error;
  assert(Number(variant.data.stock) === 1, `${note} 库存没有且仅扣减一次`);

  const cart = await serviceClient
    .from("cart_items")
    .select("id", { count: "exact", head: true })
    .eq("user_id", actor.id)
    .eq("customization->>case", cartCase);
  if (cart.error) throw cart.error;
  assert(cart.count === 0, `${note} 对应购物车行没有清理`);
}

async function cleanupRemoteData() {
  if (!createdUser) return;
  const userId = createdUser.id;

  const orders = await serviceClient
    .from("orders")
    .select("id,user_id,note")
    .eq("user_id", userId)
    .like("note", `${marker}%`);
  if (orders.error) throw orders.error;
  assert(
    (orders.data || []).every(item => (
      item.user_id === userId && String(item.note || "").startsWith(marker)
    )),
    "测试订单标记或买家不匹配，已停止清理",
  );
  createdOrderIds = [...new Set([
    ...createdOrderIds,
    ...(orders.data || []).map(item => item.id),
  ])];

  const stores = await serviceClient
    .from("stores")
    .select("id,owner_id,name")
    .eq("owner_id", userId)
    .like("name", `${marker}%`);
  if (stores.error) throw stores.error;
  assert(
    (stores.data || []).every(item => (
      item.owner_id === userId && String(item.name || "").startsWith(marker)
    )),
    "测试店铺标记或所有者不匹配，已停止清理",
  );
  const safeStoreIds = new Set((stores.data || []).map(item => item.id));
  if (storeId) safeStoreIds.add(storeId);

  const products = await serviceClient
    .from("products")
    .select("id,store_id,name")
    .like("name", `${marker}%`);
  if (products.error) throw products.error;
  assert(
    (products.data || []).every(item => (
      safeStoreIds.has(item.store_id) && String(item.name || "").startsWith(marker)
    )),
    "测试商品标记或店铺归属不匹配，已停止清理",
  );
  productIds = [...new Set([
    ...productIds,
    ...(products.data || []).map(item => item.id),
  ])];

  const notifications = await serviceClient
    .from("notifications")
    .delete()
    .eq("user_id", userId);
  if (notifications.error) throw notifications.error;

  if (createdOrderIds.length) {
    const removedOrders = await serviceClient
      .from("orders")
      .delete()
      .in("id", createdOrderIds)
      .eq("user_id", userId);
    if (removedOrders.error) throw removedOrders.error;
  }

  const carts = await serviceClient.from("cart_items").delete().eq("user_id", userId);
  if (carts.error) throw carts.error;
  const addresses = await serviceClient.from("addresses").delete().eq("user_id", userId);
  if (addresses.error) throw addresses.error;

  if (productIds.length) {
    const removedProducts = await serviceClient
      .from("products")
      .delete()
      .in("id", productIds);
    if (removedProducts.error) throw removedProducts.error;
  }
  if (safeStoreIds.size) {
    const removedStores = await serviceClient
      .from("stores")
      .delete()
      .in("id", [...safeStoreIds])
      .eq("owner_id", userId);
    if (removedStores.error) throw removedStores.error;
  }

  if (actor) {
    const signedOut = await actor.client.auth.signOut({ scope: "global" });
    if (signedOut.error) throw signedOut.error;
  }
  const current = await serviceClient.auth.admin.getUserById(userId);
  if (!current.error) {
    assert(
      current.data.user?.user_metadata?.ido_order_http_test_run === runId,
      "测试账号标记不匹配，已停止删除",
    );
    const removedUser = await serviceClient.auth.admin.deleteUser(userId);
    if (removedUser.error) throw removedUser.error;
  }

  const tableChecks = await Promise.all([
    serviceClient.from("profiles").select("id", { count: "exact", head: true }).eq("id", userId),
    serviceClient.from("orders").select("id", { count: "exact", head: true }).eq("user_id", userId),
    serviceClient.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", userId),
    serviceClient.from("addresses").select("id", { count: "exact", head: true }).eq("user_id", userId),
    serviceClient.from("cart_items").select("id", { count: "exact", head: true }).eq("user_id", userId),
    serviceClient.from("stores").select("id", { count: "exact", head: true }).eq("owner_id", userId),
    serviceClient.from("products").select("id", { count: "exact", head: true }).like("name", `${marker}%`),
  ]);
  for (const check of tableChecks) {
    if (check.error) throw check.error;
    assert(check.count === 0, "远端测试数据未完全清理");
  }
  const remainingUser = await serviceClient.auth.admin.getUserById(userId);
  assert(remainingUser.error || !remainingUser.data.user, "远端测试账号未完全清理");
}

let result = null;
let primaryError = null;

try {
  if (recoveryRunId) {
    const listed = await serviceClient.auth.admin.listUsers({
      page: 1,
      perPage: 1000,
    });
    if (listed.error) throw listed.error;
    const matchingUsers = (listed.data.users || []).filter(user => (
      user.user_metadata?.ido_order_http_test_run === recoveryRunId
    ));
    assert(matchingUsers.length === 1, "恢复清理必须精确匹配一个临时测试账号");
    createdUser = matchingUsers[0];
    await cleanupRemoteData();
    createdUser = null;
    record("interrupted_run_cleanup_recovered");
    result = {
      ok: true,
      runId,
      checks,
      created: {
        users: 0,
        stores: 0,
        products: 0,
        variants: 0,
        addresses: 0,
        carts: 0,
        orders: 0,
      },
    };
  } else {
    const apiPort = await reserveAvailablePort();
    const apiBaseUrl = await startApi(apiPort);
    await createActor();
    const fixture = await createFixture();
    const appApi = await loadAppApi(apiBaseUrl);

  const responseLossNote = `${marker}-response-loss`;
  const responseLossKey = crypto.randomUUID();
  const responseLossPayload = {
    items: [{
      product_id: fixture.responseProduct.id,
      variant_id: fixture.responseVariant.id,
      quantity: 1,
      customization: { audit_marker: marker },
    }],
    addressId,
    idempotencyKey: responseLossKey,
    note: responseLossNote,
  };
  await discardOrderResponse(apiBaseUrl, actor.token, responseLossPayload);
  const committedAfterDiscard = await findSingleOrder(responseLossNote);
  createdOrderIds.push(committedAfterDiscard.id);

  await stopApi();
  await startApi(apiPort);
  appApi.client.setApiAccessTokenProvider(() => actor.token);
  appApi.client.setApiSessionRecoveryProvider(null);
  const replayedOrder = await appApi.commerce.createOrder(responseLossPayload);
  assert(
    replayedOrder.id === committedAfterDiscard.id,
    "API 重启后重试没有返回原订单",
  );
  await verifySingleOrder({
    note: responseLossNote,
    orderId: replayedOrder.id,
    variantId: fixture.responseVariant.id,
    cartCase: "response_loss",
    expectedTotal: 519,
  });
  record("discarded_response_replays_after_api_restart");

  const authRefreshNote = `${marker}-auth-refresh`;
  const authRefreshPayload = {
    items: [{
      product_id: fixture.refreshProduct.id,
      variant_id: fixture.refreshVariant.id,
      quantity: 1,
      customization: { audit_marker: marker },
    }],
    addressId,
    idempotencyKey: crypto.randomUUID(),
    note: authRefreshNote,
  };
  const staleToken = corruptAccessToken(actor.token);
  let refreshCalls = 0;
  appApi.client.setApiAccessTokenProvider(() => staleToken);
  appApi.client.setApiSessionRecoveryProvider(async () => {
    refreshCalls += 1;
    const refreshed = await actor.client.auth.refreshSession({
      refresh_token: actor.refreshToken,
    });
    const session = refreshed.data.session;
    if (refreshed.error || !session?.access_token || !session.refresh_token) {
      throw new Error(`真实会话刷新失败：${refreshed.error?.message || "无会话"}`);
    }
    actor.token = session.access_token;
    actor.refreshToken = session.refresh_token;
    return actor.token;
  });
  const refreshedOrder = await appApi.commerce.createOrder(authRefreshPayload);
  createdOrderIds.push(refreshedOrder.id);
  assert(refreshCalls === 1, "401 后没有且仅执行一次真实会话刷新");
  await verifySingleOrder({
    note: authRefreshNote,
    orderId: refreshedOrder.id,
    variantId: fixture.refreshVariant.id,
    cartCase: "auth_refresh",
    expectedTotal: 619,
  });
  record("real_401_refresh_retries_same_order_request_once");

    result = {
      ok: true,
      runId,
      checks,
      created: {
        users: 1,
        stores: 1,
        products: productIds.length,
        variants: variantIds.length,
        addresses: 1,
        carts: cartIds.length,
        orders: createdOrderIds.length,
      },
    };
  }
} catch (error) {
  primaryError = error;
} finally {
  if (viteServer) {
    try {
      await viteServer.close();
    } catch (error) {
      primaryError ||= error;
    }
  }
  try {
    await stopApi();
  } catch (stopError) {
    primaryError ||= stopError;
  }
  try {
    await cleanupRemoteData();
  } catch (cleanupError) {
    primaryError ||= cleanupError;
    if (primaryError !== cleanupError) {
      primaryError = new AggregateError(
        [primaryError, cleanupError],
        "订单 HTTP 验收失败，且清理未完全成功",
      );
    }
  }
}

if (primaryError) throw primaryError;

console.log(JSON.stringify({
  ...result,
  cleanup: "confirmed",
}, null, 2));
