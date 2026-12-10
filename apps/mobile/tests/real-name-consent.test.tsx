import { describe, expect, it, vi } from "vitest";
import { uploadRealNameFile } from "../src/shared/account/trustRepository.ts";
import { createMobileApiClient } from "../src/platform/network/apiClient.ts";

describe("Item 05 mobile real-name consent-before-upload & Item 02 staged-evidence path allowlist", () => {
  const sessionBinding = "session-binding-synthetic-0123456789abcdef";
  const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1]);

  function makeClient(fetchMock: typeof fetch) {
    return createMobileApiClient({
      configuration: {
        status: "ready",
        baseUrl: "https://api.example.invalid",
        timeoutMs: 10_000,
      },
      metadata: { platform: "ios", version: "1.0.0" },
      sessionProvider: {
        readAccessSession: async () => ({ accessToken: "synthetic-token", sessionBinding }),
        recoverAccessSession: async () => null,
      },
      fetchImplementation: fetchMock,
    });
  }

  it("sends ZERO upload requests when consent has not been accepted, and sends X-Trust-Consent: accepted after consent", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      id: "11111111-1111-4111-8111-111111111111",
      purpose: "id_front",
      file_name: "id-front.jpg",
    }), { status: 201, headers: { "content-type": "application/json" } }));
    const client = makeClient(fetchMock as unknown as typeof fetch);

    await expect(
      uploadRealNameFile(client, sessionBinding, "id_front", jpegBytes, "image/jpeg", "id-front.jpg", false),
    ).rejects.toThrow(/请先勾选同意/);
    expect(fetchMock).toHaveBeenCalledTimes(0);

    const uploaded = await uploadRealNameFile(client, sessionBinding, "id_front", jpegBytes, "image/jpeg", "id-front.jpg", true);
    expect(uploaded.id).toBe("11111111-1111-4111-8111-111111111111");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(new Headers(init.headers).get("X-Trust-Consent")).toBe("accepted");
  });

  it("allows binaryUpload to /api/after-sales/fulfillments/:id/staged-evidence", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      evidence: { id: "22222222-2222-4222-8222-222222222222", fileName: "shot.jpg", contentType: "image/jpeg", byteLength: jpegBytes.length },
    }), { status: 201, headers: { "content-type": "application/json" } }));
    const client = makeClient(fetchMock as unknown as typeof fetch);

    const res = await client.requestWithMetadata<{ evidence: { id: string } }>(
      "/api/after-sales/fulfillments/33333333-3333-4333-8333-333333333333/staged-evidence",
      {
        auth: "required",
        method: "POST",
        replayPolicy: "never",
        expectedSessionBinding: sessionBinding,
        idempotencyKey: "44444444-4444-4444-8444-444444444444",
        binaryUpload: { bytes: jpegBytes, contentType: "image/jpeg", fileName: "shot.jpg" },
      },
    );
    expect(res.status).toBe(201);
    expect(res.data.evidence.id).toBe("22222222-2222-4222-8222-222222222222");
  });
});
