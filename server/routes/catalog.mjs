import crypto from "node:crypto";
import { requestUserId, requirePlatformAdmin, requireStoreManager } from "../auth.mjs";
import { configured } from "../config.mjs";
import { pathId, readJsonBody, send } from "../http.mjs";
import { readLocalDb, supabaseRequest, writeLocalDb, writeLocalProducts } from "../repositories/data.mjs";
import {
  assertManagedProduct,
  assertProductPublishReady,
  makeStoreSlug,
  normalizeProduct,
  normalizeProductPatch,
  normalizeProductVariant,
  normalizeStoreApplication,
  PRODUCT_REVIEWED_FIELDS,
} from "../services/catalog.mjs";
import { storeProductImage } from "../services/generation.mjs";
import {
  getManufacturingProfile,
  saveManufacturingProfile,
} from "../services/manufacturing-profiles.mjs";
import {
  deactivateProductTemplate,
  getProductTemplate,
  reconcileProductTemplatesForProfile,
  saveProductTemplate,
} from "../services/product-templates.mjs";

export async function handleCatalogRoutes(req, res, url) {
  if (url.pathname === "/api/store-application" && req.method === "GET") {
    const userId = await requestUserId(req);
    const items = configured.database
      ? await supabaseRequest("stores", { query: `?select=*&owner_id=eq.${encodeURIComponent(userId)}&order=created_at.desc&limit=1` })
      : (await readLocalDb()).stores.filter(item => item.owner_id === userId).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 1);
    return send(res, 200, { store: items?.[0] || null });
  }
  if (url.pathname === "/api/store-application" && req.method === "POST") {
    const userId = await requestUserId(req);
    const application = normalizeStoreApplication(await readJsonBody(req));
    const existingItems = configured.database
      ? await supabaseRequest("stores", { query: `?select=*&owner_id=eq.${encodeURIComponent(userId)}&order=created_at.desc&limit=1` })
      : (await readLocalDb()).stores.filter(item => item.owner_id === userId).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 1);
    const existing = existingItems?.[0];
    if (existing?.status === "active") throw Object.assign(new Error("当前账号已经开通店铺"), { statusCode: 409 });
    if (existing?.status === "pending") throw Object.assign(new Error("店铺申请正在审核中，请勿重复提交"), { statusCode: 409 });
    if (existing?.status === "disabled") throw Object.assign(new Error("该店铺已被停用，请联系平台客服处理"), { statusCode: 403 });
    if (configured.database) {
      if (existing) {
        const rows = await supabaseRequest("stores", { method: "PATCH", query: `?id=eq.${encodeURIComponent(existing.id)}&owner_id=eq.${encodeURIComponent(userId)}`, body: application, prefer: "return=representation" });
        return send(res, 200, rows?.[0] || { ...existing, ...application });
      }
      const record = { id:crypto.randomUUID(), owner_id:userId, slug:makeStoreSlug(), ...application, created_at:new Date().toISOString() };
      const rows = await supabaseRequest("stores", { method: "POST", body: record, prefer: "return=representation" });
      return send(res, 201, rows?.[0] || record);
    }
    const db = await readLocalDb();
    if (existing) {
      const index = db.stores.findIndex(item => item.id === existing.id && item.owner_id === userId);
      db.stores[index] = { ...db.stores[index], ...application };
      await writeLocalDb(db);
      return send(res, 200, db.stores[index]);
    }
    const record = { id:crypto.randomUUID(), owner_id:userId, slug:makeStoreSlug(), ...application, created_at:new Date().toISOString() };
    db.stores.unshift(record);
    await writeLocalDb(db);
    return send(res, 201, record);
  }
  if (url.pathname === "/api/admin/store-applications" && req.method === "GET") {
    await requirePlatformAdmin(req);
    const status = url.searchParams.get("status");
    const statusQuery = ["pending", "active", "rejected", "disabled"].includes(status || "") ? `&status=eq.${status}` : "";
    const items = configured.database
      ? await supabaseRequest("stores", { query: `?select=*${statusQuery}&order=submitted_at.desc.nullslast,created_at.desc&limit=200` })
      : (await readLocalDb()).stores.filter(item => !status || item.status === status);
    return send(res, 200, { items: items || [] });
  }
  if (url.pathname.startsWith("/api/admin/store-applications/") && req.method === "PATCH") {
    const admin = await requirePlatformAdmin(req);
    const storeId = pathId(url.pathname, "/api/admin/store-applications/");
    const body = await readJsonBody(req);
    if (!["approve", "reject"].includes(body.decision)) throw Object.assign(new Error("审核决定不正确"), { statusCode: 400 });
    const reason = String(body.reason || "").trim();
    if (body.decision === "reject" && reason.length < 4) throw Object.assign(new Error("驳回时请填写明确原因"), { statusCode: 400 });
    const currentItems = configured.database
      ? await supabaseRequest("stores", { query: `?select=*&id=eq.${encodeURIComponent(storeId)}&limit=1` })
      : (await readLocalDb()).stores.filter(item => item.id === storeId).slice(0, 1);
    const current = currentItems?.[0];
    if (!current) throw Object.assign(new Error("店铺申请不存在"), { statusCode: 404 });
    if (current.status !== "pending") throw Object.assign(new Error("只有待审核申请可以处理"), { statusCode: 409 });
    const approved = body.decision === "approve";
    const patch = {
      status: approved ? "active" : "rejected",
      rejection_reason: approved ? null : reason,
      reviewed_at: new Date().toISOString(),
      reviewed_by: admin.id,
      updated_at: new Date().toISOString(),
    };
    let updated;
    if (configured.database) {
      const rows = await supabaseRequest("stores", { method: "PATCH", query: `?id=eq.${encodeURIComponent(storeId)}&status=eq.pending`, body: patch, prefer: "return=representation" });
      if (!rows?.[0]) throw Object.assign(new Error("申请状态已变化，请刷新后重试"), { statusCode: 409 });
      updated = rows[0];
      if (current.owner_id) {
        await supabaseRequest("notifications", { method: "POST", body: {
          id: crypto.randomUUID(),
          user_id: current.owner_id,
          type: "store_review",
          title: approved ? "店铺申请已通过" : "店铺申请需要修改",
          body: approved ? `${current.name} 已开通，可以开始管理商品。` : reason,
          data: { store_id:current.id, decision:body.decision },
          is_read: false,
          created_at: new Date().toISOString(),
        }, prefer: "return=minimal" });
      }
    } else {
      const db = await readLocalDb();
      const index = db.stores.findIndex(item => item.id === storeId && item.status === "pending");
      if (index < 0) throw Object.assign(new Error("申请状态已变化，请刷新后重试"), { statusCode: 409 });
      db.stores[index] = { ...db.stores[index], ...patch };
      updated = db.stores[index];
      if (current.owner_id) db.notifications.unshift({ id:crypto.randomUUID(), user_id:current.owner_id, type:"store_review", title:approved ? "店铺申请已通过" : "店铺申请需要修改", body:approved ? `${current.name} 已开通，可以开始管理商品。` : reason, data:{ store_id:current.id, decision:body.decision }, is_read:false, created_at:new Date().toISOString() });
      await writeLocalDb(db);
    }
    return send(res, 200, updated);
  }
  if (url.pathname === "/api/admin/product-reviews" && req.method === "GET") {
    await requirePlatformAdmin(req);
    const status = url.searchParams.get("status") || "pending_review";
    if (!["pending_review", "active", "rejected"].includes(status)) {
      throw Object.assign(new Error("商品审核状态不正确"), { statusCode: 400 });
    }
    let items;
    if (configured.database) {
      items = await supabaseRequest("products", {
        query: `?select=*,stores(id,name,store_type,status,owner_id)&status=eq.${encodeURIComponent(status)}&order=submitted_at.desc.nullslast,updated_at.desc&limit=200`,
      });
    } else {
      const db = await readLocalDb();
      items = db.products
        .filter(item => item.status === status)
        .map(item => ({ ...item, stores: db.stores.find(store => store.id === item.store_id) || null }))
        .sort((a, b) => String(b.submitted_at || b.updated_at || "").localeCompare(String(a.submitted_at || a.updated_at || "")));
    }
    return send(res, 200, { items: items || [] });
  }
  if (url.pathname.startsWith("/api/admin/product-reviews/") && req.method === "PATCH") {
    const admin = await requirePlatformAdmin(req);
    const productId = pathId(url.pathname, "/api/admin/product-reviews/");
    const body = await readJsonBody(req);
    if (!["approve", "reject"].includes(body.decision)) throw Object.assign(new Error("审核决定不正确"), { statusCode: 400 });
    const reason = String(body.reason || "").trim();
    if (body.decision === "reject" && reason.length < 4) throw Object.assign(new Error("驳回时请填写明确原因"), { statusCode: 400 });
    const currentItems = configured.database
      ? await supabaseRequest("products", { query: `?select=*,stores(id,name,status,owner_id)&id=eq.${encodeURIComponent(productId)}&limit=1` })
      : (() => null)();
    let current = currentItems?.[0];
    let localDb = null;
    if (!configured.database) {
      localDb = await readLocalDb();
      const product = localDb.products.find(item => item.id === productId);
      current = product ? { ...product, stores: localDb.stores.find(store => store.id === product.store_id) || null } : null;
    }
    if (!current) throw Object.assign(new Error("商品不存在"), { statusCode: 404 });
    if (current.status !== "pending_review") throw Object.assign(new Error("只有待审核商品可以处理"), { statusCode: 409 });
    if (current.stores?.status !== "active") throw Object.assign(new Error("商品所属店铺不是正常营业状态"), { statusCode: 409 });
    if (body.decision === "approve") assertProductPublishReady(current);
    const approved = body.decision === "approve";
    const patch = {
      status: approved ? "active" : "rejected",
      reviewed_at: new Date().toISOString(),
      reviewed_by: admin.id,
      review_reason: approved ? (reason || null) : reason,
      updated_at: new Date().toISOString(),
    };
    let updated;
    if (configured.database) {
      const rows = await supabaseRequest("products", {
        method: "PATCH",
        query: `?id=eq.${encodeURIComponent(productId)}&status=eq.pending_review`,
        body: patch,
        prefer: "return=representation",
      });
      if (!rows?.[0]) throw Object.assign(new Error("商品状态已变化，请刷新后重试"), { statusCode: 409 });
      updated = rows[0];
      if (current.stores?.owner_id) {
        await supabaseRequest("notifications", { method: "POST", body: {
          id: crypto.randomUUID(),
          user_id: current.stores.owner_id,
          type: "product_review",
          title: approved ? "商品审核已通过" : "商品审核需要修改",
          body: approved ? `《${current.name}》已上架到市场。` : reason,
          data: { product_id:current.id, decision:body.decision },
          is_read: false,
          created_at: new Date().toISOString(),
        }, prefer: "return=minimal" });
      }
    } else {
      const index = localDb.products.findIndex(item => item.id === productId && item.status === "pending_review");
      if (index < 0) throw Object.assign(new Error("商品状态已变化，请刷新后重试"), { statusCode: 409 });
      localDb.products[index] = { ...localDb.products[index], ...patch };
      updated = localDb.products[index];
      if (current.stores?.owner_id) localDb.notifications.unshift({ id:crypto.randomUUID(), user_id:current.stores.owner_id, type:"product_review", title:approved ? "商品审核已通过" : "商品审核需要修改", body:approved ? `《${current.name}》已上架到市场。` : reason, data:{ product_id:current.id, decision:body.decision }, is_read:false, created_at:new Date().toISOString() });
      await writeLocalDb(localDb);
    }
    return send(res, 200, updated);
  }
  if (url.pathname === "/api/products" && req.method === "GET") {
    let items;
    if (configured.database) {
      items = await supabaseRequest("products", { query: "?select=*,product_variants(*),stores!inner(status)&status=eq.active&stores.status=eq.active&order=created_at.desc" });
    } else {
      const db = await readLocalDb();
      const activeStoreIds = new Set(db.stores.filter(store => store.status === "active").map(store => store.id));
      items = db.products.filter(product => product.status === "active" && (!product.store_id || activeStoreIds.has(product.store_id))).map(product => ({
        ...product,
        product_variants: db.productVariants.filter(variant => variant.product_id === product.id),
      }));
    }
    return send(res, 200, { items: items || [] });
  }
  if (url.pathname === "/api/merchant/store" && req.method === "GET") {
    const { store } = await requireStoreManager(req);
    return send(res, 200, { store });
  }
  if (url.pathname === "/api/merchant/manufacturing-profile" && req.method === "GET") {
    const { store } = await requireStoreManager(req);
    return send(res, 200, { profile: await getManufacturingProfile(store.id) });
  }
  if (url.pathname === "/api/merchant/manufacturing-profile" && req.method === "PUT") {
    const { store } = await requireStoreManager(req);
    const profile = await saveManufacturingProfile(await readJsonBody(req), store.id);
    return send(
      res,
      200,
      {
        profile,
        templatesDeactivated: await reconcileProductTemplatesForProfile(store.id, profile),
      },
    );
  }
  if (url.pathname === "/api/merchant/products" && req.method === "GET") {
    const { store } = await requireStoreManager(req);
    const items = configured.database
      ? await supabaseRequest("products", { query: `?select=*&store_id=eq.${encodeURIComponent(store.id)}&order=updated_at.desc` })
      : (await readLocalDb()).products.filter(item => item.store_id === store.id);
    return send(res, 200, { items: items || [] });
  }
  const merchantTemplateRoute = url.pathname.match(/^\/api\/merchant\/products\/([^/]+)\/template$/);
  if (merchantTemplateRoute && (req.method === "GET" || req.method === "PUT")) {
    const { store } = await requireStoreManager(req);
    const productId = decodeURIComponent(merchantTemplateRoute[1]);
    const product = await assertManagedProduct(productId, store.id);
    if (req.method === "GET") {
      return send(res, 200, {
        product,
        template: await getProductTemplate(productId, store.id),
        manufacturingProfile: await getManufacturingProfile(store.id),
      });
    }
    return send(res, 200, {
      product,
      template: await saveProductTemplate(await readJsonBody(req), product, store.id),
    });
  }
  const merchantVariantRoute = url.pathname.match(/^\/api\/merchant\/products\/([^/]+)\/variants(?:\/([^/]+))?$/);
  if (merchantVariantRoute) {
    const { store } = await requireStoreManager(req);
    const productId = decodeURIComponent(merchantVariantRoute[1]);
    const variantId = merchantVariantRoute[2] ? decodeURIComponent(merchantVariantRoute[2]) : "";
    await assertManagedProduct(productId, store.id);
  
    if (req.method === "GET" && !variantId) {
      const items = configured.database
        ? await supabaseRequest("product_variants", { query: `?select=*&product_id=eq.${encodeURIComponent(productId)}&order=created_at.asc` })
        : (await readLocalDb()).productVariants.filter(item => item.product_id === productId);
      return send(res, 200, { items: items || [] });
    }
  
    if (req.method === "POST" && !variantId) {
      const record = {
        id: crypto.randomUUID(),
        ...normalizeProductVariant(await readJsonBody(req), productId),
        created_at: new Date().toISOString(),
      };
      if (configured.database) {
        const rows = await supabaseRequest("product_variants", { method: "POST", body: record, prefer: "return=representation" });
        return send(res, 201, rows?.[0] ?? record);
      }
      const db = await readLocalDb();
      db.productVariants.push(record);
      await writeLocalDb(db);
      return send(res, 201, record);
    }
  
    if (req.method === "PATCH" && variantId) {
      const patch = normalizeProductVariant(await readJsonBody(req), productId);
      if (configured.database) {
        const rows = await supabaseRequest("product_variants", {
          method: "PATCH",
          query: `?id=eq.${encodeURIComponent(variantId)}&product_id=eq.${encodeURIComponent(productId)}`,
          body: patch,
          prefer: "return=representation",
        });
        if (!rows?.[0]) throw Object.assign(new Error("商品规格不存在"), { statusCode: 404 });
        return send(res, 200, rows[0]);
      }
      const db = await readLocalDb();
      const index = db.productVariants.findIndex(item => item.id === variantId && item.product_id === productId);
      if (index < 0) throw Object.assign(new Error("商品规格不存在"), { statusCode: 404 });
      db.productVariants[index] = { ...db.productVariants[index], ...patch };
      await writeLocalDb(db);
      return send(res, 200, db.productVariants[index]);
    }
  
    if (req.method === "DELETE" && variantId) {
      if (configured.database) {
        const rows = await supabaseRequest("product_variants", {
          method: "DELETE",
          query: `?id=eq.${encodeURIComponent(variantId)}&product_id=eq.${encodeURIComponent(productId)}`,
          prefer: "return=representation",
        });
        if (!rows?.[0]) throw Object.assign(new Error("商品规格不存在"), { statusCode: 404 });
      } else {
        const db = await readLocalDb();
        const index = db.productVariants.findIndex(item => item.id === variantId && item.product_id === productId);
        if (index < 0) throw Object.assign(new Error("商品规格不存在"), { statusCode: 404 });
        db.productVariants.splice(index, 1);
        await writeLocalDb(db);
      }
      return send(res, 200, { id: variantId });
    }
    return send(res, 405, { message: "规格接口不支持当前操作" });
  }
  if (url.pathname.startsWith("/api/merchant/products/") && req.method === "PATCH") {
    const { store } = await requireStoreManager(req);
    const productId = pathId(url.pathname, "/api/merchant/products/");
    const currentProduct = await assertManagedProduct(productId, store.id);
    const body = await readJsonBody(req);
    const patch = normalizeProductPatch(body, store);
    const nextProduct = { ...currentProduct, ...patch };
    const contentChanged = Object.keys(body).some(key => PRODUCT_REVIEWED_FIELDS.has(key));
    if (currentProduct.status === "pending_review" && contentChanged && nextProduct.status === "pending_review") {
      throw Object.assign(new Error("待审核商品不能直接修改，请先撤回为草稿"), { statusCode: 409 });
    }
    if (currentProduct.status === "active" && contentChanged && nextProduct.status === "active") {
      throw Object.assign(new Error("已上架商品修改后必须重新提交审核"), { statusCode: 409 });
    }
    if (nextProduct.status === "pending_review") {
      assertProductPublishReady(nextProduct);
      patch.submitted_at = new Date().toISOString();
      patch.reviewed_at = null;
      patch.reviewed_by = null;
      patch.review_reason = null;
    } else if (patch.status === "draft" || patch.status === "archived") {
      patch.submitted_at = null;
      patch.reviewed_at = null;
      patch.reviewed_by = null;
      patch.review_reason = null;
    }
    if (patch.status && patch.status !== "active") {
      await deactivateProductTemplate(
        productId,
        store.id,
        patch.status === "archived" ? "archived" : "draft",
      );
    }
    if (configured.database) {
      const rows = await supabaseRequest("products", {
        method: "PATCH",
        query: `?id=eq.${encodeURIComponent(productId)}&store_id=eq.${encodeURIComponent(store.id)}`,
        body: patch,
        prefer: "return=representation",
      });
      if (!rows?.[0]) throw Object.assign(new Error("商品不存在或不属于当前店铺"), { statusCode: 404 });
      return send(res, 200, rows[0]);
    }
    const db = await readLocalDb();
    const index = db.products.findIndex(item => item.id === productId && item.store_id === store.id);
    if (index < 0) throw Object.assign(new Error("商品不存在或不属于当前店铺"), { statusCode: 404 });
    db.products[index] = { ...db.products[index], ...patch };
    await writeLocalDb(db);
    return send(res, 200, db.products[index]);
  }
  if (url.pathname === "/api/products/assets" && req.method === "POST") {
    const { store } = await requireStoreManager(req);
    return send(res, 201, await storeProductImage(await readJsonBody(req, 9 * 1024 * 1024), store.id));
  }
  if (url.pathname === "/api/products" && req.method === "POST") {
    const { store } = await requireStoreManager(req);
    const record = normalizeProduct(await readJsonBody(req), store);
    if (configured.database) {
      const rows = await supabaseRequest("products", { method: "POST", body: record, prefer: "return=representation" });
      return send(res, 201, rows?.[0] ?? record);
    }
    await writeLocalProducts([record]);
    return send(res, 201, record);
  }
  if (url.pathname === "/api/products/import" && req.method === "POST") {
    const { store } = await requireStoreManager(req);
    const body = await readJsonBody(req);
    if (!Array.isArray(body.items) || body.items.length === 0) return send(res, 400, { message: "没有可导入的商品" });
    if (body.items.length > 200) return send(res, 400, { message: "单次最多导入 200 个商品" });
    const records = body.items.map(item => normalizeProduct(item, store));
    const items = configured.database
      ? await supabaseRequest("products", { method: "POST", body: records, prefer: "return=representation" })
      : await writeLocalProducts(records);
    return send(res, 201, { items: items || records, count: records.length });
  }
  return false;
}
