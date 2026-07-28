export function normalizeStoreApplication(input = {}, timestamp) {
  const name = String(input.name || "").trim();
  const storeType = String(input.store_type || "merchant");
  const entityType = String(input.entity_type || "individual");
  const entityName = String(input.entity_name || "").trim();
  const contactName = String(input.contact_name || "").trim();
  const contactPhone = String(input.contact_phone || "").trim();
  const description = String(input.description || "").trim();
  const categories = Array.isArray(input.product_categories)
    ? [...new Set(input.product_categories.map(item => String(item).trim()).filter(Boolean))].slice(0, 12)
    : [];
  if (name.length < 2 || name.length > 50) throw Object.assign(new Error("店铺名称需要填写 2 到 50 个字符"), { statusCode:400 });
  if (!["brand", "creator", "merchant"].includes(storeType)) throw Object.assign(new Error("店铺类型不正确"), { statusCode:400 });
  if (!["individual", "company"].includes(entityType)) throw Object.assign(new Error("经营主体类型不正确"), { statusCode:400 });
  if (entityName.length < 2 || entityName.length > 80) throw Object.assign(new Error("请填写完整的经营主体名称"), { statusCode:400 });
  if (contactName.length < 2 || contactName.length > 30) throw Object.assign(new Error("请填写联系人姓名"), { statusCode:400 });
  if (!/^[+0-9\s-]{6,20}$/.test(contactPhone)) throw Object.assign(new Error("联系电话格式不正确"), { statusCode:400 });
  if (categories.length === 0) throw Object.assign(new Error("请至少选择一个主营品类"), { statusCode:400 });
  if (description.length < 20 || description.length > 500) throw Object.assign(new Error("店铺介绍需要填写 20 到 500 个字符"), { statusCode:400 });
  if (input.accept_agreement !== true) throw Object.assign(new Error("请阅读并同意平台商家规范"), { statusCode:400 });
  return {
    name,
    store_type: storeType,
    logo_url: String(input.logo_url || "").trim() || null,
    description,
    status: "pending",
    application: {
      entity_type: entityType,
      entity_name: entityName,
      contact_name: contactName,
      contact_phone: contactPhone,
      product_categories: categories,
      agreement_version: "2026-07",
    },
    rejection_reason: null,
    submitted_at: timestamp,
    reviewed_at: null,
    reviewed_by: null,
    updated_at: timestamp,
  };
}

export function planStoreReview(current, input, adminId, timestamp) {
  if (!["approve", "reject"].includes(input?.decision)) {
    throw Object.assign(new Error("审核决定不正确"), { statusCode:400 });
  }
  const reason = String(input.reason || "").trim();
  if (input.decision === "reject" && reason.length < 4) {
    throw Object.assign(new Error("驳回时请填写明确原因"), { statusCode:400 });
  }
  if (!current) throw Object.assign(new Error("店铺申请不存在"), { statusCode:404 });
  if (current.status !== "pending") throw Object.assign(new Error("只有待审核申请可以处理"), { statusCode:409 });
  const approved = input.decision === "approve";
  return {
    approved,
    decision: input.decision,
    reason,
    patch: {
      status: approved ? "active" : "rejected",
      rejection_reason: approved ? null : reason,
      reviewed_at: timestamp,
      reviewed_by: adminId,
      updated_at: timestamp,
    },
  };
}
