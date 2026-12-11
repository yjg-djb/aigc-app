// @vitest-environment node
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { admittedAlipayAndroidInternalSource } from "../../scripts/mobile-alipay-candidate-admission.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const mobile = path.join(root, "apps/mobile");
const registry = JSON.parse(await readFile(path.join(root, "config/mobile-sdk-registry.json"), "utf8"));
const capability = registry.capabilities.find((item: { id: string }) => item.id === "alipay-app-sdk");
const stagingCapability = { ...capability, status: "spike-required" };
const now = Date.parse("2026-12-06T03:00:01.000Z");
const moduleFiles = ["android-sdk-lock.json", "android/build.gradle", "android/src/main/AndroidManifest.xml",
  "android/src/main/java/com/fcztcx/alipay/IdoAlipayModule.kt", "expo-module.config.json", "package.json"];
const kotlin = "modules/alipay-android/android/src/main/java/com/fcztcx/alipay/IdoAlipayModule.kt";
const temporaryRoot = path.join(root, ".tmp/alipay-android-admission-fixtures");
const fixtures: string[] = [];
async function fixture() {
  await mkdir(temporaryRoot, { recursive: true });
  const folder = await mkdtemp(path.join(temporaryRoot, "case-")); fixtures.push(folder);
  for (const name of [...moduleFiles.map(n => "modules/alipay-android/" + n), "config/alipay-android-candidate.json", "config/alipay-android-candidate.cjs", "config/alipay-android-native-files.json"]) {
    const target = path.join(folder, "apps/mobile", name);
    await mkdir(path.dirname(target), { recursive: true }); await copyFile(path.join(mobile, name), target);
  }
  const adr = capability.androidInternalCandidateException.adr;
  await mkdir(path.dirname(path.join(folder, adr)), { recursive: true });
  await copyFile(path.join(root, adr), path.join(folder, adr));
  return { folder, app: path.join(folder, "apps/mobile") };
}
afterEach(async () => {
  for (const folder of fixtures.splice(0)) {
    if (path.dirname(path.resolve(folder)) !== path.resolve(temporaryRoot) || !path.basename(folder).startsWith("case-")) throw Error("Refuse unowned cleanup");
    await rm(folder, { recursive: true, force: true });
  }
});

describe("exact Android Alipay source admission", () => {
  it("records ADR-0017 production approval and accepts only the reviewed Android module inside its staging window", async () => {
    expect(capability.status).toBe("approved");
    expect(await admittedAlipayAndroidInternalSource(root, mobile, stagingCapability, now)).toBe(true);
    expect(await admittedAlipayAndroidInternalSource(root, mobile, stagingCapability, Date.parse("2026-12-13T03:00:00.000Z"))).toBe(false);
    expect(await admittedAlipayAndroidInternalSource(root, mobile, stagingCapability, Date.parse("2026-12-06T02:59:59.000Z"))).toBe(false);
    for (const changed of [{ expiresAt: "2027-01-01T00:00:00.000Z" }, { productionEligible: true }, { id: "another" }]) {
      expect(await admittedAlipayAndroidInternalSource(root, mobile, { ...stagingCapability, androidInternalCandidateException: { ...stagingCapability.androidInternalCandidateException, ...changed } }, now)).toBe(false);
    }
    expect(await admittedAlipayAndroidInternalSource(root, mobile, { ...stagingCapability, status: "approved" }, now)).toBe(false);
    expect(await admittedAlipayAndroidInternalSource(root, mobile, { ...stagingCapability, androidOwnedModulePath: "modules/other" }, now)).toBe(false);
  });

  it("rejects altered native source, an extra module file and a removed audit entry", async () => {
    let f = await fixture();
    expect(await admittedAlipayAndroidInternalSource(f.folder, f.app, stagingCapability, now)).toBe(true); // The copy itself is admitted.
    await writeFile(path.join(f.app, kotlin), (await readFile(path.join(f.app, kotlin), "utf8")).replace('"6001" -> "cancelled"', '"6001" -> "returned"'));
    expect(await admittedAlipayAndroidInternalSource(f.folder, f.app, stagingCapability, now)).toBe(false);
    f = await fixture();
    await writeFile(path.join(f.app, "modules/alipay-android/android/src/main/java/com/fcztcx/alipay/Bypass.kt"), "package com.fcztcx.alipay\n");
    expect(await admittedAlipayAndroidInternalSource(f.folder, f.app, stagingCapability, now)).toBe(false);
    f = await fixture();
    const auditFile = path.join(f.app, "config/alipay-android-native-files.json");
    const audit = JSON.parse(await readFile(auditFile, "utf8")); delete audit.files["android/build.gradle"];
    await writeFile(auditFile, JSON.stringify(audit));
    expect(await admittedAlipayAndroidInternalSource(f.folder, f.app, stagingCapability, now)).toBe(false);
  });

  it("rejects a different SDK digest even when the source audit is recomputed to match", async () => {
    const f = await fixture();
    const lockFile = path.join(f.app, "modules/alipay-android/android-sdk-lock.json");
    const lock = JSON.parse(await readFile(lockFile, "utf8")); lock.aarSha256 = "0".repeat(64);
    const text = JSON.stringify(lock, null, 2) + "\n"; await writeFile(lockFile, text);
    const { createHash } = await import("node:crypto");
    const auditFile = path.join(f.app, "config/alipay-android-native-files.json");
    const audit = JSON.parse(await readFile(auditFile, "utf8"));
    audit.files["android-sdk-lock.json"] = createHash("sha256").update(text).digest("hex");
    await writeFile(auditFile, JSON.stringify(audit));
    expect(await admittedAlipayAndroidInternalSource(f.folder, f.app, stagingCapability, now)).toBe(false);
  });

  it("requires the accepted ADR wording", async () => {
    const f = await fixture();
    const adr = path.join(f.folder, stagingCapability.androidInternalCandidateException.adr);
    await writeFile(adr, (await readFile(adr, "utf8")).replace("按照你的建议来推进", "未经用户同意"));
    expect(await admittedAlipayAndroidInternalSource(f.folder, f.app, stagingCapability, now)).toBe(false);
  });
});
