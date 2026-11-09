import { readFile, realpath } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";

export const videoCandidateFiles = [
  "App.tsx", "app.config.mjs", "eas.json", "package.json", "pnpm-lock.yaml",
  "config/video-main-candidate.cjs", "config/video-main-candidate.json",
  "src/platform/media/video/ExpoFeedVideo.tsx", "src/platform/media/video/MainVideoProvider.tsx",
  "src/platform/media/video/createFeedPlayback.ts", "src/platform/media/video/videoRuntimePolicy.ts",
].sort();

/** A single, expiring exception. It never approves another package or changes the registry status. */
export async function admittedVideoInternalSource(root, mobileRoot, entry, now = Date.now()) {
  const isPackage = entry.name === "expo-video" && entry.candidateSpec === "57.0.2";
  const isCapability = entry.id === "short-video-feed" && entry.ownedModulePath === "src/platform/media/video";
  const e = entry.internalCandidateException;
  if ((!isPackage && !isCapability) || entry.status !== "spike-required"
    || e?.id !== "feed-video-internal-20261109-v1" || e.productionEligible !== false
    || e.manifest !== "config/video-main-candidate.json" || e.sourceAudit !== "config/video-main-source-audit.json"
    || e.acceptedAt !== "2026-11-09T03:00:00.000Z" || e.expiresAt !== "2026-11-16T03:00:00.000Z"
    || e.adr !== "docs/adr/ADR-0015-支付宝素材视频语音内部候选第五窗口续期.md") return false;
  try {
    const adr = await readFile(path.join(root, e.adr), "utf8");
    if (!adr.includes("状态：Accepted，第五个内部窗口：iOS 与安卓支付宝、素材、视频、语音内部候选续期（测试环境）")
      || !adr.includes("先续期 7 天再构建")) return false;
    const manifest = JSON.parse(await readFile(path.join(mobileRoot, e.manifest), "utf8"));
    const { assertVideoCandidate } = createRequire(import.meta.url)(path.join(mobileRoot, "config/video-main-candidate.cjs"));
    assertVideoCandidate(manifest, now);
    const pkg = JSON.parse(await readFile(path.join(mobileRoot, "package.json"), "utf8"));
    if (pkg.dependencies?.[manifest.packageName] !== manifest.version) return false;
    for (const [name, version] of Object.entries(manifest.baseline)) if (pkg.dependencies?.[name] !== version) return false;
    const audit = JSON.parse(await readFile(path.join(mobileRoot, e.sourceAudit), "utf8"));
    if (audit.candidateId !== e.id || audit.hashFormat !== "sha256-utf8-lf"
      || JSON.stringify(Object.keys(audit.files).sort()) !== JSON.stringify(videoCandidateFiles)) return false;
    for (const name of videoCandidateFiles) {
      const file = path.join(mobileRoot, name);
      if (path.relative(file, await realpath(file)) !== "") return false;
      const source = (await readFile(file, "utf8")).replaceAll("\r\n", "\n");
      if (createHash("sha256").update(source, "utf8").digest("hex") !== audit.files[name]) return false;
    }
    return true;
  } catch { return false; } // Fail closed: a missing/malformed approval cannot become an exception.
}
