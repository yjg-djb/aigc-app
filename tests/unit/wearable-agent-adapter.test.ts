import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { captureWearableIntent } from "../../server/context/wearable-display.ts";
import { createDisplayAgentStagingAdapter } from "../../server/integrations/display-agent-staging-adapter.ts";
import { displayManifest } from "../fixtures/display-agent-submission.ts";
import type { TestFetch } from "../fixtures/fetch.ts";

const id = (n: number) => `80000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const environment = { AI_ENGINE_ENABLED: "true", AI_ENGINE_BASE_URL: "https://engine.example/api/v1",
  AI_ENGINE_API_TOKEN: "x".repeat(40) };
function submission(scopeHash: string) {
  const userId = id(1), generationId = id(2), projectId = id(3);
  const intent = captureWearableIntent({ mode: "wearable_v1", projectId, modelId: id(4), scene: "自然光",
    view: "hand", overallGenerationId: null, items: [{ source: "favorite", id: id(5), slot: "hand" }] });
  const ref = { url: "https://assets.example/a", mime_type: "image/png", content_sha256: "a".repeat(64) };
  const requestBody = JSON.stringify({ user_id: userId, project_id: projectId, wearable: { contract_version: "wearable_display_v1",
    person: ref, items: [{ item_id: id(6), slot: "hand", image: ref }], scene: intent.scene, view: intent.view } });
  return { userId, generationId, projectId, scopeHash, idempotencyKey: generationId, intentJson: JSON.stringify(intent), requestBody,
    requestFingerprint: createHash("sha256").update(requestBody).digest("hex"), designReferenceExpiresAt: new Date(Date.now() + 600000).toISOString(),
    state: "dispatching" as const, dispatchToken: id(7), taskId: null };
}
describe("wearable engine capability", () => {
  it.each([false, null, "true"])("rejects unavailable or non-boolean capability %s before POST", async available => {
    const fetcher = vi.fn<TestFetch>(async url => String(url).endsWith("/manifest") ? Response.json(displayManifest)
      : Response.json({ version: "wearable_display_v1", available }));
    const agent = createDisplayAgentStagingAdapter(environment, fetcher);
    await expect(agent.createTask(submission(agent.submissionScope!))).rejects.toMatchObject({ code: "AI_WEARABLE_UNAVAILABLE" });
    expect(fetcher.mock.calls.every(([, options]) => options?.method !== "POST")).toBe(true);
  });
  it("fails closed when the engine has no wearable capability endpoint", async () => {
    const fetcher = vi.fn<TestFetch>(async url => String(url).endsWith("/manifest") ? Response.json(displayManifest)
      : new Response(null, { status: 404 }));
    const agent = createDisplayAgentStagingAdapter(environment, fetcher);
    await expect(agent.preflightWearableDisplay()).rejects.toThrow();
    expect(fetcher.mock.calls.every(([, options]) => options?.method !== "POST")).toBe(true);
  });
});
