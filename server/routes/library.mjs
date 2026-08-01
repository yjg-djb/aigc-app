import crypto from "node:crypto";
import { requestUserId } from "../auth.mjs";
import { configured } from "../config.mjs";
import { normalizeQuantity, pathId, readJsonBody, send } from "../http.mjs";
import { persistRecord, readLocalDb, supabaseRequest, upsertRecord, writeLocalDb } from "../repositories/data.mjs";
import { resolvePurchasableSelection } from "../services/catalog.mjs";
import { getAppliedDesignEvidence } from "../services/design-pipeline.mjs";
import {
  canonicalAssetReference,
  hydrateCreationRecord,
  parsePrivateAssetReference,
} from "../services/asset-storage.mjs";
import {
  buildOwnedCreationQuery,
  findOwnedLocalCreation,
  privateCreationNotFoundError,
  requireCreationResourceId,
} from "../services/creation-access.mjs";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function normalizeAddressInput(body = {}) {
  return {
    recipient:String(body.recipient || "").trim(),
    phone:String(body.phone || "").trim(),
    province:String(body.province || "").trim(),
    city:String(body.city || "").trim(),
    district:String(body.district || "").trim(),
    detail:String(body.detail || "").trim(),
    is_default:Boolean(body.isDefault ?? body.is_default),
  };
}

export function validateAddressInput(input) {
  if (!input.recipient || !input.province || !input.city || !input.district || !input.detail) {
    return "请完整填写收货人、省、市、区和详细地址";
  }
  if (!/^1[3-9]\d{9}$/.test(input.phone)) return "请输入有效的中国大陆手机号";
  if (input.detail.length < 5 || input.detail.length > 100) return "详细地址请输入 5–100 个字符";
  return "";
}

export async function handleLibraryRoutes(req, res, url) {
  if (url.pathname === "/api/creations" && req.method === "POST") {
    const userId = await requestUserId(req);
    const { payload } = await readJsonBody(req);
    const now = new Date().toISOString();
    const sessionId = String(payload?.designSessionId || "");
    const evidence = sessionId
      ? await getAppliedDesignEvidence(sessionId, userId)
      : null;
    const authoritativePayload = evidence
      ? {
          ...payload,
          generationId: evidence.design.generationId,
          designSessionId: evidence.session.id,
          strategyId: evidence.design.strategyId,
          manufacturingValidation: evidence.manufacturingValidation,
          item: {
            ...(payload?.item || {}),
            img: canonicalAssetReference(evidence.design.imageUrl),
          },
        }
      : payload;
    const productId = evidence?.session?.input?.productId
      || authoritativePayload?.item?.remoteId
      || authoritativePayload?.productId
      || null;
    const record = {
      id: UUID_PATTERN.test(sessionId) ? sessionId : crypto.randomUUID(),
      user_id: userId,
      product_id: UUID_PATTERN.test(String(productId || "")) ? productId : null,
      title: authoritativePayload?.item?.title || authoritativePayload?.title || null,
      payload: authoritativePayload || {},
      status: evidence ? "completed" : "draft",
      created_at: now,
      updated_at: now,
    };
    const saved = evidence
      ? await upsertRecord("creation_projects", "creations", record)
      : await persistRecord("creation_projects", "creations", record);
    if (evidence && UUID_PATTERN.test(String(evidence.design.generationId || ""))) {
      const assetReference = canonicalAssetReference(evidence.design.imageUrl);
      const privateAsset = parsePrivateAssetReference(assetReference);
      await upsertRecord("creation_assets", "creationAssets", {
        id: evidence.design.generationId,
        project_id: saved.id,
        asset_type: "product",
        url: assetReference,
        metadata: {
          designSessionId: evidence.session.id,
          generationId: evidence.design.generationId,
          strategyId: evidence.design.strategyId,
          private: Boolean(privateAsset),
          bucket: privateAsset?.bucket || null,
          path: privateAsset?.path || null,
        },
        created_at: evidence.design.createdAt || now,
      });
    }
    return send(res, evidence ? 200 : 201, await hydrateCreationRecord(saved));
  }
  if (url.pathname === "/api/creations" && req.method === "GET") {
    const userId = await requestUserId(req);
    const items = configured.database
      ? await supabaseRequest("creation_projects", { query: `?select=*&user_id=eq.${encodeURIComponent(userId)}&order=created_at.desc&limit=50` })
      : (await readLocalDb()).creations.filter(item => item.user_id === userId);
    return send(res, 200, {
      items: await Promise.all((items || []).map(hydrateCreationRecord)),
    });
  }
  if (url.pathname.startsWith("/api/creations/") && req.method === "GET") {
    const userId = await requestUserId(req);
    const creationId = requireCreationResourceId(pathId(url.pathname, "/api/creations/"));
    let creation;
    if (configured.database) {
      const rows = await supabaseRequest("creation_projects", {
        query: buildOwnedCreationQuery(creationId, userId),
      });
      creation = rows?.[0] ?? null;
    } else {
      const db = await readLocalDb();
      creation = findOwnedLocalCreation(db.creations, creationId, userId);
    }
    if (!creation) throw privateCreationNotFoundError();
    return send(res, 200, await hydrateCreationRecord(creation));
  }
  if (url.pathname === "/api/favorites" && req.method === "GET") {
    const userId = await requestUserId(req);
    const items = configured.database
      ? await supabaseRequest("favorites", { query: `?select=product_id,created_at&user_id=eq.${userId}&order=created_at.desc` })
      : (await readLocalDb()).favorites.filter(item => item.user_id === userId);
    return send(res, 200, { items: items || [] });
  }
  if (url.pathname === "/api/favorites" && req.method === "POST") {
    const userId = await requestUserId(req);
    const { productId } = await readJsonBody(req);
    if (!productId) return send(res, 400, { message: "请选择要收藏的商品" });
    const record = { user_id: userId, product_id: String(productId), created_at: new Date().toISOString() };
    if (configured.database) {
      const rows = await supabaseRequest("favorites", { method: "POST", query: "?on_conflict=user_id,product_id", body: record, prefer: "resolution=merge-duplicates,return=representation" });
      return send(res, 201, rows?.[0] || record);
    }
    const db = await readLocalDb();
    db.favorites = [record, ...db.favorites.filter(item => !(item.user_id === userId && item.product_id === String(productId)))];
    await writeLocalDb(db);
    return send(res, 201, record);
  }
  if (url.pathname.startsWith("/api/favorites/") && req.method === "DELETE") {
    const userId = await requestUserId(req);
    const productId = pathId(url.pathname, "/api/favorites/");
    if (configured.database) {
      await supabaseRequest("favorites", { method: "DELETE", query: `?user_id=eq.${userId}&product_id=eq.${productId}`, prefer: "return=minimal" });
    } else {
      const db = await readLocalDb();
      db.favorites = db.favorites.filter(item => !(item.user_id === userId && item.product_id === productId));
      await writeLocalDb(db);
    }
    return send(res, 200, { ok: true });
  }
  if (url.pathname === "/api/cart" && req.method === "GET") {
    const userId = await requestUserId(req);
    const items = configured.database
      ? await supabaseRequest("cart_items", { query: `?select=*,products(*)&user_id=eq.${userId}&order=updated_at.desc` })
      : (await readLocalDb()).cartItems.filter(item => item.user_id === userId);
    return send(res, 200, { items: items || [] });
  }
  if (url.pathname === "/api/cart" && req.method === "POST") {
    const userId = await requestUserId(req);
    const body = await readJsonBody(req);
    if (!body.productId) return send(res, 400, { message: "请选择要加入购物车的商品" });
    const quantity = normalizeQuantity(body.quantity);
    const now = new Date().toISOString();
    const record = {
      id: crypto.randomUUID(), user_id: userId, product_id: String(body.productId), variant_id: body.variantId || null,
      quantity, customization: body.customization || {}, created_at: now, updated_at: now,
    };
    if (configured.database) {
      await resolvePurchasableSelection(record.product_id, record.variant_id, quantity);
      const variantFilter = record.variant_id ? `&variant_id=eq.${encodeURIComponent(record.variant_id)}` : "&variant_id=is.null";
      const existing = await supabaseRequest("cart_items", { query: `?select=*&user_id=eq.${encodeURIComponent(userId)}&product_id=eq.${encodeURIComponent(record.product_id)}${variantFilter}&limit=1` });
      if (existing?.[0]) {
        const rows = await supabaseRequest("cart_items", { method: "PATCH", query: `?id=eq.${encodeURIComponent(existing[0].id)}&user_id=eq.${encodeURIComponent(userId)}`, body: { quantity, customization:record.customization, updated_at:now }, prefer: "return=representation" });
        return send(res, 200, rows?.[0] || { ...existing[0], quantity, customization:record.customization, updated_at:now });
      }
      const rows = await supabaseRequest("cart_items", { method: "POST", body: record });
      return send(res, 201, rows?.[0] || record);
    }
    const db = await readLocalDb();
    const product = db.products.find(item => String(item.id) === record.product_id && item.status === "active");
    if (!product) throw Object.assign(new Error("商品不存在或已下架"), { statusCode: 400 });
    const variants = db.productVariants.filter(item => String(item.product_id) === record.product_id);
    if (variants.length && !record.variant_id) throw Object.assign(new Error("请选择商品规格"), { statusCode: 400 });
    const variant = record.variant_id ? variants.find(item => String(item.id) === String(record.variant_id)) : null;
    if (record.variant_id && !variant) throw Object.assign(new Error("商品规格不存在或已失效"), { statusCode: 400 });
    if (variant && Number(variant.stock) < quantity) throw Object.assign(new Error("当前规格库存不足"), { statusCode: 409 });
    const existingIndex = db.cartItems.findIndex(item => item.user_id === userId && item.product_id === record.product_id && (item.variant_id || null) === record.variant_id);
    if (existingIndex >= 0) db.cartItems[existingIndex] = { ...db.cartItems[existingIndex], quantity, customization:record.customization, updated_at:now };
    else db.cartItems.unshift(record);
    await writeLocalDb(db);
    return send(res, existingIndex >= 0 ? 200 : 201, existingIndex >= 0 ? db.cartItems[existingIndex] : record);
  }
  if (url.pathname.startsWith("/api/cart/product/") && req.method === "DELETE") {
    const userId = await requestUserId(req);
    const productId = pathId(url.pathname, "/api/cart/product/");
    if (configured.database) {
      await supabaseRequest("cart_items", { method: "DELETE", query: `?product_id=eq.${productId}&user_id=eq.${userId}`, prefer: "return=minimal" });
    } else {
      const db = await readLocalDb();
      db.cartItems = db.cartItems.filter(item => !(item.product_id === productId && item.user_id === userId));
      await writeLocalDb(db);
    }
    return send(res, 200, { ok: true });
  }
  if (url.pathname.startsWith("/api/cart/") && ["PATCH", "DELETE"].includes(req.method)) {
    const userId = await requestUserId(req);
    const itemId = pathId(url.pathname, "/api/cart/");
    if (req.method === "DELETE") {
      if (configured.database) await supabaseRequest("cart_items", { method: "DELETE", query: `?id=eq.${itemId}&user_id=eq.${userId}`, prefer: "return=minimal" });
      else {
        const db = await readLocalDb();
        db.cartItems = db.cartItems.filter(item => !(item.id === itemId && item.user_id === userId));
        await writeLocalDb(db);
      }
      return send(res, 200, { ok: true });
    }
    const body = await readJsonBody(req);
    const quantity = normalizeQuantity(body.quantity);
    const patch = { quantity, customization: body.customization || {}, updated_at: new Date().toISOString() };
    if (configured.database) {
      const current = await supabaseRequest("cart_items", { query: `?select=id,product_id,variant_id&id=eq.${encodeURIComponent(itemId)}&user_id=eq.${encodeURIComponent(userId)}&limit=1` });
      if (!current?.[0]) throw Object.assign(new Error("购物车商品不存在"), { statusCode: 404 });
      await resolvePurchasableSelection(current[0].product_id, current[0].variant_id, quantity);
      const rows = await supabaseRequest("cart_items", { method: "PATCH", query: `?id=eq.${itemId}&user_id=eq.${userId}`, body: patch, prefer: "return=representation" });
      return send(res, 200, rows?.[0] || patch);
    }
    const db = await readLocalDb();
    const index = db.cartItems.findIndex(item => item.id === itemId && item.user_id === userId);
    if (index < 0) return send(res, 404, { message: "购物车商品不存在" });
    const current = db.cartItems[index];
    const product = db.products.find(item => String(item.id) === String(current.product_id) && item.status === "active");
    if (!product) throw Object.assign(new Error("商品不存在或已下架"), { statusCode: 400 });
    const variants = db.productVariants.filter(item => String(item.product_id) === String(current.product_id));
    const variant = current.variant_id ? variants.find(item => String(item.id) === String(current.variant_id)) : null;
    if (variants.length && !variant) throw Object.assign(new Error("商品规格不存在或已失效"), { statusCode: 400 });
    if (variant && Number(variant.stock) < quantity) throw Object.assign(new Error("当前规格库存不足"), { statusCode: 409 });
    db.cartItems[index] = { ...db.cartItems[index], ...patch };
    await writeLocalDb(db);
    return send(res, 200, db.cartItems[index]);
  }
  if (url.pathname === "/api/addresses" && req.method === "GET") {
    const userId = await requestUserId(req);
    const items = configured.database
      ? await supabaseRequest("addresses", { query: `?select=*&user_id=eq.${userId}&order=is_default.desc,updated_at.desc` })
      : (await readLocalDb()).addresses.filter(item => item.user_id === userId);
    return send(res, 200, { items: items || [] });
  }
  if (url.pathname === "/api/addresses" && req.method === "POST") {
    const userId = await requestUserId(req);
    const body = await readJsonBody(req);
    const input = normalizeAddressInput(body);
    const validationError = validateAddressInput(input);
    if (validationError) return send(res, 400, { message:validationError });
    const now = new Date().toISOString();
    const record = { id:crypto.randomUUID(), user_id:userId, ...input, created_at:now, updated_at:now };
    if (configured.database) {
      if (record.is_default) {
        await supabaseRequest("addresses", { method: "PATCH", query: `?user_id=eq.${userId}&is_default=eq.true`, body: { is_default:false, updated_at:now }, prefer: "return=minimal" });
      }
      const rows = await supabaseRequest("addresses", { method: "POST", body: record });
      return send(res, 201, rows?.[0] || record);
    }
    const db = await readLocalDb();
    if (record.is_default) db.addresses = db.addresses.map(item => item.user_id === userId ? { ...item, is_default: false } : item);
    db.addresses.unshift(record);
    await writeLocalDb(db);
    return send(res, 201, record);
  }
  const addressMatch = url.pathname.match(/^\/api\/addresses\/([^/]+)$/);
  if (addressMatch && ["PATCH", "DELETE"].includes(req.method)) {
    const userId = await requestUserId(req);
    const addressId = decodeURIComponent(addressMatch[1]);
    if (req.method === "DELETE") {
      if (configured.database) {
        const rows = await supabaseRequest("addresses", {
          method:"DELETE",
          query:`?id=eq.${encodeURIComponent(addressId)}&user_id=eq.${userId}`,
          prefer:"return=representation",
        });
        if (!rows?.length) return send(res, 404, { message:"收货地址不存在" });
        return send(res, 200, { ok:true });
      }
      const db = await readLocalDb();
      const index = db.addresses.findIndex(item => item.id === addressId && item.user_id === userId);
      if (index < 0) return send(res, 404, { message:"收货地址不存在" });
      db.addresses.splice(index, 1);
      await writeLocalDb(db);
      return send(res, 200, { ok:true });
    }

    const body = await readJsonBody(req);
    const input = normalizeAddressInput(body);
    const validationError = validateAddressInput(input);
    if (validationError) return send(res, 400, { message:validationError });
    const now = new Date().toISOString();
    if (configured.database) {
      if (input.is_default) {
        await supabaseRequest("addresses", {
          method:"PATCH",
          query:`?user_id=eq.${userId}&is_default=eq.true&id=neq.${encodeURIComponent(addressId)}`,
          body:{ is_default:false, updated_at:now },
          prefer:"return=minimal",
        });
      }
      const rows = await supabaseRequest("addresses", {
        method:"PATCH",
        query:`?id=eq.${encodeURIComponent(addressId)}&user_id=eq.${userId}`,
        body:{ ...input, updated_at:now },
        prefer:"return=representation",
      });
      if (!rows?.length) return send(res, 404, { message:"收货地址不存在" });
      return send(res, 200, rows[0]);
    }
    const db = await readLocalDb();
    const index = db.addresses.findIndex(item => item.id === addressId && item.user_id === userId);
    if (index < 0) return send(res, 404, { message:"收货地址不存在" });
    if (input.is_default) {
      db.addresses = db.addresses.map(item => item.user_id === userId
        ? { ...item, is_default:false }
        : item);
    }
    db.addresses[index] = { ...db.addresses[index], ...input, updated_at:now };
    await writeLocalDb(db);
    return send(res, 200, db.addresses[index]);
  }
  return false;
}
