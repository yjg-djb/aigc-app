import { readFileSync } from "node:fs";

import { describe,expect,it } from "vitest";

import {
  AI_GENERATION_LEASE_SAFETY_MS,
  AI_GENERATION_DEFAULT_LEASE_SECONDS,
  AI_GENERATION_RECOVERY_GRACE_MS,
  AI_GENERATION_RECOVERY_INTERVAL_MS,
  AI_IMAGE_TIMEOUT_DEFAULT_MS,
  aiGenerationStaleBefore,
  deriveAiGenerationLeaseSeconds,
  requireAiGenerationLeaseSeconds,
  requireAiImageProvider,
  requireAiImageTimeoutMs,
} from "../../server/context/ai-generation.ts";
import { createProviderAiEngine } from "../../server/engines/provider-ai-engine.ts";

describe("AI generation worker runtime policy",()=>{
  it("derives a lease beyond both sequential provider timeout stages",()=>{
    expect(requireAiImageTimeoutMs(undefined)).toBe(AI_IMAGE_TIMEOUT_DEFAULT_MS);
    expect(deriveAiGenerationLeaseSeconds(undefined)).toBe(AI_GENERATION_DEFAULT_LEASE_SECONDS);
    expect(AI_GENERATION_DEFAULT_LEASE_SECONDS).toBe(300);
    for(const timeout of [1_000,10_001,60_000,120_000]){
      const leaseSeconds=deriveAiGenerationLeaseSeconds(timeout);
      expect(leaseSeconds*1_000).toBeGreaterThanOrEqual(timeout*2+AI_GENERATION_LEASE_SAFETY_MS);
      expect(requireAiGenerationLeaseSeconds(leaseSeconds)).toBe(leaseSeconds);
    }
  });

  it("rejects invalid provider timeouts and worker leases without a fallback",()=>{
    for(const timeout of ["",0,999,1_000.5,120_001,Number.NaN])expect(()=>requireAiImageTimeoutMs(timeout)).toThrowError(expect.objectContaining({code:"AI_IMAGE_TIMEOUT_INVALID"}));
    for(const lease of [undefined,"",0,1.5,901,Number.NaN])expect(()=>requireAiGenerationLeaseSeconds(lease)).toThrowError(expect.objectContaining({code:"AI_GENERATION_LEASE_SECONDS_INVALID"}));
    expect(()=>createProviderAiEngine({imageProvider:"doubao",imageModel:"test",timeoutMs:0,allowDemo:false})).toThrowError(expect.objectContaining({code:"AI_IMAGE_TIMEOUT_INVALID"}));
  });

  it("selects only an explicit supported image provider",()=>{
    expect(requireAiImageProvider(undefined,"openai")).toBe("openai");
    expect(requireAiImageProvider(" DOUBAO ")).toBe("doubao");
    for(const provider of ["", "doubao-preview", "https://provider.example.test"]){
      expect(()=>requireAiImageProvider(provider)).toThrowError(expect.objectContaining({code:"AI_IMAGE_PROVIDER_INVALID"}));
    }
  });

  it("adds a fixed recovery grace after lease expiry",()=>{
    const now=Date.parse("2026-09-04T00:00:30.000Z");
    expect(AI_GENERATION_RECOVERY_INTERVAL_MS).toBeLessThan(AI_GENERATION_RECOVERY_GRACE_MS);
    expect(aiGenerationStaleBefore(now)).toBe("2026-09-04T00:00:00.000Z");
    expect(()=>aiGenerationStaleBefore(Number.NaN)).toThrowError(expect.objectContaining({code:"AI_GENERATION_RECOVERY_TIME_INVALID"}));
  });

  it("binds inline and standalone workers to the shared lease and periodic recovery policy",()=>{
    for(const filename of ["server/bootstrap.mjs","server/worker.ts"]){
      const source=readFileSync(filename,"utf8");
      expect(source).toContain("deriveAiGenerationLeaseSeconds");
      expect(source).toContain("requireAiImageProvider");
      expect(source).toContain("AI_GENERATION_RECOVERY_INTERVAL_MS");
      expect(source).toContain("aiGenerationStaleBefore()");
      expect(source).not.toMatch(/processNext\(workerId,\s*90\)/u);
      expect(source).not.toMatch(/recoverStale\(new Date\(Date\.now\(\)\s*-\s*120_000\)/u);
    }
  });
});
