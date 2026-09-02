import { describe, expect, it, vi } from "vitest";

import { createAiGenerationIntentRegistry, fingerprintAiGeneration } from "../../src/app/features/ai/generationIntent";

describe("AI generation intent registry", () => {
  it("retains one key across ambiguous retries and releases it only for the matching confirmation", () => {
    const first="a1000000-0000-4000-8000-000000000001",second="a1000000-0000-4000-8000-000000000002",createKey=vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
    const registry=createAiGenerationIntentRegistry(createKey),fingerprint=fingerprintAiGeneration("creation:concept:one",{prompt:"same payload"});
    expect(registry.keyFor(fingerprint)).toBe(first);
    expect(registry.keyFor(fingerprint)).toBe(first);
    registry.confirm(fingerprint,second);
    expect(registry.keyFor(fingerprint)).toBe(first);
    registry.confirm(fingerprint,first);
    expect(registry.keyFor(fingerprint)).toBe(second);
    expect(createKey).toHaveBeenCalledTimes(2);
  });

  it("fails explicitly instead of evicting an unconfirmed intent at the configured bound", () => {
    const registry=createAiGenerationIntentRegistry(()=>"a1000000-0000-4000-8000-000000000001",1);
    registry.keyFor(fingerprintAiGeneration("display:front",{prompt:"one"}));
    expect(()=>registry.keyFor(fingerprintAiGeneration("display:side",{prompt:"two"}))).toThrow("过多未确认");
    expect(registry.pendingCount).toBe(1);
  });
});
