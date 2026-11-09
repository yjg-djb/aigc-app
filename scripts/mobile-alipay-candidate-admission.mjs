import { readFile, readdir, realpath } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";

const expectedModuleFiles = ["expo-module.config.json", "package.json", "ios-sdk-lock.json", "ios/IdoAlipay.podspec",
  "ios/IdoAlipayAppDelegateSubscriber.swift", "ios/IdoAlipayHandoff.swift", "ios/IdoAlipayModule.swift", "ios/verify-sdk.mjs"].sort();
async function listFiles(directory, base = directory) {
  const names = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) throw Error("Candidate source must not use links");
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) names.push(...await listFiles(file, base));
    else if (entry.isFile()) names.push(path.relative(base, file).replaceAll(path.sep, "/"));
    else throw Error("Candidate source must be a regular file");
  }
  return names.sort();
}

/** A source-review exception is not a production dependency approval or a build authorization.
 * Config/plugin, podspec, native and runtime each enforce the exact candidate separately. */
export async function admittedAlipayInternalSource(root, mobileRoot, capability, now = Date.now()) {
  const e = capability.internalCandidateException;
  if (capability.id !== "alipay-app-sdk" || capability.status !== "spike-required" || capability.ownedModulePath !== "modules/alipay"
    || e?.id !== "alipay-ios-internal-20261109-v1" || e.productionEligible !== false
    || e.manifest !== "config/alipay-main-candidate.json" || e.sourceAudit !== "config/alipay-main-native-files.json"
    || e.expiresAt !== "2026-11-16T03:00:00.000Z"
    || e.acceptedAt !== "2026-11-09T03:00:00.000Z"
    || e.adr !== "docs/adr/ADR-0015-支付宝素材视频语音内部候选第五窗口续期.md") return false;
  try {
    const adr = await readFile(path.join(root, e.adr), "utf8");
    if (!adr.includes("状态：Accepted，第五个内部窗口：iOS 与安卓支付宝、素材、视频、语音内部候选续期（测试环境）") || !adr.includes("先续期 7 天再构建")) return false;
    const manifest = JSON.parse(await readFile(path.join(mobileRoot, e.manifest), "utf8"));
    const { assertCandidateManifest } = createRequire(import.meta.url)(path.join(mobileRoot, "config/alipay-main-candidate.cjs"));
    assertCandidateManifest(manifest, now);
    const moduleRoot = path.join(mobileRoot, "modules/alipay");
    if (await realpath(moduleRoot) !== moduleRoot || JSON.stringify(await listFiles(moduleRoot)) !== JSON.stringify(expectedModuleFiles)) return false;
    const audit = JSON.parse(await readFile(path.join(mobileRoot, e.sourceAudit), "utf8"));
    if (audit.candidateId !== e.id || audit.hashFormat !== "sha256-utf8-lf" || JSON.stringify(Object.keys(audit.files).sort()) !== JSON.stringify(expectedModuleFiles)) return false;
    for (const [name, hash] of Object.entries(audit.files)) {
      const text = (await readFile(path.join(moduleRoot, name), "utf8")).replaceAll("\r\n", "\n");
      if (!/^[a-f0-9]{64}$/u.test(hash) || createHash("sha256").update(text, "utf8").digest("hex") !== hash) return false;
    }
    const lock = JSON.parse(await readFile(path.join(moduleRoot, "ios-sdk-lock.json"), "utf8"));
    const module = JSON.parse(await readFile(path.join(moduleRoot, "expo-module.config.json"), "utf8"));
    return lock.version === manifest.sdkVersion && lock.archiveSha256 === manifest.sdkArchiveSha256
      && JSON.stringify(module.platforms) === '["apple"]' && module.android === undefined;
  } catch { return false; }
}

const expectedAndroidModuleFiles = ["android-sdk-lock.json", "android/build.gradle", "android/src/main/AndroidManifest.xml",
  "android/src/main/java/com/fcztcx/alipay/IdoAlipayModule.kt", "expo-module.config.json", "package.json"].sort();
const lf = text => text.replaceAll("\r\n", "\n");

/** ADR-0011 single Android internal candidate. Same rules as iOS: never an approval, exact bytes, fixed window. */
export async function admittedAlipayAndroidInternalSource(root, mobileRoot, capability, now = Date.now()) {
  const e = capability.androidInternalCandidateException;
  if (capability.id !== "alipay-app-sdk" || capability.status !== "spike-required" || capability.androidOwnedModulePath !== "modules/alipay-android"
    || e?.id !== "alipay-android-internal-20261109-v1" || e.productionEligible !== false
    || e.manifest !== "config/alipay-android-candidate.json" || e.sourceAudit !== "config/alipay-android-native-files.json"
    || e.acceptedAt !== "2026-11-09T03:00:00.000Z" || e.expiresAt !== "2026-11-16T03:00:00.000Z"
    || e.adr !== "docs/adr/ADR-0015-支付宝素材视频语音内部候选第五窗口续期.md") return false;
  try {
    const adr = await readFile(path.join(root, e.adr), "utf8");
    if (!adr.includes("状态：Accepted，第五个内部窗口：iOS 与安卓支付宝、素材、视频、语音内部候选续期（测试环境）") || !adr.includes("先续期 7 天再构建")) return false;
    const manifest = JSON.parse(await readFile(path.join(mobileRoot, e.manifest), "utf8"));
    const { assertAndroidCandidateManifest } = createRequire(import.meta.url)(path.join(mobileRoot, "config/alipay-android-candidate.cjs"));
    assertAndroidCandidateManifest(manifest, now);
    if (manifest.id !== e.id || manifest.acceptedAt !== e.acceptedAt || manifest.expiresAt !== e.expiresAt) return false;
    const moduleRoot = path.join(mobileRoot, "modules/alipay-android");
    if (await realpath(moduleRoot) !== moduleRoot || JSON.stringify(await listFiles(moduleRoot)) !== JSON.stringify(expectedAndroidModuleFiles)) return false;
    const audit = JSON.parse(await readFile(path.join(mobileRoot, e.sourceAudit), "utf8"));
    if (audit.candidateId !== e.id || audit.hashFormat !== "sha256-utf8-lf" || JSON.stringify(Object.keys(audit.files).sort()) !== JSON.stringify(expectedAndroidModuleFiles)) return false;
    const sources = {};
    for (const [name, hash] of Object.entries(audit.files)) {
      sources[name] = lf(await readFile(path.join(moduleRoot, name), "utf8"));
      if (!/^[a-f0-9]{64}$/u.test(hash) || createHash("sha256").update(sources[name], "utf8").digest("hex") !== hash) return false;
    }
    const lock = JSON.parse(sources["android-sdk-lock.json"]), module = JSON.parse(sources["expo-module.config.json"]);
    const kotlin = sources["android/src/main/java/com/fcztcx/alipay/IdoAlipayModule.kt"];
    const epoch = String(Date.parse(manifest.acceptedAt) / 1000);
    return lock.group === "com.alipay.sdk" && lock.artifact === "alipaysdk-android" && lock.version === manifest.sdkVersion
      && lock.aarSha256 === manifest.sdkArchiveSha256 && JSON.stringify(lock.transitiveDependencies) === "[]"
      && JSON.stringify(module.platforms) === '["android"]' && module.apple === undefined
      && JSON.stringify(module.android?.modules) === '["com.fcztcx.alipay.IdoAlipayModule"]'
      && kotlin.includes(`private const val CANDIDATE_ID = "${manifest.id}"`) && kotlin.includes(`private const val EXPIRES_AT = "${manifest.expiresAt}"`)
      && kotlin.includes(`private const val ACCEPTED_EPOCH_SECONDS = ${epoch}L`) && kotlin.includes(`private const val EXPIRES_EPOCH_SECONDS = ${Date.parse(manifest.expiresAt) / 1000}L`) && kotlin.includes(`private const val APPLICATION_ID = "${manifest.applicationId}"`);
  } catch { return false; }
}
