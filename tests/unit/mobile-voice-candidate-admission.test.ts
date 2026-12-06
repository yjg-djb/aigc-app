// @vitest-environment node
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { admittedVoiceInternalSource, voiceCandidateFiles } from "../../scripts/mobile-voice-candidate-admission.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const mobile = path.join(root, "apps/mobile");
const registry = JSON.parse(await readFile(path.join(root, "config/mobile-sdk-registry.json"), "utf8"));
const capability = registry.capabilities.find((item: { id: string }) => item.id === "system-speech-input");
const now = Date.parse("2026-12-06T03:00:01.000Z");
const gate = createRequire(import.meta.url)(path.join(mobile, "config/voice-main-candidate.cjs"));
const eas = JSON.parse(await readFile(path.join(mobile, "eas.json"), "utf8"));
const temporaryRoot = path.join(root, ".tmp/voice-admission-fixtures");
const fixtures: string[] = [];
async function fixture() {
  await mkdir(temporaryRoot, { recursive: true });
  const folder = await mkdtemp(path.join(temporaryRoot, "case-")); fixtures.push(folder);
  for (const name of [...voiceCandidateFiles, "config/voice-main-source-audit.json"]) {
    const target = path.join(folder, "apps/mobile", name);
    await mkdir(path.dirname(target), { recursive: true }); await copyFile(path.join(mobile, name), target);
  }
  const adr = capability.internalCandidateException.adr;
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

describe("exact voice module admission (ADR-0014)", () => {
  it("accepts the reviewed owned module only, inside its window", async () => {
    expect(capability.status).toBe("spike-required");
    expect(await admittedVoiceInternalSource(root, mobile, capability, now)).toBe(true);
    expect(await admittedVoiceInternalSource(root, mobile, { ...capability, id: "clipboard-poster-sharing" }, now)).toBe(false);
    expect(await admittedVoiceInternalSource(root, mobile, { ...capability, status: "approved" }, now)).toBe(false);
    expect(await admittedVoiceInternalSource(root, mobile, { ...capability, internalCandidateException: undefined }, now)).toBe(false);
    expect(await admittedVoiceInternalSource(root, mobile, capability, Date.parse("2026-12-06T02:59:59.000Z"))).toBe(false);
    expect(await admittedVoiceInternalSource(root, mobile, capability, Date.parse("2026-12-13T03:00:00.000Z"))).toBe(false);
  });

  it("does not renew approval when timestamps or production eligibility are edited", async () => {
    for (const changed of [{ expiresAt: "2027-01-01T00:00:00.000Z" }, { productionEligible: true }, { id: "another" }]) {
      expect(await admittedVoiceInternalSource(root, mobile, { ...capability, internalCandidateException: { ...capability.internalCandidateException, ...changed } }, now)).toBe(false);
    }
  });

  it("rejects altered native source, a removed audit entry and an unaccepted ADR", async () => {
    const folder = await fixture(), app = path.join(folder, "apps/mobile");
    const swift = path.join(app, "modules/voice/ios/IdoVoiceInputModule.swift"), original = await readFile(swift, "utf8");
    await writeFile(swift, original.replace("recognition.shouldReportPartialResults = false", "recognition.shouldReportPartialResults = true"));
    expect(await admittedVoiceInternalSource(folder, app, capability, now)).toBe(false);
    await writeFile(swift, original);
    expect(await admittedVoiceInternalSource(folder, app, capability, now)).toBe(true);
    const auditFile = path.join(app, "config/voice-main-source-audit.json"), audit = JSON.parse(await readFile(auditFile, "utf8"));
    delete audit.files["plugins/withVoiceInputCandidate.cjs"]; await writeFile(auditFile, JSON.stringify(audit));
    expect(await admittedVoiceInternalSource(folder, app, capability, now)).toBe(false);
    await copyFile(path.join(mobile, "config/voice-main-source-audit.json"), auditFile);
    await writeFile(path.join(folder, capability.internalCandidateException.adr), "状态：Proposed");
    expect(await admittedVoiceInternalSource(folder, app, capability, now)).toBe(false);
  });

  it("gates every build: internal staging profiles inside the window only, never auto-submit or stored audio", () => {
    const env = { ...eas.build["internal-release"].env };
    expect(gate.voiceCandidateForBuild(env, eas, now).id).toBe("voice-input-internal-20261206-v1");
    expect(gate.voiceCandidateForBuild({ ...eas.build["internal-video-android"].env }, eas, now).id).toBe("voice-input-internal-20261206-v1");
    expect(() => gate.voiceCandidateForBuild({ ...env, MOBILE_ENV: "production" }, eas, now)).toThrow("VOICE_INTERNAL_CANDIDATE_DENIED");
    expect(() => gate.voiceCandidateForBuild({ ...env, EAS_BUILD_PROFILE: "production" }, eas, now)).toThrow("VOICE_INTERNAL_CANDIDATE_DENIED");
    expect(() => gate.voiceCandidateForBuild({ ...env, EXPO_PUBLIC_API_BASE_URL: "https://api.example" }, eas, now)).toThrow("VOICE_INTERNAL_CANDIDATE_DENIED");
    expect(() => gate.voiceCandidateForBuild(env, eas, Date.parse("2026-12-13T03:00:00.000Z"))).toThrow("VOICE_INTERNAL_CANDIDATE_DENIED");
    for (const changed of [{ autoSubmit: true }, { storesAudio: true }, { thirdPartyProvider: true }, { productionEligible: true }, { buildAuthorized: true }]) {
      expect(() => gate.assertVoiceCandidate({ ...gate.candidate, ...changed }, now)).toThrow("VOICE_INTERNAL_CANDIDATE_DENIED");
    }
  });
});
