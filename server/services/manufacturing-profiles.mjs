import crypto from "node:crypto";
import { configured } from "../config.mjs";
import {
  readLocalDb,
  supabaseRequest,
  upsertLocalRecord,
} from "../repositories/data.mjs";

const PROFILE_FIELDS = ["equipment", "materials", "process", "limitations", "quality_checks"];

function normalizeList(value, label) {
  const source = Array.isArray(value)
    ? value
    : String(value || "").split(/[\n,，]/);
  const items = Array.from(new Set(
    source
      .map(item => String(item || "").trim())
      .filter(Boolean),
  ));
  if (items.length > 30) {
    throw Object.assign(new Error(`${label}最多填写 30 项`), { statusCode: 400 });
  }
  if (items.some(item => item.length > 80)) {
    throw Object.assign(new Error(`${label}单项不能超过 80 个字符`), { statusCode: 400 });
  }
  return items;
}

export function normalizeManufacturingProfileInput(input = {}, shopId) {
  const profile = {
    shop_id: shopId,
    equipment: normalizeList(input.equipment, "设备"),
    materials: normalizeList(input.materials, "材料"),
    process: normalizeList(input.process, "工艺"),
    limitations: normalizeList(input.limitations, "生产限制"),
    quality_checks: normalizeList(input.quality_checks, "质检能力"),
    status: input.status === "active" ? "active" : "draft",
  };
  if (profile.status === "active") {
    const missing = PROFILE_FIELDS.filter(field => profile[field].length === 0);
    if (missing.length) {
      throw Object.assign(
        new Error("启用制造档案前必须完整填写设备、材料、工艺、生产限制和质检能力"),
        { statusCode: 400 },
      );
    }
  }
  return profile;
}

export async function getManufacturingProfile(shopId) {
  const items = configured.database
    ? await supabaseRequest("manufacturing_profiles", {
      query: `?select=*&shop_id=eq.${encodeURIComponent(shopId)}&limit=1`,
    })
    : (await readLocalDb()).manufacturingProfiles.filter(item => item.shop_id === shopId).slice(0, 1);
  return items?.[0] ? {
    ...items[0],
    quality_checks:Array.isArray(items[0].quality_checks) ? items[0].quality_checks : [],
  } : null;
}

export async function saveManufacturingProfile(input, shopId) {
  const normalized = normalizeManufacturingProfileInput(input, shopId);
  const current = await getManufacturingProfile(shopId);
  const now = new Date().toISOString();
  const record = {
    ...current,
    id: current?.id || crypto.randomUUID(),
    ...normalized,
    created_at: current?.created_at || now,
    updated_at: now,
  };

  if (configured.database) {
    const rows = current
      ? await supabaseRequest("manufacturing_profiles", {
        method: "PATCH",
        query: `?id=eq.${encodeURIComponent(current.id)}&shop_id=eq.${encodeURIComponent(shopId)}`,
        body: record,
        prefer: "return=representation",
      })
      : await supabaseRequest("manufacturing_profiles", {
        method: "POST",
        body: record,
        prefer: "return=representation",
      });
    return rows?.[0] || record;
  }

  return upsertLocalRecord("manufacturingProfiles", record);
}
