// @vitest-environment node
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { admittedMaterialsInternalSource, materialsCandidateFiles } from "../../scripts/mobile-materials-candidate-admission.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const mobile = path.join(root, "apps/mobile");
const registry = JSON.parse(await readFile(path.join(root, "config/mobile-sdk-registry.json"), "utf8"));
const entry = registry.packages.find((item: { name: string }) => item.name === "expo-image-picker");
const capability = registry.capabilities.find((item: { id: string }) => item.id === "camera-gallery-upload");
const stagingEntry = { ...entry, status: "spike-required" };
const stagingCapability = { ...capability, status: "spike-required" };
const now = Date.parse("2026-12-06T03:00:01.000Z");
const temporaryRoot = path.join(root, ".tmp/materials-admission-fixtures");
const fixtures: string[] = [];
async function fixture() {
  await mkdir(temporaryRoot, { recursive: true });
  const folder = await mkdtemp(path.join(temporaryRoot, "case-")); fixtures.push(folder);
  for (const name of [...materialsCandidateFiles, "config/materials-main-source-audit.json"]) {
    const target = path.join(folder, "apps/mobile", name);
    await mkdir(path.dirname(target), { recursive: true }); await copyFile(path.join(mobile, name), target);
  }
  const adr = entry.internalCandidateException.adr;
  await mkdir(path.dirname(path.join(folder, adr)), { recursive: true });
  await copyFile(path.join(root, adr), path.join(folder, adr));
  return folder;
}
afterEach(async () => {
  for (const folder of fixtures.splice(0)) {
    if (path.dirname(path.resolve(folder)) !== path.resolve(temporaryRoot) || !path.basename(folder).startsWith("case-")) throw Error("Refuse unowned cleanup");
    await rm(folder, { recursive: true, force: true });
  }
});
describe("exact materials source admission", () => {
  it("records ADR-0017 production approval and keeps staging exception guard fail-closed", async () => {
    expect(entry.status).toBe("approved");
    expect(entry.allowedSpec).toBe("57.0.7");
    expect(capability.status).toBe("approved");
    expect(await admittedMaterialsInternalSource(root, mobile, stagingEntry, now)).toBe(true);
    expect(await admittedMaterialsInternalSource(root, mobile, stagingCapability, now)).toBe(true);
    expect(await admittedMaterialsInternalSource(root, mobile, { ...stagingEntry, internalCandidateException: { ...stagingEntry.internalCandidateException, id: "creation-materials-internal-20261007-v1" } }, now)).toBe(false);
    expect(await admittedMaterialsInternalSource(root, mobile, { ...stagingEntry, name: "expo-camera" }, now)).toBe(false);
    expect(await admittedMaterialsInternalSource(root, mobile, { ...stagingEntry, internalCandidateException: undefined }, now)).toBe(false);
    expect(await admittedMaterialsInternalSource(root, mobile, { ...stagingEntry, candidateSpec: "57.0.5" }, now)).toBe(false);
  });
  it("does not renew approval when timestamps or production eligibility are edited", async () => {
    for (const changed of [{ expiresAt: "2027-01-01T00:00:00.000Z" }, { productionEligible: true }, { id: "another" }]) {
      expect(await admittedMaterialsInternalSource(root, mobile, { ...stagingEntry, internalCandidateException: { ...stagingEntry.internalCandidateException, ...changed } }, now)).toBe(false);
    }
    expect(await admittedMaterialsInternalSource(root, mobile, stagingEntry, Date.parse("2026-12-13T03:00:00.000Z"))).toBe(false);
  });
  it("rejects altered provider source and removed source audit entries", async () => {
    const folder = await fixture(), app = path.join(folder, "apps/mobile");
    await writeFile(path.join(app, "src/platform/media/materials/albumPicker.ts"), "export const bypass = true;\n");
    expect(await admittedMaterialsInternalSource(folder, app, stagingEntry, now)).toBe(false);
    const auditFile = path.join(app, "config/materials-main-source-audit.json");
    const audit = JSON.parse(await readFile(auditFile, "utf8")); delete audit.files["src/platform/media/materials/albumPicker.ts"];
    await writeFile(auditFile, JSON.stringify(audit));
    expect(await admittedMaterialsInternalSource(folder, app, stagingEntry, now)).toBe(false);
  });
  it("rejects an altered dependency and an unaccepted ADR", async () => {
    const folder = await fixture(), app = path.join(folder, "apps/mobile");
    const pkgFile = path.join(app, "package.json"), original = await readFile(pkgFile, "utf8"), pkg = JSON.parse(original);
    pkg.dependencies["expo-image-picker"] = "57.0.5"; await writeFile(pkgFile, JSON.stringify(pkg));
    expect(await admittedMaterialsInternalSource(folder, app, stagingEntry, now)).toBe(false);
    await writeFile(pkgFile, original);
    await writeFile(path.join(folder, stagingEntry.internalCandidateException.adr), "状态：Proposed");
    expect(await admittedMaterialsInternalSource(folder, app, stagingEntry, now)).toBe(false);
  });
});
