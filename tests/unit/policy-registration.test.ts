import { describe, expect, it } from "vitest";
import { validatePolicyRegistration } from "../../server/context/policy-registration.ts";
const valid = { ip_name: "Test IP", licensor_name: "Rights holder", license_reference: "LIC-001", evidence_object_path: "private/licenses/evidence.pdf", category_ids: [], channels: ["marketplace"], territories: ["CN"] };
describe("server-side IP registration evidence", () => {
  it("accepts complete registration", () => { expect(() => validatePolicyRegistration("licenses", valid)).not.toThrow(); });
  it.each(["ip_name", "licensor_name", "license_reference", "evidence_object_path"])("requires %s", field => { expect(() => validatePolicyRegistration("licenses", { ...valid, [field]: "" })).toThrow(expect.objectContaining({ code: "POLICY_LICENSE_EVIDENCE_REQUIRED" })); });
  it.each(["https://storage.test/evidence?signature=secret", "../evidence", "/private/evidence", "private\\evidence"])("rejects an external or unsafe evidence path", path => { expect(() => validatePolicyRegistration("licenses", { ...valid, evidence_object_path: path })).toThrow(expect.objectContaining({ code: "POLICY_LICENSE_EVIDENCE_PATH_INVALID" })); });
  it("rejects invalid categories instead of silently widening to all categories", () => { expect(() => validatePolicyRegistration("licenses", { ...valid, category_ids: ["invalid-category"] })).toThrow(); });
  it("rejects malformed scope lists", () => { expect(() => validatePolicyRegistration("licenses", { ...valid, channels: "marketplace" })).toThrow(); });
});
