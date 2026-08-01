import { beforeEach, describe, expect, it, vi } from "vitest";

const repositoryMocks=vi.hoisted(()=>({
  supabaseRequest:vi.fn(),
  supabaseRpc:vi.fn(),
}));

vi.mock("../../server/config.mjs",()=>({
  AI_WORKER_DEPLOYMENT_SCOPE:"test-scope",
  APP_RELEASE_SHA:"release-test",
  configured:{ database:true },
}));
vi.mock("../../server/repositories/data.mjs",()=>repositoryMocks);

import { recordTrustedConversionEvent } from "../../server/services/conversion-funnel-store.mjs";

describe("trusted conversion events", () => {
  beforeEach(() => {
    repositoryMocks.supabaseRequest.mockReset();
    repositoryMocks.supabaseRpc.mockReset();
  });

  it("uses the atomic consent RPC and sends only a one-way source hash", async () => {
    repositoryMocks.supabaseRpc.mockResolvedValueOnce(true);
    const stored=await recordTrustedConversionEvent({
      eventName:"order_created",
      userId:"private-user-id",
      sourceId:"private-order-id",
      sourceType:"order",
    });
    expect(stored).toBe(true);
    const insert=repositoryMocks.supabaseRpc.mock.calls[0];
    expect(insert[0]).toBe("record_trusted_conversion_funnel_event_v1");
    expect(insert[1]).toMatchObject({
      p_user_id:"private-user-id",
      p_event_name:"order_created",
    });
    expect(insert[1].p_source_event_hash).toMatch(/^[a-f0-9]{64}$/u);
    expect(JSON.stringify(insert)).not.toContain("private-order-id");
  });

  it("returns the atomic database decision when consent is disabled", async () => {
    repositoryMocks.supabaseRpc.mockResolvedValueOnce(false);
    expect(await recordTrustedConversionEvent({
      eventName:"generation_succeeded",
      userId:"private-user-id",
      sourceId:"private-generation-id",
      sourceType:"generation",
    })).toBe(false);
    expect(repositoryMocks.supabaseRpc).toHaveBeenCalledOnce();
  });
});
