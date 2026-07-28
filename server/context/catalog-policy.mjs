export const PRODUCT_REVIEWED_FIELDS = new Set([
  "sku", "name", "category", "resource_type", "description", "cover_url", "gallery",
  "base_price", "price", "currency", "customizable", "customization_schema", "metadata",
]);

const MERCHANT_PRODUCT_STATUSES = new Set(["draft", "pending_review", "archived"]);

export function productPublishIssues(product = {}) {
  const issues = [];
  const price = Number(product.base_price ?? product.price ?? 0);
  if (!String(product.name || "").trim()) issues.push("商品名称");
  if (!String(product.category || "").trim()) issues.push("商品分类");
  if (!Number.isFinite(price) || price <= 0) issues.push("大于 0 的商品价格");
  if (!String(product.cover_url || "").trim()) issues.push("商品主图");
  return issues;
}

export function assertProductPublishReady(product = {}) {
  const issues = productPublishIssues(product);
  if (issues.length) {
    throw Object.assign(new Error(`商品暂不能提交审核，请补充：${issues.join("、")}`), { statusCode:400 });
  }
}

function productName(input) {
  const name = String(input || "").trim();
  if (!name) throw Object.assign(new Error("商品名称不能为空"), { statusCode:400 });
  if (name.length > 120) throw Object.assign(new Error("商品名称不能超过 120 个字符"), { statusCode:400 });
  return name;
}

function productCategory(input) {
  const category = String(input || "").trim();
  if (!category) throw Object.assign(new Error("商品分类不能为空"), { statusCode:400 });
  if (category.length > 80) throw Object.assign(new Error("商品分类不能超过 80 个字符"), { statusCode:400 });
  return category;
}

function productPrice(input) {
  const price = Number(input ?? 0);
  if (!Number.isFinite(price) || price < 0) throw Object.assign(new Error("商品价格格式不正确"), { statusCode:400 });
  return price;
}

function merchantStatus(status) {
  if (!MERCHANT_PRODUCT_STATUSES.has(status)) {
    throw Object.assign(new Error("店主只能保存草稿、提交审核或归档商品"), { statusCode:400 });
  }
  return status;
}

export function normalizeProduct(input = {}, store, { createId, createSku, now }) {
  const status = merchantStatus(input.status ?? "draft");
  const record = {
    id:createId(),
    store_id:store.id,
    sku:input.sku || createSku(),
    name:productName(input.name),
    category:productCategory(input.category),
    resource_type:["product", "template", "element"].includes(input.resource_type) ? input.resource_type : "product",
    description:input.description || "",
    cover_url:input.cover_url || "",
    gallery:Array.isArray(input.gallery) ? input.gallery : [],
    base_price:productPrice(input.base_price ?? input.price ?? 0),
    currency:input.currency || "CNY",
    customizable:input.customizable !== false,
    customization_schema:input.customization_schema && typeof input.customization_schema === "object" ? input.customization_schema : {},
    metadata:{
      ...(input.metadata && typeof input.metadata === "object" ? input.metadata : {}),
      source:store.name,
      source_type:store.store_type,
    },
    status,
    submitted_at:status === "pending_review" ? now : null,
    reviewed_at:null,
    reviewed_by:null,
    review_reason:null,
    created_at:now,
    updated_at:now,
  };
  if (status === "pending_review") assertProductPublishReady(record);
  return record;
}

export function normalizeProductPatch(input = {}, store, now) {
  const patch = {};
  if ("name" in input) patch.name = productName(input.name);
  if ("category" in input) patch.category = productCategory(input.category);
  if ("base_price" in input || "price" in input) patch.base_price = productPrice(input.base_price ?? input.price);
  if ("sku" in input) patch.sku = String(input.sku || "").trim() || null;
  if ("resource_type" in input) {
    if (!["product", "template", "element"].includes(input.resource_type)) throw Object.assign(new Error("商品类型不正确"), { statusCode:400 });
    patch.resource_type = input.resource_type;
  }
  if ("status" in input) patch.status = merchantStatus(input.status);
  if ("description" in input) patch.description = String(input.description || "");
  if ("cover_url" in input) patch.cover_url = String(input.cover_url || "");
  if ("gallery" in input) patch.gallery = Array.isArray(input.gallery) ? input.gallery : [];
  if ("currency" in input) patch.currency = String(input.currency || "CNY");
  if ("customizable" in input) patch.customizable = input.customizable !== false;
  if ("customization_schema" in input) patch.customization_schema = input.customization_schema && typeof input.customization_schema === "object" ? input.customization_schema : {};
  if ("metadata" in input) patch.metadata = {
    ...(input.metadata && typeof input.metadata === "object" ? input.metadata : {}),
    source:store.name,
    source_type:store.store_type,
  };
  patch.updated_at = now;
  return patch;
}

export function normalizeProductVariant(input = {}, productId) {
  const name = String(input.name || "").trim();
  const sku = String(input.sku || "").trim() || null;
  const price = Number(input.price ?? 0);
  const stock = Number(input.stock ?? 0);
  const rawAttributes = input.attributes && typeof input.attributes === "object" && !Array.isArray(input.attributes) ? input.attributes : {};
  const attributes = Object.fromEntries(Object.entries(rawAttributes)
    .map(([key, value]) => [String(key).trim(), String(value ?? "").trim()])
    .filter(([key, value]) => key && value)
    .slice(0, 12));
  if (!name || name.length > 80) throw Object.assign(new Error("规格名称需要填写 1 到 80 个字符"), { statusCode:400 });
  if (sku && sku.length > 100) throw Object.assign(new Error("规格 SKU 不能超过 100 个字符"), { statusCode:400 });
  if (!Number.isFinite(price) || price < 0 || price > 99999999) throw Object.assign(new Error("规格价格格式不正确"), { statusCode:400 });
  if (!Number.isInteger(stock) || stock < 0 || stock > 999999) throw Object.assign(new Error("库存必须是 0 到 999999 的整数"), { statusCode:400 });
  return { product_id:productId, name, sku, attributes, price, stock };
}

export function planProductReview(current, input, adminId, now) {
  if (!["approve", "reject"].includes(input?.decision)) throw Object.assign(new Error("审核决定不正确"), { statusCode:400 });
  const reason = String(input.reason || "").trim();
  if (input.decision === "reject" && reason.length < 4) throw Object.assign(new Error("驳回时请填写明确原因"), { statusCode:400 });
  if (!current) throw Object.assign(new Error("商品不存在"), { statusCode:404 });
  if (current.status !== "pending_review") throw Object.assign(new Error("只有待审核商品可以处理"), { statusCode:409 });
  if (current.stores?.status !== "active") throw Object.assign(new Error("商品所属店铺不是正常营业状态"), { statusCode:409 });
  if (input.decision === "approve") assertProductPublishReady(current);
  const approved = input.decision === "approve";
  return {
    approved,
    decision:input.decision,
    reason,
    patch:{
      status:approved ? "active" : "rejected",
      reviewed_at:now,
      reviewed_by:adminId,
      review_reason:approved ? (reason || null) : reason,
      updated_at:now,
    },
  };
}

export function finalizeMerchantProductPatch(current, input, patch, now) {
  const nextProduct = { ...current, ...patch };
  const contentChanged = Object.keys(input).some(key => PRODUCT_REVIEWED_FIELDS.has(key));
  if (current.status === "pending_review" && contentChanged && nextProduct.status === "pending_review") {
    throw Object.assign(new Error("待审核商品不能直接修改，请先撤回为草稿"), { statusCode:409 });
  }
  if (current.status === "active" && contentChanged && nextProduct.status === "active") {
    throw Object.assign(new Error("已上架商品修改后必须重新提交审核"), { statusCode:409 });
  }
  if (nextProduct.status === "pending_review") {
    assertProductPublishReady(nextProduct);
    Object.assign(patch, { submitted_at:now, reviewed_at:null, reviewed_by:null, review_reason:null });
  } else if (patch.status === "draft" || patch.status === "archived") {
    Object.assign(patch, { submitted_at:null, reviewed_at:null, reviewed_by:null, review_reason:null });
  }
  return patch;
}
