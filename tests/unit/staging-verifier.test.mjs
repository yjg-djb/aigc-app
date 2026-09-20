import { describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  runStagingVerification,
  stagingConfiguration,
  StagingVerificationError,
} from "../../scripts/verify-staging.mjs";

function verificationEnv(overrides = {}) {
  return {
    APP_RUNTIME_MODE:"staging",
    STAGING_API_BASE_URL:"http://api.test",
    STAGING_OIDC_ISSUER_URL:"https://identity.example.test/realms/ido",
    STAGING_OIDC_VERIFIER_CLIENT_ID:"ido-staging-verifier",
    STAGING_BUYER_A_EMAIL:"buyer-a@example.test",
    STAGING_BUYER_A_PASSWORD:"buyer-a-secret",
    STAGING_BUYER_B_EMAIL:"buyer-b@example.test",
    STAGING_BUYER_B_PASSWORD:"buyer-b-secret",
    STAGING_MERCHANT_EMAIL:"merchant@example.test",
    STAGING_MERCHANT_PASSWORD:"merchant-secret",
    STAGING_ADMIN_EMAIL:"admin@example.test",
    STAGING_ADMIN_PASSWORD:"admin-secret",
    STAGING_SECRET_ROTATED_AT:new Date().toISOString(),
    ...overrides,
  };
}

function json(status, payload, headers = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers:{ "Content-Type":"application/json",...headers },
  });
}

function accessToken(role){
  const claims={sub:`user-${role}`,account_id:`user-${role}`,realm_access:{roles:role==="admin"?["admin"]:role==="merchant"?["merchant"]:["consumer"]}};
  return `header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`;
}

function readonlyFetch({ contentAvailable = true } = {}) {
  const roleByEmail = {
    "buyer-a@example.test":"buyerA",
    "buyer-b@example.test":"buyerB",
    "ido-verify-buyer-a@staging.invalid":"buyerA",
    "ido-verify-buyer-b@staging.invalid":"buyerB",
    "merchant@example.test":"merchant",
    "admin@example.test":"admin",
  };
  const product = {
    id:"d0000000-0000-4000-8000-000000000012",
    name:"Staging base product",
    base_price:2499,
    shipping_fee:0,
    price_version:"63c4eb1a-f629-4673-9a6d-5898ef93fdc4",
    product_variants:[],
  };
  const accountCenters = Object.fromEntries(["buyerA", "buyerB", "merchant", "admin"].map(role => [role, {
    profile:{ display_name:`Staging ${role}`,bio:null,avatar_url:null,version:1,account_status:"active",updated_at:new Date().toISOString() },
    preferences:{ auto_save_creations:true,publish_public_by_default:false,personalized_recommendations:false,analytics_consent:false,discoverable_profile:false,version:1,updated_at:new Date().toISOString() },
    exports:[],deletion:null,
  }]));
  const addresses = { buyerA:[],buyerB:[] };
  const carts = { buyerA:[],buyerB:[] };
  const cartVersions = { buyerA:"61000000-0000-4000-8000-000000000001",buyerB:"61000000-0000-4000-8000-000000000002" };
  const orders = { buyerA:[],buyerB:[] };
  const contentId = "90000000-0000-4000-8000-000000000001";
  const contentAuthorId = "90000000-0000-4000-8000-000000000002";
  const contentViewers = {
    buyerA:{ liked:false,saved:false,following:false },
    buyerB:{ liked:false,saved:false,following:false },
  };
  const contentComments = [];
  let contentPublished = contentAvailable;
  let contentCreation = contentAvailable ? null : null;
  const receipts = {
    profile:new Map(),preferences:new Map(),addressCreate:new Map(),addressDelete:new Map(),
    cartCreate:new Map(),cartUpdate:new Map(),cartDelete:new Map(),order:new Map(),
    content:new Map(),
  };
  let requestSequence = 0;
  let resourceSequence = 0;
  let timestampSequence = Date.parse("2026-08-27T00:00:00.000Z");
  const resourceId = () => `70000000-0000-4000-8000-${String(++resourceSequence).padStart(12, "0")}`;
  const timestamp = () => new Date(timestampSequence += 1000).toISOString();
  const withRequestId = (status, payload) => json(status, payload, { "X-Request-Id":`request-${++requestSequence}` });
  const mutation = (status, payload, key, replayed) => json(status, payload, {
    "X-Request-Id":`request-${++requestSequence}`,
    "X-Idempotency-Key":key,
    "X-Idempotency-Replayed":String(replayed),
  });
  return vi.fn(async (input, init = {}) => {
    const url = new URL(String(input));
    if (url.hostname === "identity.example.test") {
      const email = new URLSearchParams(String(init.body)).get("username");
      const role = roleByEmail[email];
      return json(200,{access_token:accessToken(role)});
    }
    const authorization = new Headers(init.headers).get("Authorization");
    const role = authorization ? Object.keys(roleByEmail).map(email=>roleByEmail[email]).find(candidate=>authorization===`Bearer ${accessToken(candidate)}`)||"anonymous" : "anonymous";
    const method = init.method || "GET";
    const body = init.body ? JSON.parse(String(init.body)) : null;
    const key = new Headers(init.headers).get("Idempotency-Key");
    const viewer = contentViewers[role] || { liked:false,saved:false,following:false };
    const contentPayload = () => ({
      id:contentId,
      author:{ id:contentAuthorId,name:"Staging creator",avatar_url:null },
      title:"Staging public creation",
      kind:"image",
      media_url:"https://cdn.example.test/staging-content.jpg",
      thumbnail_url:"https://cdn.example.test/staging-content.jpg",
      published_at:"2026-08-27T00:00:00.000Z",
      like_count:12 + Object.values(contentViewers).filter(item => item.liked).length,
      comment_count:contentComments.filter(item => item.presentation_state === "active").length,
      share_count:3,
      viewer_liked:Boolean(viewer.liked),
      viewer_saved:Boolean(viewer.saved),
      viewer_following:Boolean(viewer.following),
    });
    const contentMutation = (status, mutate) => {
      if (!key || body?.idempotency_key !== key) return json(400, { code:"INVALID_IDEMPOTENCY_KEY" });
      const receiptKey = `${method}:${url.pathname}:${key}`;
      const fingerprint = JSON.stringify(body);
      const receipt = receipts.content.get(receiptKey);
      if (receipt && receipt.fingerprint !== fingerprint) return json(409, { code:"CONTENT_INTERACTION_IDEMPOTENCY_CONFLICT" });
      if (receipt) return mutation(receipt.status, structuredClone(receipt.payload), key, true);
      const payload = mutate();
      receipts.content.set(receiptKey, { fingerprint,payload:structuredClone(payload),status });
      return mutation(status, structuredClone(payload), key, false);
    };
    if (url.pathname === "/api/health") return json(200, {
      ok:true,
      runtimeMode:"staging",
      configured:{ postgres:true, doubao:false, openai:false, image:false, identity:true },
      postgres:{ configured:true,reachable:true },
      objectStorage:{ configured:false,provider:"unconfigured" },
      imageProvider:"openai",
      paymentConfigured:false,
      aiRealUserTrafficAllowed:false,
    });
    if (url.pathname === "/api/ai/budget") return json(503, { code:"AI_REAL_USER_TRAFFIC_DISABLED" });
    if (url.pathname === "/api/orders" && role === "anonymous") return json(401, { code:"UNAUTHORIZED" });
    if (url.pathname === "/api/account" && role === "anonymous") return json(401, { code:"UNAUTHORIZED" });
    if (url.pathname === "/api/products") return withRequestId(200, { items:[structuredClone(product)] });
    if (url.pathname === "/api/content/feed" && method === "GET") return withRequestId(200, { items:contentPublished ? [contentPayload()] : [],next_cursor:null });
    if (url.pathname === "/api/creations" && method === "GET" && !contentAvailable) {
      return withRequestId(200, { items:role === "buyerB" && contentCreation ? [structuredClone(contentCreation)] : [] });
    }
    if (url.pathname === "/api/creations" && method === "POST" && !contentAvailable && role === "buyerB") {
      contentCreation = {
        id:contentId,user_id:"user-buyerB",title:body.title,payload:structuredClone(body.payload),
        publication_status:"draft",publication_version:0,
      };
      return withRequestId(201, structuredClone(contentCreation));
    }
    if (url.pathname === `/api/content/publications/${contentId}` && method === "PATCH" && !contentAvailable && role === "buyerB") {
      return contentMutation(200, () => {
        contentPublished = true;
        contentCreation = { ...contentCreation,publication_status:"published",publication_version:1 };
        return structuredClone(contentCreation);
      });
    }
    if (url.pathname === `/api/content/creations/${contentId}/comments` && method === "GET") return withRequestId(200, {
      items:contentComments.map(item => ({ ...structuredClone(item),viewer_can_delete:item.owner_role === role && item.presentation_state === "active" })),
      next_cursor:null,
    });
    if (url.pathname === `/api/content/creations/${contentId}/comments` && method === "POST") return contentMutation(201, () => {
      const comment = {
        id:resourceId(),creation_id:contentId,parent_id:body.parent_id,body:body.body,
        author:{ id:`user-${role}`,name:`Staging ${role}`,avatar_url:null },
        moderation_status:"approved",presentation_state:"active",viewer_can_delete:true,
        created_at:timestamp(),owner_role:role,
      };
      contentComments.unshift(comment);
      return comment;
    });
    if (url.pathname.startsWith("/api/content/comments/") && method === "DELETE") return contentMutation(200, () => {
      const id = decodeURIComponent(url.pathname.slice("/api/content/comments/".length));
      const comment = contentComments.find(item => item.id === id && item.owner_role === role);
      if (!comment) return { id,status:"not_found" };
      comment.body = "";
      comment.presentation_state = "deleted";
      comment.moderation_status = "deleted";
      comment.viewer_can_delete = false;
      return { id,status:"deleted" };
    });
    if (url.pathname === `/api/content/creations/${contentId}` && method === "GET") return withRequestId(200, contentPayload());
    if (url.pathname === `/api/content/creators/${contentAuthorId}/follow` && method === "PUT") return contentMutation(200, () => {
      viewer.following = Boolean(body.active);
      return { creator_id:contentAuthorId,active:viewer.following };
    });
    if (url.pathname === `/api/content/creations/${contentId}/reactions/like` && method === "PUT") return contentMutation(200, () => {
      viewer.liked = Boolean(body.active);
      return { creation_id:contentId,kind:"like",active:viewer.liked };
    });
    if (url.pathname === `/api/content/creations/${contentId}/reactions/save` && method === "PUT") return contentMutation(200, () => {
      viewer.saved = Boolean(body.active);
      return { creation_id:contentId,kind:"save",active:viewer.saved };
    });
    if (url.pathname === "/api/account" && method === "GET") return json(200, structuredClone(accountCenters[role]));
    if (url.pathname === "/api/account/profile" && method === "PATCH") {
      const center = accountCenters[role];
      const { idempotency_key:key,...fingerprintInput } = body;
      const fingerprint = JSON.stringify(fingerprintInput);
      const receipt = receipts.profile.get(key);
      if (receipt && receipt.fingerprint !== fingerprint) return json(409, { code:"ACCOUNT_IDEMPOTENCY_CONFLICT" });
      if (receipt) return withRequestId(200, structuredClone(receipt.payload));
      if (body.expected_version !== center.profile.version) return json(409, { code:"ACCOUNT_PROFILE_VERSION_CONFLICT" });
      center.profile = {
        ...center.profile,
        display_name:body.display_name,
        bio:body.bio,
        avatar_url:body.avatar_url,
        version:center.profile.version + 1,
        updated_at:new Date().toISOString(),
      };
      receipts.profile.set(key, { fingerprint,payload:structuredClone(center.profile) });
      return withRequestId(200, structuredClone(center.profile));
    }
    if (url.pathname === "/api/account/preferences" && method === "PATCH") {
      const center = accountCenters[role];
      const { idempotency_key:key,expected_version:expectedVersion,...values } = body;
      const fingerprint = JSON.stringify({ expected_version:expectedVersion,...values });
      const receipt = receipts.preferences.get(key);
      if (receipt && receipt.fingerprint !== fingerprint) return json(409, { code:"ACCOUNT_IDEMPOTENCY_CONFLICT" });
      if (receipt) return withRequestId(200, structuredClone(receipt.payload));
      if (expectedVersion !== center.preferences.version) return json(409, { code:"ACCOUNT_PREFERENCES_VERSION_CONFLICT" });
      center.preferences = {
        ...center.preferences,
        ...values,
        version:center.preferences.version + 1,
        updated_at:new Date().toISOString(),
      };
      receipts.preferences.set(key, { fingerprint,payload:structuredClone(center.preferences) });
      return withRequestId(200, structuredClone(center.preferences));
    }
    if (url.pathname.startsWith("/api/admin/") && role !== "admin") return json(403, { code:"FORBIDDEN" });
    if (url.pathname === "/api/merchant/orders" && role !== "merchant") return json(403, { code:"FORBIDDEN" });
    if (url.pathname === "/api/addresses" && method === "GET") return withRequestId(200, { items:structuredClone(addresses[role] || []) });
    if (url.pathname === "/api/addresses" && method === "POST") {
      const fingerprint = JSON.stringify(body);
      const receipt = receipts.addressCreate.get(key);
      if (receipt && receipt.fingerprint !== fingerprint) return json(409, { code:"COMMERCE_MUTATION_IDEMPOTENCY_CONFLICT" });
      if (receipt) return mutation(200, structuredClone(receipt.payload), key, true);
      const item = {
        id:resourceId(),user_id:`user-${role}`,recipient:body.recipient,phone:body.phone,province:body.province,
        city:body.city,district:body.district,detail:body.detail,is_default:body.isDefault,created_at:timestamp(),updated_at:timestamp(),
      };
      addresses[role].push(item);
      receipts.addressCreate.set(key, { fingerprint,payload:structuredClone(item) });
      return mutation(201, structuredClone(item), key, false);
    }
    if (url.pathname.startsWith("/api/addresses/") && method === "DELETE") {
      const id = decodeURIComponent(url.pathname.slice("/api/addresses/".length));
      const fingerprint = JSON.stringify({ id,...body });
      const receipt = receipts.addressDelete.get(key);
      if (receipt && receipt.fingerprint !== fingerprint) return json(409, { code:"COMMERCE_MUTATION_IDEMPOTENCY_CONFLICT" });
      if (receipt) return mutation(200, structuredClone(receipt.payload), key, true);
      const index = addresses[role].findIndex(item => item.id === id);
      if (index < 0) return json(404, { code:"ADDRESS_NOT_FOUND" });
      if (addresses[role][index].updated_at !== body.expectedUpdatedAt) return json(409, { code:"ADDRESS_VERSION_CONFLICT" });
      addresses[role].splice(index, 1);
      const payload = { ok:true };
      receipts.addressDelete.set(key, { fingerprint,payload });
      return mutation(200, payload, key, false);
    }
    if (url.pathname === "/api/cart" && method === "GET") return withRequestId(200, { items:structuredClone(carts[role] || []),cart_version:cartVersions[role] });
    if (url.pathname === "/api/cart" && method === "POST") {
      const fingerprint = JSON.stringify(body);
      const receipt = receipts.cartCreate.get(key);
      if (receipt && receipt.fingerprint !== fingerprint) return json(409, { code:"COMMERCE_MUTATION_IDEMPOTENCY_CONFLICT" });
      if (receipt) return mutation(200, structuredClone(receipt.payload), key, true);
      const item = {
        id:resourceId(),user_id:`user-${role}`,product_id:body.productId,variant_id:body.variantId,quantity:body.quantity,
        customization:structuredClone(body.customization),created_at:timestamp(),updated_at:timestamp(),
      };
      carts[role].push(item);
      cartVersions[role]=resourceId();
      receipts.cartCreate.set(key, { fingerprint,payload:structuredClone(item) });
      return mutation(201, structuredClone(item), key, false);
    }
    if (url.pathname.startsWith("/api/cart/") && method === "PATCH") {
      const id = decodeURIComponent(url.pathname.slice("/api/cart/".length));
      const fingerprint = JSON.stringify({ id,...body });
      const receipt = receipts.cartUpdate.get(key);
      if (receipt && receipt.fingerprint !== fingerprint) return json(409, { code:"COMMERCE_MUTATION_IDEMPOTENCY_CONFLICT" });
      if (receipt) return mutation(200, structuredClone(receipt.payload), key, true);
      const current = carts[role].find(item => item.id === id);
      if (!current) return json(404, { code:"CART_ITEM_NOT_FOUND" });
      if (current.updated_at !== body.expectedUpdatedAt) return json(409, { code:"CART_VERSION_CONFLICT" });
      Object.assign(current,{ quantity:body.quantity,customization:structuredClone(body.customization),updated_at:timestamp() });
      cartVersions[role]=resourceId();
      receipts.cartUpdate.set(key, { fingerprint,payload:structuredClone(current) });
      return mutation(200, structuredClone(current), key, false);
    }
    if (url.pathname.startsWith("/api/cart/") && method === "DELETE") {
      const id = decodeURIComponent(url.pathname.slice("/api/cart/".length));
      const fingerprint = JSON.stringify({ id,...body });
      const receipt = receipts.cartDelete.get(key);
      if (receipt && receipt.fingerprint !== fingerprint) return json(409, { code:"COMMERCE_MUTATION_IDEMPOTENCY_CONFLICT" });
      if (receipt) return mutation(200, structuredClone(receipt.payload), key, true);
      const index = carts[role].findIndex(item => item.id === id);
      if (index < 0) return json(404, { code:"CART_ITEM_NOT_FOUND" });
      if (carts[role][index].updated_at !== body.expectedUpdatedAt) return json(409, { code:"CART_VERSION_CONFLICT" });
      carts[role].splice(index, 1);
      cartVersions[role]=resourceId();
      const payload = { ok:true };
      receipts.cartDelete.set(key, { fingerprint,payload });
      return mutation(200, payload, key, false);
    }
    if (url.pathname === "/api/orders/preflight" && method === "POST") {
      const line = body.items[0];
      if (body.expected_cart_version !== cartVersions[role]) return json(409, { code:"CHECKOUT_CART_VERSION_CONFLICT" });
      if (line.expected_price_version !== product.price_version) return json(409, { code:"CHECKOUT_PRICE_CHANGED" });
      const subtotal = product.base_price * line.quantity;
      return withRequestId(200, {
        ready:true,checked_at:timestamp(),cart_version:cartVersions[role],currency:"CNY",subtotal,shipping_fee:0,total:subtotal,
        lines:[{ product_id:product.id,variant_id:null,status:"ready",quantity:line.quantity,unit_price:product.base_price,line_total:subtotal,price_version:product.price_version,shipping_fee:0 }],
      });
    }
    if (url.pathname === "/api/orders" && method === "POST") {
      const fingerprint = JSON.stringify(body);
      const receipt = receipts.order.get(key);
      if (receipt && receipt.fingerprint !== fingerprint) return json(409, { code:"ORDER_IDEMPOTENCY_CONFLICT" });
      if (receipt) return mutation(200, structuredClone(receipt.payload), key, true);
      const line = body.items[0];
      if (body.expected_cart_version !== cartVersions[role]) return json(409, { code:"CHECKOUT_CART_VERSION_CONFLICT" });
      const order = {
        id:resourceId(),user_id:`user-${role}`,order_no:`ORDER-${resourceSequence}`,status:"pending_payment",payment_status:"unpaid",
        subtotal:product.base_price * line.quantity,shipping_fee:0,total:product.base_price * line.quantity,currency:"CNY",note:body.note,
        addresses:structuredClone(addresses[role].find(item => item.id === body.addressId) || null),
        order_items:[{ id:resourceId(),product_id:product.id,variant_id:null,quantity:line.quantity,unit_price:product.base_price,line_total:product.base_price * line.quantity,price_version:product.price_version,customization:structuredClone(line.customization) }],
        order_fulfillments:[],payment_due_at:new Date(Date.now()+30*60*1000).toISOString(),created_at:timestamp(),updated_at:timestamp(),
      };
      orders[role].unshift(order);
      for (let index = carts[role].length - 1;index >= 0;index -= 1) if (carts[role][index].product_id === product.id) carts[role].splice(index, 1);
      cartVersions[role]=resourceId();
      receipts.order.set(key, { fingerprint,payload:structuredClone(order) });
      return mutation(201, structuredClone(order), key, false);
    }
    if (url.pathname === "/api/orders" && method === "GET") return withRequestId(200, { items:structuredClone(orders[role] || []),next_cursor:null });
    if (url.pathname.startsWith("/api/orders/by-idempotency/") && method === "GET") {
      const recoveryKey = decodeURIComponent(url.pathname.slice("/api/orders/by-idempotency/".length));
      const receipt = receipts.order.get(recoveryKey);
      return receipt ? withRequestId(200, structuredClone(receipt.payload)) : json(404, { code:"ORDER_IDEMPOTENCY_NOT_FOUND" });
    }
    if (url.pathname.startsWith("/api/orders/") && method === "GET") {
      const id = decodeURIComponent(url.pathname.slice("/api/orders/".length));
      const order = (orders[role] || []).find(item => item.id === id);
      return order ? withRequestId(200, structuredClone(order)) : json(404, { code:"ORDER_NOT_FOUND" });
    }
    if (url.pathname === "/api/merchant/store") return json(200, { store:{ id:"store-merchant" } });
    if (url.pathname === "/api/merchant/products" || url.pathname === "/api/merchant/orders") return json(200, { items:[] });
    if (url.pathname.startsWith("/api/admin/")) return json(200, { items:[] });
    const ownedEndpoints = new Set(["/api/creations"]);
    if (ownedEndpoints.has(url.pathname)) return json(200, { items:[{ id:`${url.pathname}-${role}`, user_id:`user-${role}` }] });
    if (url.pathname === "/api/favorites") return json(200, { items:[] });
    throw new Error(`Unexpected request: ${url.pathname}`);
  });
}

function writableFetch() {
  const roleByEmail = {
    "buyer-a@example.test":"buyerA",
    "buyer-b@example.test":"buyerB",
    "merchant@example.test":"merchant",
    "admin@example.test":"admin",
  };
  const state = { address:null, creation:null, order:null, favorite:false, stock:5,cartVersion:"62000000-0000-4000-8000-000000000001" };
  return vi.fn(async (input, init = {}) => {
    const url = new URL(String(input));
    const method = init.method || "GET";
    const body = init.body && url.hostname !== "identity.example.test" ? JSON.parse(String(init.body)) : null;
    if (url.hostname === "identity.example.test") {
      const role=roleByEmail[new URLSearchParams(String(init.body)).get("username")];
      return json(200,{access_token:accessToken(role)});
    }
    const authorization=new Headers(init.headers).get("Authorization");
    const role=authorization?Object.keys(roleByEmail).map(email=>roleByEmail[email]).find(candidate=>authorization===`Bearer ${accessToken(candidate)}`)||"anonymous":"anonymous";
    if (url.pathname === "/api/health") return json(200, { ok:true, runtimeMode:"staging", configured:{ postgres:true, doubao:false, openai:false, image:false, identity:true }, postgres:{ configured:true,reachable:true }, objectStorage:{ configured:false,provider:"unconfigured" }, imageProvider:"openai", paymentConfigured:false, aiRealUserTrafficAllowed:false });
    if (url.pathname === "/api/ai/budget") return json(503, { code:"AI_REAL_USER_TRAFFIC_DISABLED" });
    if (url.pathname === "/api/orders" && role === "anonymous") return json(401, { code:"UNAUTHORIZED" });
    if (url.pathname === "/api/account" && role === "anonymous") return json(401, { code:"UNAUTHORIZED" });
    if (url.pathname.startsWith("/api/admin/") && role !== "admin") return json(403, { code:"FORBIDDEN" });
    if (url.pathname === "/api/merchant/orders" && role !== "merchant") return json(403, { code:"FORBIDDEN" });
    if (url.pathname === "/api/merchant/store") return json(200, { store:state.store || null });
    if (url.pathname === "/api/store-application" && method === "GET") return json(200, { store:null });
    if (url.pathname === "/api/store-application" && method === "POST") return json(201, { id:"store-1", owner_id:"user-merchant", status:"pending" });
    if (url.pathname === "/api/admin/store-applications/store-1" && method === "GET") return json(200, { id:"store-1",review_revision:"a".repeat(64) });
    if (url.pathname === "/api/admin/store-applications/store-1" && method === "PATCH") {
      expect(body.expected_revision).toBe("a".repeat(64));
      state.store = { id:"store-1", owner_id:"user-merchant", status:"active" };
      const key=new Headers(init.headers).get("Idempotency-Key");
      return json(200,state.store,{"X-Idempotency-Key":key,"X-Idempotency-Replayed":"false"});
    }
    if (url.pathname === "/api/products" && method === "POST") return json(201, { id:"product-1", store_id:"store-1", ...body });
    if (url.pathname === "/api/merchant/products/product-1/variants" && method === "POST") return json(201, { id:"variant-1", product_id:"product-1", ...body });
    if (url.pathname === "/api/admin/product-reviews/product-1" && method === "PATCH") return json(200, { id:"product-1", store_id:"store-1", name:"Verified", status:"active", base_price:123.45 });
    if (url.pathname === "/api/merchant/products") return json(200, { items:state.store ? [{ id:"product-1" }] : [] });
    if (url.pathname === "/api/merchant/orders") return json(200, { items:[] });
    if (url.pathname === "/api/admin/store-applications" || url.pathname === "/api/admin/product-reviews") return json(200, { items:[] });
    if (url.pathname === "/api/admin/orders") return json(200, { items:state.order ? [state.order] : [] });
    if (url.pathname === "/api/products" && method === "GET") return json(200, { items:[{
      id:"product-1", status:"active", product_variants:[{ id:"variant-1", product_id:"product-1", price:123.45, price_version:"62000000-0000-4000-8000-000000000002", stock:state.stock }],
    }] });
    if (url.pathname === "/api/favorites" && method === "POST") { state.favorite = true; return json(201, { product_id:"product-1" }); }
    if (url.pathname === "/api/cart" && method === "POST") { state.cartVersion="62000000-0000-4000-8000-000000000003";return json(201, { id:"cart-1", user_id:"user-buyerA", product_id:"product-1" }); }
    if (url.pathname === "/api/addresses" && method === "POST") { state.address = { id:"address-1", user_id:"user-buyerA", ...body }; return json(201, state.address); }
    if (url.pathname === "/api/creations" && method === "POST") { state.creation = { id:"creation-1", user_id:"user-buyerA", payload:body.payload }; return json(201, state.creation); }
    if (url.pathname === "/api/orders" && method === "POST") {
      const quantity = body.items[0].quantity;
      if (state.order && quantity !== 1) return json(409, { code:"IDEMPOTENCY_CONFLICT" });
      if (!state.order) {
        state.stock -= 1;
        state.order = { id:"order-1", user_id:"user-buyerA", status:"pending_payment", payment_status:"unpaid", total:123.45 };
      }
      return json(state.order.created ? 200 : 201, state.order);
    }
    const owned = role === "buyerA";
    if (url.pathname === "/api/addresses") return json(200, { items:owned && state.address ? [state.address] : [] });
    if (url.pathname === "/api/creations") return json(200, { items:owned && state.creation ? [state.creation] : [] });
    if (url.pathname === "/api/orders") return json(200, { items:owned && state.order ? [state.order] : [],next_cursor:null });
    if (url.pathname === "/api/cart") return json(200, { items:[],cart_version:state.cartVersion });
    if (url.pathname === "/api/favorites") return json(200, { items:owned && state.favorite ? [{ product_id:"product-1" }] : [] });
    throw new Error(`Unexpected request: ${method} ${url.pathname}`);
  });
}

describe("staging verifier", () => {
  it("requires staging mode and four injected account credentials without requiring a service key", () => {
    const config = stagingConfiguration(verificationEnv());
    expect(config.verifyWrites).toBe(false);
    expect(config.accounts.admin.password).toBe("admin-secret");
    expect(() => stagingConfiguration(verificationEnv({ STAGING_ADMIN_PASSWORD:"" })))
      .toThrow(/STAGING_ADMIN_PASSWORD/);
  });

  it("blocks write verification until backup and migration evidence are provided", () => {
    expect(() => stagingConfiguration(verificationEnv({ STAGING_VERIFY_WRITES:"true" })))
      .toThrow(/STAGING_BACKUP_PATH/);
  });

  it("accepts fresh external backup evidence with an aligned migration audit", () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), "aigc-staging-evidence-"));
    try {
      const backupPath = path.join(directory, "backup.zip");
      const auditPath = path.join(directory, "migration-audit.json");
      writeFileSync(backupPath, "backup");
      const evidenceNow = statSync(backupPath).mtimeMs + 1000;
      writeFileSync(auditPath, JSON.stringify({
        checkedAt:new Date(evidenceNow).toISOString(),
        localHead:"0093_ai_generation_job_state_authority",
        remoteApplied:["0093_ai_generation_job_state_authority"],
        schemaDrift:false,
        drift:[],
      }));
      const config = stagingConfiguration(verificationEnv({
        STAGING_SECRET_ROTATED_AT:new Date(evidenceNow).toISOString(),
        STAGING_BACKUP_PATH:backupPath,
        STAGING_MIGRATION_AUDIT_PATH:auditPath,
        STAGING_VERIFY_WRITES:"true",
      }), evidenceNow);
      expect(config.verifyWrites).toBe(true);
      expect(config.writeEvidence).toEqual({ backupPath, migrationAuditPath:auditPath });
    } finally {
      rmSync(directory, { recursive:true, force:true });
    }
  });

  it("verifies health, authentication, ownership, and role boundaries without logging credentials", async () => {
    const fetchImpl = readonlyFetch();
    const logger = { log:vi.fn() };
    await expect(runStagingVerification({ env:verificationEnv(), fetchImpl, logger }))
      .resolves.toEqual({ accounts:4, accountWriteVerification:false, commerceWriteVerification:false, verificationScope:"full", writeVerification:false });
    const output = logger.log.mock.calls.flat().join("\n");
    expect(output).not.toContain("buyer-a@example.test");
    expect(output).not.toContain("secret");
    expect(output).toContain("PASS account-owned asset isolation");
  });

  it("verifies only two isolated consumers in the mobile scope and forbids writes", async () => {
    const env = verificationEnv({
      STAGING_VERIFY_SCOPE:"consumer-mobile",
      STAGING_MERCHANT_EMAIL:"",
      STAGING_MERCHANT_PASSWORD:"",
      STAGING_ADMIN_EMAIL:"",
      STAGING_ADMIN_PASSWORD:"",
    });
    const fetchImpl = readonlyFetch();
    const logger = { log:vi.fn() };
    await expect(runStagingVerification({ env, fetchImpl, logger }))
      .resolves.toEqual({ accounts:2, accountWriteVerification:false, commerceWriteVerification:false, contentWriteVerification:false, verificationScope:"consumer-mobile", writeVerification:false });
    const output = logger.log.mock.calls.flat().join("\n");
    expect(output).toContain("PASS consumer account centers");
    expect(output).toContain("PASS consumer account-owned asset isolation");
    expect(output).toContain("SKIP account profile/preferences writes");
    expect(output).toContain("SKIP cart/checkout/order writes");
    expect(output).toContain("SKIP other user business writes, share metrics, reports, merchant, administrator, payment, push, and real-user AI");
    expect(fetchImpl.mock.calls.some(([, init]) => String(init?.body || "").includes("merchant@example.test"))).toBe(false);
  });

  it("refuses write verification in the consumer mobile scope", () => {
    expect(() => stagingConfiguration(verificationEnv({
      STAGING_VERIFY_SCOPE:"consumer-mobile",
      STAGING_VERIFY_WRITES:"true",
    }))).toThrow(/STAGING_VERIFY_WRITES must remain false/);
  });

  it("limits account write verification to the two reserved consumers", () => {
    expect(() => stagingConfiguration(verificationEnv({
      STAGING_VERIFY_SCOPE:"consumer-mobile",
      STAGING_VERIFY_ACCOUNT_WRITES:"true",
    }))).toThrow(/reserved buyerA account/);
    expect(() => stagingConfiguration(verificationEnv({
      STAGING_VERIFY_SCOPE:"consumer-mobile",
      STAGING_VERIFY_COMMERCE_WRITES:"true",
    }))).toThrow(/reserved buyerA account/);
    expect(() => stagingConfiguration(verificationEnv({
      STAGING_VERIFY_SCOPE:"consumer-mobile",
      STAGING_VERIFY_CONTENT_WRITES:"true",
    }))).toThrow(/reserved buyerA account/);
  });

  it("refuses the account-only write flag outside the consumer mobile scope", () => {
    expect(() => stagingConfiguration(verificationEnv({
      STAGING_VERIFY_ACCOUNT_WRITES:"true",
    }))).toThrow(/requires STAGING_VERIFY_SCOPE=consumer-mobile/);
    expect(() => stagingConfiguration(verificationEnv({
      STAGING_VERIFY_CONTENT_WRITES:"true",
    }))).toThrow(/requires STAGING_VERIFY_SCOPE=consumer-mobile/);
  });

  it("separates commerce writes from account writes and full-scope verification", () => {
    expect(() => stagingConfiguration(verificationEnv({
      STAGING_VERIFY_COMMERCE_WRITES:"true",
    }))).toThrow(/requires STAGING_VERIFY_SCOPE=consumer-mobile/);
    expect(() => stagingConfiguration(verificationEnv({
      STAGING_VERIFY_SCOPE:"consumer-mobile",
      STAGING_VERIFY_ACCOUNT_WRITES:"true",
      STAGING_VERIFY_COMMERCE_WRITES:"true",
    }))).toThrow(/separately/);
    expect(() => stagingConfiguration(verificationEnv({
      STAGING_VERIFY_SCOPE:"consumer-mobile",
      STAGING_VERIFY_COMMERCE_WRITES:"true",
      STAGING_VERIFY_CONTENT_WRITES:"true",
    }))).toThrow(/separately/);
  });

  it("requires content writes before provisioning a staging content fixture", () => {
    expect(() => stagingConfiguration(verificationEnv({
      STAGING_VERIFY_SCOPE:"consumer-mobile",
      STAGING_PROVISION_CONTENT_FIXTURE:"true",
    }))).toThrow(/requires STAGING_VERIFY_CONTENT_WRITES=true/);
  });

  it("verifies account writes, conflicts, isolation, authoritative reads, and restoration", async () => {
    const env = verificationEnv({
      STAGING_VERIFY_SCOPE:"consumer-mobile",
      STAGING_VERIFY_ACCOUNT_WRITES:"true",
      STAGING_BUYER_A_EMAIL:"ido-verify-buyer-a@staging.invalid",
      STAGING_BUYER_B_EMAIL:"ido-verify-buyer-b@staging.invalid",
      STAGING_MERCHANT_EMAIL:"",
      STAGING_MERCHANT_PASSWORD:"",
      STAGING_ADMIN_EMAIL:"",
      STAGING_ADMIN_PASSWORD:"",
    });
    const logger = { log:vi.fn() };
    await expect(runStagingVerification({ env, fetchImpl:readonlyFetch(), logger }))
      .resolves.toEqual({ accounts:2, accountWriteVerification:true, commerceWriteVerification:false, contentWriteVerification:false, verificationScope:"consumer-mobile", writeVerification:false });
    const output = logger.log.mock.calls.flat().join("\n");
    expect(output).toContain("PASS account profile/preferences writes, idempotency, conflicts, authoritative reads, isolation, and restore");
    expect(output).not.toContain("staging.invalid");
    expect(output).not.toContain("secret");
  });

  it("verifies address and cart receipts, checkout price, one unpaid order, isolation, and cleanup", async () => {
    const env = verificationEnv({
      STAGING_VERIFY_SCOPE:"consumer-mobile",
      STAGING_VERIFY_COMMERCE_WRITES:"true",
      STAGING_BUYER_A_EMAIL:"ido-verify-buyer-a@staging.invalid",
      STAGING_BUYER_B_EMAIL:"ido-verify-buyer-b@staging.invalid",
      STAGING_MERCHANT_EMAIL:"",
      STAGING_MERCHANT_PASSWORD:"",
      STAGING_ADMIN_EMAIL:"",
      STAGING_ADMIN_PASSWORD:"",
    });
    const logger = { log:vi.fn() };
    await expect(runStagingVerification({ env,fetchImpl:readonlyFetch(),logger }))
      .resolves.toEqual({ accounts:2,accountWriteVerification:false,commerceWriteVerification:true,contentWriteVerification:false,verificationScope:"consumer-mobile",writeVerification:false });
    const output = logger.log.mock.calls.flat().join("\n");
    expect(output).toContain("PASS address/cart writes, receipts, conflicts, checkout preflight, pending order, isolation, and cleanup");
    expect(output).not.toContain("staging.invalid");
    expect(output).not.toContain("secret");
  });

  it("verifies content interactions, receipts, conflicts, isolation, authoritative reads, and restoration", async () => {
    const env = verificationEnv({
      STAGING_VERIFY_SCOPE:"consumer-mobile",
      STAGING_VERIFY_CONTENT_WRITES:"true",
      STAGING_BUYER_A_EMAIL:"ido-verify-buyer-a@staging.invalid",
      STAGING_BUYER_B_EMAIL:"ido-verify-buyer-b@staging.invalid",
      STAGING_MERCHANT_EMAIL:"",
      STAGING_MERCHANT_PASSWORD:"",
      STAGING_ADMIN_EMAIL:"",
      STAGING_ADMIN_PASSWORD:"",
    });
    const logger = { log:vi.fn() };
    await expect(runStagingVerification({ env,fetchImpl:readonlyFetch(),logger }))
      .resolves.toEqual({ accounts:2,accountWriteVerification:false,commerceWriteVerification:false,contentWriteVerification:true,verificationScope:"consumer-mobile",writeVerification:false });
    const output = logger.log.mock.calls.flat().join("\n");
    expect(output).toContain("PASS content feed, follow, like, save, comments, receipts, conflicts, authoritative reads, isolation, and restore");
    expect(output).toContain("SKIP other user business writes, share metrics, reports");
    expect(output).not.toContain("staging.invalid");
    expect(output).not.toContain("secret");
  });

  it("provisions one reusable public staging fixture when the content feed is empty", async () => {
    const env = verificationEnv({
      STAGING_VERIFY_SCOPE:"consumer-mobile",
      STAGING_VERIFY_CONTENT_WRITES:"true",
      STAGING_PROVISION_CONTENT_FIXTURE:"true",
      STAGING_BUYER_A_EMAIL:"ido-verify-buyer-a@staging.invalid",
      STAGING_BUYER_B_EMAIL:"ido-verify-buyer-b@staging.invalid",
      STAGING_MERCHANT_EMAIL:"",
      STAGING_MERCHANT_PASSWORD:"",
      STAGING_ADMIN_EMAIL:"",
      STAGING_ADMIN_PASSWORD:"",
    });
    const fetchImpl = readonlyFetch({ contentAvailable:false });
    const logger = { log:vi.fn() };
    await expect(runStagingVerification({ env,fetchImpl,logger })).resolves.toMatchObject({ contentWriteVerification:true });
    await expect(runStagingVerification({ env,fetchImpl,logger })).resolves.toMatchObject({ contentWriteVerification:true });
    const creationWrites = fetchImpl.mock.calls.filter(([input, init]) => new URL(String(input)).pathname === "/api/creations" && init?.method === "POST");
    expect(creationWrites).toHaveLength(1);
    expect(logger.log.mock.calls.flat().join("\n")).not.toContain("staging.invalid");
  });

  it("rejects an old API process that does not report the payment boundary", async () => {
    const fetchImpl = vi.fn(async input => {
      const url = new URL(String(input));
      if (url.pathname === "/api/health") return json(200, {
        ok:true,
        runtimeMode:"staging",
        configured:{ postgres:true, doubao:false, openai:false, image:false, identity:true },
        postgres:{ configured:true,reachable:true },
        objectStorage:{ configured:false,provider:"unconfigured" },
        imageProvider:"openai",
        aiRealUserTrafficAllowed:false,
      });
      throw new Error("Authentication must not run after a failed health gate");
    });
    await expect(runStagingVerification({ env:verificationEnv(), fetchImpl, logger:{ log:vi.fn() } }))
      .rejects.toEqual(expect.any(StagingVerificationError));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("verifies the guarded store, product, account, and pending-order write journey", async () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), "aigc-staging-write-"));
    try {
      const backupPath = path.join(directory, "backup.zip");
      const auditPath = path.join(directory, "migration-audit.json");
      writeFileSync(backupPath, "backup");
      const evidenceNow = statSync(backupPath).mtimeMs + 1000;
      writeFileSync(auditPath, JSON.stringify({
        checkedAt:new Date(evidenceNow).toISOString(),
        localHead:"0093_ai_generation_job_state_authority",
        remoteApplied:["0093_ai_generation_job_state_authority"],
        schemaDrift:false,
        drift:[],
      }));
      const logger = { log:vi.fn() };
      await expect(runStagingVerification({
        env:verificationEnv({
          STAGING_SECRET_ROTATED_AT:new Date(evidenceNow).toISOString(),
          STAGING_BACKUP_PATH:backupPath,
          STAGING_MIGRATION_AUDIT_PATH:auditPath,
          STAGING_VERIFY_WRITES:"true",
        }),
        fetchImpl:writableFetch(),
        logger,
        now:evidenceNow,
      })).resolves.toEqual({ accounts:4, accountWriteVerification:false, commerceWriteVerification:false, verificationScope:"full", writeVerification:true });
      expect(logger.log.mock.calls.flat().join("\n")).toContain("PASS write, idempotency, price, inventory");
    } finally {
      rmSync(directory, { recursive:true, force:true });
    }
  });
});
