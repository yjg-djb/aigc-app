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
    || e?.id !== "alipay-ios-internal-20261014-v1" || e.productionEligible !== false
    || e.manifest !== "config/alipay-main-candidate.json" || e.sourceAudit !== "config/alipay-main-native-files.json"
    || e.expiresAt !== "2026-10-21T14:46:12.000Z"
    || e.acceptedAt !== "2026-10-14T14:46:12.000Z"
    || e.adr !== "docs/adr/ADR-0010-build23支付宝与视频内部候选续期.md") return false;
  try {
    const adr = await readFile(path.join(root, e.adr), "utf8");
    if (!adr.includes("状态：Accepted，仅 build 23 iOS 内部候选续期") || !adr.includes("继续吧处理吧，按照你的顺序")) return false;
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
