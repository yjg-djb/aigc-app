import { governanceError, requireGovernanceUuid, type PolicyCollection } from "./platform-governance.ts";

export function validatePolicyRegistration(collection: PolicyCollection, value: unknown): void {
  if (collection !== "licenses") return;
  const body = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  for (const [field, label] of [["ip_name", "IP 名称"], ["licensor_name", "授权主体"], ["license_reference", "授权证明编号"], ["evidence_object_path", "私有授权证据"]]) {
    if (typeof body[field!] !== "string" || !String(body[field!]).trim()) throw governanceError(`${label}不能为空`, 400, "POLICY_LICENSE_EVIDENCE_REQUIRED");
  }
  const path = String(body.evidence_object_path).trim();
  if (path.startsWith("/") || path.includes(":") || path.includes("\\") || /[?#]/u.test(path) || Array.from(path).some(character => character.charCodeAt(0) < 32) || path.split("/").some(part => part === ".." || part === "." || !part)) {
    throw governanceError("证据必须是私有对象相对路径，不能使用外链或签名 URL", 400, "POLICY_LICENSE_EVIDENCE_PATH_INVALID");
  }
  for (const field of ["category_ids", "channels", "territories"]) {
    const items = body[field];
    if (items === undefined) continue;
    if (!Array.isArray(items) || items.length > (field === "category_ids" ? 100 : field === "channels" ? 20 : 30) || items.some(item => typeof item !== "string" || !item.trim() || item.length > 200)) {
      throw governanceError("授权范围格式或数量无效", 400, "POLICY_LICENSE_SCOPE_INVALID");
    }
    if (field === "category_ids") for (const item of items) requireGovernanceUuid(item, "授权分类");
  }
}
