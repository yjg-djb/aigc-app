import { readFile, realpath } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";

export const voiceCandidateFiles = [
  "app.config.mjs",
  "config/voice-main-candidate.cjs", "config/voice-main-candidate.json",
  "modules/voice/android/build.gradle", "modules/voice/android/src/main/AndroidManifest.xml",
  "modules/voice/android/src/main/java/com/fcztcx/voice/IdoVoiceInputModule.kt",
  "modules/voice/expo-module.config.json", "modules/voice/ios/IdoVoiceInput.podspec",
  "modules/voice/ios/IdoVoiceInputModule.swift", "modules/voice/package.json",
  "plugins/withVoiceInputCandidate.cjs",
  "src/platform/media/voice/createVoiceAdapter.ts", "src/platform/media/voice/mainVoiceInput.ts",
  "src/platform/media/voice/voiceRuntimePolicy.ts",
].sort();

/** A single, expiring exception for the owned speech module. It never approves the capability or changes its registry status. */
export async function admittedVoiceInternalSource(root, mobileRoot, entry, now = Date.now()) {
  const e = entry.internalCandidateException;
  if (entry.id !== "system-speech-input" || entry.ownedModulePath !== "modules/voice" || entry.status !== "spike-required"
    || e?.id !== "voice-input-internal-20261109-v1" || e.productionEligible !== false
    || e.manifest !== "config/voice-main-candidate.json" || e.sourceAudit !== "config/voice-main-source-audit.json"
    || e.acceptedAt !== "2026-11-09T03:00:00.000Z" || e.expiresAt !== "2026-11-16T03:00:00.000Z"
    || e.adr !== "docs/adr/ADR-0015-支付宝素材视频语音内部候选第五窗口续期.md") return false;
  try {
    const adr = await readFile(path.join(root, e.adr), "utf8");
    if (!adr.includes("状态：Accepted，第五个内部窗口：iOS 与安卓支付宝、素材、视频、语音内部候选续期（测试环境）")
      || !adr.includes("先续期 7 天再构建")) return false;
    const manifest = JSON.parse(await readFile(path.join(mobileRoot, e.manifest), "utf8"));
    const { assertVoiceCandidate } = createRequire(import.meta.url)(path.join(mobileRoot, "config/voice-main-candidate.cjs"));
    assertVoiceCandidate(manifest, now);
    const audit = JSON.parse(await readFile(path.join(mobileRoot, e.sourceAudit), "utf8"));
    if (audit.candidateId !== e.id || audit.hashFormat !== "sha256-utf8-lf"
      || JSON.stringify(Object.keys(audit.files).sort()) !== JSON.stringify(voiceCandidateFiles)) return false;
    for (const name of voiceCandidateFiles) {
      const file = path.join(mobileRoot, name);
      if (path.relative(file, await realpath(file)) !== "") return false;
      const source = (await readFile(file, "utf8")).replaceAll("\r\n", "\n");
      if (createHash("sha256").update(source, "utf8").digest("hex") !== audit.files[name]) return false;
    }
    return true;
  } catch { return false; } // Fail closed: a missing/malformed approval cannot become an exception.
}
