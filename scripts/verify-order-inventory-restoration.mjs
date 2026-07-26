import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

import {
  SUPABASE_SECRET_KEY,
  SUPABASE_URL,
} from "../server/config.mjs";

const remoteTestAllowed = process.env.ALLOW_REMOTE_INVENTORY_TEST === "true";
const expectedProjectRef = String(
  process.env.INVENTORY_TEST_PROJECT_REF || "",
).trim();
const recoveryRunId = String(
  process.env.INVENTORY_TEST_CLEANUP_RUN_ID || "",
).trim();

if (!remoteTestAllowed) {
  throw new Error(
    "远端库存回补验收会临时创建账号和交易数据；请显式设置 ALLOW_REMOTE_INVENTORY_TEST=true",
  );
}
if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
  throw new Error("缺少 Supabase URL 或 Secret Key");
}
const actualProjectRef = new URL(SUPABASE_URL).hostname.split(".")[0];
if (!expectedProjectRef || expectedProjectRef !== actualProjectRef) {
  throw new Error(
    "INVENTORY_TEST_PROJECT_REF 必须与当前 Supabase 项目 Ref 完全一致",
  );
}

const runId = recoveryRunId || crypto.randomBytes(6).toString("hex");
const marker = `ido-inventory-audit-${runId}`;
const initialStock = 10;
const serviceClient = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, {
  auth: {
    autoRefreshToken: false,
    detectSessionInUrl: false,
    persistSession: false,
  },
});

const checks = [];
const productIds = [];
const orderIds = [];
let createdUser = null;
let storeId = null;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function record(name) {
  checks.push(name);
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

async function createActor() {
  const email = `${marker}@example.com`;
  const password = `Ido!${crypto.randomBytes(18).toString("base64url")}9aA`;
  const result = await serviceClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: {
      display_name: "IDO 库存回补验收",
      ido_inventory_test_run: runId,
    },
  });
  if (result.error || !result.data.user) {
    throw new Error(`创建库存回补测试账号失败：${result.error?.message || "未知错误"}`);
  }
  createdUser = result.data.user;
  await waitUntil(async () => {
    const profile = await serviceClient
      .from("profiles")
      .select("id")
      .eq("id", createdUser.id)
      .maybeSingle();
    if (profile.error) throw profile.error;
    return profile.data?.id ? true : null;
  }, "等待库存回补测试账号 Profile");
}

async function createFixture() {
  const store = requireData(await serviceClient
    .from("stores")
    .insert({
      owner_id: createdUser.id,
      name: `${marker}-store`,
      slug: marker,
      store_type: "merchant",
      description: "Temporary inventory restoration audit",
      status: "active",
    })
    .select("id")
    .single(), "创建库存回补测试店铺");
  storeId = store.id;

  const cases = ["concurrent-cancel", "concurrent-refund", "rollback"];
  const products = requireData(await serviceClient
    .from("products")
    .insert(cases.map((caseName, index) => ({
      store_id: storeId,
      sku: `${marker}-${caseName}-product`,
      name: `${marker}-${caseName}-product`,
      category: "audit",
      description: `Temporary ${caseName} inventory audit product`,
      cover_url: `https://example.invalid/${caseName}.png`,
      base_price: 700 + index,
      currency: "CNY",
      customizable: false,
      status: "active",
      metadata: { audit_marker: marker, case: caseName },
    })))
    .select("id,metadata"), "创建库存回补测试商品");
  productIds.push(...products.map(item => item.id));

  const variants = requireData(await serviceClient
    .from("product_variants")
    .insert(products.map((product, index) => ({
      product_id: product.id,
      name: `${product.metadata.case} variant`,
      sku: `${marker}-${product.metadata.case}-variant`,
      attributes: { audit_marker: marker, case: product.metadata.case },
      price: 700 + index,
      stock: initialStock,
    })))
    .select("id,product_id,attributes"), "创建库存回补测试规格");

  return Object.fromEntries(cases.map(caseName => {
    const product = products.find(item => item.metadata?.case === caseName);
    const variant = variants.find(item => item.attributes?.case === caseName);
    assert(product && variant, `${caseName} 测试商品或规格缺失`);
    return [caseName, { productId: product.id, variantId: variant.id }];
  }));
}

async function createOrder(caseName, fixture, quantity) {
  const note = `${marker}-${caseName}`;
  const result = await serviceClient.rpc("create_order", {
    p_items: [{
      product_id: fixture.productId,
      variant_id: fixture.variantId,
      quantity,
      customization: { audit_marker: marker, case: caseName },
    }],
    p_idempotency_key: crypto.randomUUID(),
    p_request_fingerprint: crypto.randomBytes(32).toString("hex"),
    p_address_id: null,
    p_note: note,
    p_user_id: createdUser.id,
  });
  const orderId = requireData(result, `创建 ${caseName} 测试订单`);
  assert(typeof orderId === "string", `${caseName} 测试订单编号无效`);
  orderIds.push(orderId);
  return orderId;
}

async function transition(orderId, action, actorId, note) {
  const result = await serviceClient.rpc("transition_order_with_notification", {
    p_order_id: orderId,
    p_action: action,
    p_actor_id: actorId,
    p_note: note,
    p_tracking_carrier: null,
    p_tracking_no: null,
  });
  if (result.error) throw result.error;
  return result.data;
}

async function transitionFulfillment(fulfillmentId, store, action, actorId, note) {
  const result = await serviceClient.rpc(
    "transition_store_fulfillment_with_notification",
    {
      p_fulfillment_id: fulfillmentId,
      p_store_id: store,
      p_actor_id: actorId,
      p_action: action,
      p_note: note,
      p_tracking_carrier: null,
      p_tracking_no: null,
    },
  );
  if (result.error) throw result.error;
  return result.data;
}

async function expectTransitionFailure(orderId, action, actorId, note) {
  try {
    await transition(orderId, action, actorId, note);
  } catch (error) {
    return error;
  }
  throw new Error(`${action} 应被拒绝但实际成功`);
}

async function assertConcurrentSingleSuccess(promises, label) {
  const settled = await Promise.allSettled(promises);
  const succeeded = settled.filter(item => item.status === "fulfilled");
  const rejected = settled.filter(item => item.status === "rejected");
  assert(succeeded.length === 1, `${label} 并发请求成功数量不是 1`);
  assert(rejected.length === 1, `${label} 并发请求拒绝数量不是 1`);
}

async function readSnapshot(orderId, variantId) {
  const [order, items, fulfillments, variant, payments, notifications] = await Promise.all([
    serviceClient.from("orders").select("id,status,payment_status").eq("id", orderId).single(),
    serviceClient.from("order_items").select("id,quantity,inventory_restored_at,inventory_restore_reason").eq("order_id", orderId),
    serviceClient.from("order_fulfillments").select("id,status").eq("order_id", orderId),
    serviceClient.from("product_variants").select("id,stock").eq("id", variantId).single(),
    serviceClient.from("payments").select("id,status").eq("order_id", orderId),
    serviceClient.from("notifications").select("id,type,data").eq("user_id", createdUser.id).eq("data->>order_id", orderId),
  ]);
  for (const result of [order, items, fulfillments, variant, payments, notifications]) {
    if (result.error) throw result.error;
  }
  assert(items.data.length === 1, "测试订单明细数量错误");
  assert(fulfillments.data.length === 1, "测试订单履约单数量错误");
  return {
    order: order.data,
    item: items.data[0],
    fulfillment: fulfillments.data[0],
    stock: Number(variant.data.stock),
    payments: payments.data,
    notifications: notifications.data,
  };
}

async function assertNoFurtherRestoration(orderId, variantId, label) {
  const first = requireData(await serviceClient.rpc("restore_order_inventory", {
    p_order_id: orderId,
    p_reason: `${marker}-${label}-repeat-1`,
  }), `${label} 第一次重复回补`);
  const second = requireData(await serviceClient.rpc("restore_order_inventory", {
    p_order_id: orderId,
    p_reason: `${marker}-${label}-repeat-2`,
  }), `${label} 第二次重复回补`);
  assert(Number(first) === 0 && Number(second) === 0, `${label} 重复回补仍返回库存数量`);
  const snapshot = await readSnapshot(orderId, variantId);
  assert(snapshot.stock === initialStock, `${label} 重复回补改变了库存`);
}

async function verifyConcurrentCancel(fixture) {
  const quantity = 2;
  const orderId = await createOrder("concurrent-cancel", fixture, quantity);
  const before = await readSnapshot(orderId, fixture.variantId);
  assert(before.stock === initialStock - quantity, "取消测试订单没有正确扣减库存");

  await assertConcurrentSingleSuccess([
    transition(orderId, "cancel", createdUser.id, "并发取消请求一"),
    transition(orderId, "cancel", createdUser.id, "并发取消请求二"),
  ], "取消");

  const after = await readSnapshot(orderId, fixture.variantId);
  assert(after.order.status === "cancelled", "并发取消后订单状态错误");
  assert(after.order.payment_status === "unpaid", "并发取消后支付状态错误");
  assert(after.fulfillment.status === "cancelled", "并发取消后履约状态错误");
  assert(after.item.inventory_restored_at, "并发取消后明细缺少回补标记");
  assert(after.stock === initialStock, "并发取消没有且仅回补一次库存");
  assert(
    after.notifications.filter(item => item.type === "order_status").length === 1,
    "并发取消没有且仅写入一条状态通知",
  );
  await assertNoFurtherRestoration(orderId, fixture.variantId, "取消");

  await expectTransitionFailure(
    orderId,
    "refund",
    createdUser.id,
    "取消后乱序退款应拒绝",
  );
  const unchanged = await readSnapshot(orderId, fixture.variantId);
  assert(unchanged.order.status === "cancelled", "取消后乱序退款改变了订单状态");
  assert(unchanged.stock === initialStock, "取消后乱序退款改变了库存");
  assert(
    unchanged.notifications.filter(item => item.type === "order_status").length === 1,
    "取消后乱序退款额外写入了状态通知",
  );
  record("concurrent_cancel_restores_inventory_once");
  record("cancel_then_refund_is_rejected_without_stock_change");
}

async function verifyConcurrentRefund(fixture) {
  const quantity = 3;
  const orderId = await createOrder("concurrent-refund", fixture, quantity);
  await transition(orderId, "confirm_payment", createdUser.id, "测试确认线下收款");
  const before = await readSnapshot(orderId, fixture.variantId);
  assert(before.order.status === "paid", "退款测试订单没有进入已付款状态");
  assert(before.stock === initialStock - quantity, "退款测试订单扣减库存错误");
  assert(before.payments.length === 1 && before.payments[0].status === "succeeded", "退款测试支付记录错误");
  await transitionFulfillment(
    before.fulfillment.id,
    storeId,
    "start_processing",
    createdUser.id,
    "测试店铺开始生产",
  );
  const processing = await readSnapshot(orderId, fixture.variantId);
  assert(processing.order.status === "processing", "店铺履约没有汇总父订单状态");
  assert(processing.fulfillment.status === "processing", "店铺履约状态没有更新");
  assert(
    processing.notifications.filter(item => item.type === "store_fulfillment").length === 1,
    "店铺履约没有且仅写入一条状态通知",
  );

  await assertConcurrentSingleSuccess([
    transition(orderId, "refund", createdUser.id, "并发退款请求一"),
    transition(orderId, "refund", createdUser.id, "并发退款请求二"),
  ], "退款");

  const after = await readSnapshot(orderId, fixture.variantId);
  assert(after.order.status === "refunded", "并发退款后订单状态错误");
  assert(after.order.payment_status === "refunded", "并发退款后支付状态错误");
  assert(after.fulfillment.status === "refunded", "并发退款后履约状态错误");
  assert(after.item.inventory_restored_at, "并发退款后明细缺少回补标记");
  assert(after.stock === initialStock, "并发退款没有且仅回补一次库存");
  assert(after.payments.length === 1 && after.payments[0].status === "refunded", "并发退款后支付记录错误");
  assert(
    after.notifications.filter(item => item.type === "order_status").length === 2,
    "确认收款和并发退款的状态通知数量错误",
  );
  assert(
    after.notifications.filter(item => item.type === "store_fulfillment").length === 1,
    "整单退款额外写入了店铺履约通知",
  );
  await assertNoFurtherRestoration(orderId, fixture.variantId, "退款");

  await expectTransitionFailure(
    orderId,
    "cancel",
    createdUser.id,
    "退款后乱序取消应拒绝",
  );
  const unchanged = await readSnapshot(orderId, fixture.variantId);
  assert(unchanged.order.status === "refunded", "退款后乱序取消改变了订单状态");
  assert(unchanged.stock === initialStock, "退款后乱序取消改变了库存");
  assert(unchanged.notifications.length === after.notifications.length, "退款后乱序取消额外写入了通知");
  record("concurrent_refund_restores_inventory_once");
  record("refund_then_cancel_is_rejected_without_stock_change");
}

async function verifyRollbackAfterRestoration(fixture) {
  const quantity = 4;
  const orderId = await createOrder("rollback", fixture, quantity);
  await expectTransitionFailure(
    orderId,
    "refund",
    createdUser.id,
    "待付款订单乱序退款应拒绝",
  );
  let snapshot = await readSnapshot(orderId, fixture.variantId);
  assert(snapshot.order.status === "pending_payment", "乱序退款改变了待付款订单");
  assert(!snapshot.item.inventory_restored_at, "乱序退款错误写入了回补标记");
  assert(snapshot.stock === initialStock - quantity, "乱序退款错误改变了库存");

  const injectedError = await expectTransitionFailure(
    orderId,
    "cancel",
    crypto.randomUUID(),
    "回补后外键失败注入",
  );
  assert(injectedError.code === "23503", "故障注入没有命中操作人外键");
  snapshot = await readSnapshot(orderId, fixture.variantId);
  assert(snapshot.order.status === "pending_payment", "故障回滚后订单状态发生变化");
  assert(snapshot.fulfillment.status === "pending_payment", "故障回滚后履约状态发生变化");
  assert(!snapshot.item.inventory_restored_at, "故障回滚后残留回补标记");
  assert(snapshot.stock === initialStock - quantity, "故障回滚后库存发生变化");
  assert(
    snapshot.notifications.filter(item => item.type === "order_status").length === 0,
    "故障回滚后残留了状态通知",
  );

  await transition(orderId, "cancel", createdUser.id, "故障恢复后正常取消");
  snapshot = await readSnapshot(orderId, fixture.variantId);
  assert(snapshot.order.status === "cancelled", "故障恢复后正常取消失败");
  assert(snapshot.stock === initialStock, "故障恢复后库存没有正确回补");
  assert(
    snapshot.notifications.filter(item => item.type === "order_status").length === 1,
    "故障恢复后状态通知数量错误",
  );
  record("invalid_pending_refund_does_not_restore_inventory");
  record("post_restore_failure_rolls_back_order_item_and_stock");
  record("platform_and_store_notifications_are_atomic_and_unique");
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
  assert((orders.data || []).every(item => (
    item.user_id === userId && String(item.note || "").startsWith(marker)
  )), "测试订单标记或买家不匹配，已停止清理");
  for (const order of orders.data || []) {
    if (!orderIds.includes(order.id)) orderIds.push(order.id);
  }

  const stores = await serviceClient
    .from("stores")
    .select("id,owner_id,name")
    .eq("owner_id", userId)
    .like("name", `${marker}%`);
  if (stores.error) throw stores.error;
  assert((stores.data || []).every(item => (
    item.owner_id === userId && String(item.name || "").startsWith(marker)
  )), "测试店铺标记或所有者不匹配，已停止清理");
  const safeStoreIds = new Set((stores.data || []).map(item => item.id));
  if (storeId) safeStoreIds.add(storeId);

  const products = await serviceClient
    .from("products")
    .select("id,store_id,name")
    .like("name", `${marker}%`);
  if (products.error) throw products.error;
  assert((products.data || []).every(item => (
    safeStoreIds.has(item.store_id) && String(item.name || "").startsWith(marker)
  )), "测试商品标记或店铺归属不匹配，已停止清理");
  for (const product of products.data || []) {
    if (!productIds.includes(product.id)) productIds.push(product.id);
  }

  const notifications = await serviceClient.from("notifications").delete().eq("user_id", userId);
  if (notifications.error) throw notifications.error;
  if (orderIds.length) {
    const removedOrders = await serviceClient
      .from("orders")
      .delete()
      .in("id", orderIds)
      .eq("user_id", userId);
    if (removedOrders.error) throw removedOrders.error;
  }
  const carts = await serviceClient.from("cart_items").delete().eq("user_id", userId);
  if (carts.error) throw carts.error;
  const addresses = await serviceClient.from("addresses").delete().eq("user_id", userId);
  if (addresses.error) throw addresses.error;
  if (productIds.length) {
    const removedProducts = await serviceClient.from("products").delete().in("id", productIds);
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

  const current = await serviceClient.auth.admin.getUserById(userId);
  if (!current.error) {
    assert(
      current.data.user?.user_metadata?.ido_inventory_test_run === runId,
      "测试账号标记不匹配，已停止删除",
    );
    const removedUser = await serviceClient.auth.admin.deleteUser(userId);
    if (removedUser.error) throw removedUser.error;
  }

  const tableChecks = await Promise.all([
    serviceClient.from("profiles").select("id", { count: "exact", head: true }).eq("id", userId),
    serviceClient.from("orders").select("id", { count: "exact", head: true }).eq("user_id", userId),
    serviceClient.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", userId),
    serviceClient.from("cart_items").select("id", { count: "exact", head: true }).eq("user_id", userId),
    serviceClient.from("addresses").select("id", { count: "exact", head: true }).eq("user_id", userId),
    serviceClient.from("stores").select("id", { count: "exact", head: true }).eq("owner_id", userId),
    serviceClient.from("products").select("id", { count: "exact", head: true }).like("name", `${marker}%`),
    ...(orderIds.length ? [
      serviceClient.from("order_items").select("id", { count: "exact", head: true }).in("order_id", orderIds),
      serviceClient.from("order_fulfillments").select("id", { count: "exact", head: true }).in("order_id", orderIds),
      serviceClient.from("payments").select("id", { count: "exact", head: true }).in("order_id", orderIds),
    ] : []),
  ]);
  for (const result of tableChecks) {
    if (result.error) throw result.error;
    assert(result.count === 0, "远端库存回补测试数据未完全清理");
  }
  const remainingUser = await serviceClient.auth.admin.getUserById(userId);
  assert(remainingUser.error || !remainingUser.data.user, "远端库存回补测试账号未完全清理");
}

async function findRecoveryUser() {
  const listed = await serviceClient.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (listed.error) throw listed.error;
  const matches = (listed.data.users || []).filter(user => (
    user.user_metadata?.ido_inventory_test_run === recoveryRunId
  ));
  assert(matches.length === 1, "恢复清理必须精确匹配一个临时测试账号");
  return matches[0];
}

let result = null;
let primaryError = null;

try {
  if (recoveryRunId) {
    createdUser = await findRecoveryUser();
    await cleanupRemoteData();
    createdUser = null;
    record("interrupted_run_cleanup_recovered");
  } else {
    await createActor();
    const fixtures = await createFixture();
    await verifyConcurrentCancel(fixtures["concurrent-cancel"]);
    await verifyConcurrentRefund(fixtures["concurrent-refund"]);
    await verifyRollbackAfterRestoration(fixtures.rollback);
  }
  result = {
    ok: true,
    runId,
    checks,
    created: {
      users: recoveryRunId ? 0 : 1,
      stores: recoveryRunId ? 0 : 1,
      products: recoveryRunId ? 0 : productIds.length,
      orders: recoveryRunId ? 0 : orderIds.length,
    },
  };
} catch (error) {
  primaryError = error;
} finally {
  try {
    await cleanupRemoteData();
  } catch (cleanupError) {
    primaryError ||= cleanupError;
    if (primaryError !== cleanupError) {
      primaryError = new AggregateError(
        [primaryError, cleanupError],
        "库存回补验收失败，且清理未完全成功",
      );
    }
  }
}

if (primaryError) throw primaryError;

console.log(JSON.stringify({
  ...result,
  cleanup: "confirmed",
}, null, 2));
