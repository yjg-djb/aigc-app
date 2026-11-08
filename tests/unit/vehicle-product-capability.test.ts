import { describe, expect, it, vi } from "vitest";
import { createDisplayAgentStagingAdapter } from "../../server/integrations/display-agent-staging-adapter.ts";
import { displayManifest } from "../fixtures/display-agent-submission.ts";
import type { TestFetch } from "../fixtures/fetch.ts";

const environment = { AI_ENGINE_ENABLED: "true", AI_ENGINE_BASE_URL: "https://engine.example/api/v1", AI_ENGINE_API_TOKEN: "x".repeat(40) };
const manifest = { ...displayManifest, vehicle_transfer: { version: "vehicle_transfer_v1", available: true } };
describe("vehicle catalog model capability", () => {
  it.each([false, null, "true"])("fails closed for unavailable or invalid capability %s", async available => {
    const fetcher = vi.fn<TestFetch>(async url => String(url).endsWith("/manifest") ? Response.json(manifest)
      : Response.json({ version: "vehicle_catalog_film_v1", available }));
    await expect(createDisplayAgentStagingAdapter(environment, fetcher).preflightVehicleProduct()).rejects.toMatchObject({ code: "AI_VEHICLE_PRODUCT_UNAVAILABLE" });
    expect(fetcher.mock.calls.every(([, options]) => options?.method !== "POST")).toBe(true);
  });
  it("rejects an old engine lacking the independently versioned capability", async () => {
    const fetcher = vi.fn<TestFetch>(async url => String(url).endsWith("/manifest") ? Response.json(manifest) : new Response(null, { status: 404 }));
    await expect(createDisplayAgentStagingAdapter(environment, fetcher).preflightVehicleProduct()).rejects.toThrow();
  });
  it("accepts both matching advertised capabilities", async () => {
    const fetcher = vi.fn<TestFetch>(async url => String(url).endsWith("/manifest") ? Response.json(manifest)
      : Response.json({ version: "vehicle_catalog_film_v1", available: true }));
    await expect(createDisplayAgentStagingAdapter(environment, fetcher).preflightVehicleProduct()).resolves.toBeUndefined();
  });
});
