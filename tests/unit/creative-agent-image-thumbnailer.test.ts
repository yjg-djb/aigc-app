// @vitest-environment node
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { TestFetch } from "../fixtures/fetch.ts";
import { safetyPng } from "../fixtures/agent-safety-review.ts";
import { CARD_THUMBNAIL_EDGE, createCreativeAgentImageThumbnailer } from "../../server/integrations/creative-agent-image-thumbnailer.ts";

const options = { baseUrl: "https://creative.synthetic.invalid/api/v1", token: "synthetic-service-token-32-characters", timeoutMs: 1000 };
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Array.from({ length: 28 }, (_, i) => i)]);
const sha = createHash("sha256").update(safetyPng).digest("hex");
const receipt = (overrides: Record<string, unknown> = {}) => ({ policy: "card-thumbnail-v1", sourceSha256: sha, contentType: "image/jpeg",
  width: 640, height: 480, byteLength: jpeg.length, dataBase64: jpeg.toString("base64"), ...overrides });
const signal = () => new AbortController().signal;
function fixture(response: () => Response = () => Response.json(receipt())) {
  const fetcher = vi.fn<TestFetch>(async () => response());
  return { fetcher, thumbnailer: createCreativeAgentImageThumbnailer({ ...options, fetcher }) };
}

describe("model card thumbnails from the engine", () => {
  it("sends the authorized bytes once with their hash and the card edge, and returns the JPEG", async () => {
    const h = fixture();
    expect(Buffer.from(await h.thumbnailer.thumbnail(safetyPng, "image/png", signal()))).toEqual(jpeg);
    const [url, request] = h.fetcher.mock.calls[0]!;
    expect(url).toBe(`${options.baseUrl}/media/image-thumbnail`);
    const headers = new Headers(request?.headers);
    expect(headers.get("authorization")).toBe(`Bearer ${options.token}`);
    expect([headers.get("content-type"), headers.get("x-content-sha256"), headers.get("x-thumbnail-edge")]).toEqual(["image/png", sha, String(CARD_THUMBNAIL_EDGE)]);
    expect(request?.method).toBe("POST"); expect(request?.redirect).toBe("error");
  });

  it("refuses a receipt for other bytes, a larger image, a non-JPEG or extra fields", async () => {
    for (const bad of [receipt({ sourceSha256: "0".repeat(64) }), receipt({ width: 900 }), receipt({ dataBase64: Buffer.from("not a jpeg, just text").toString("base64"), byteLength: 21 }),
      { ...receipt(), url: "https://x.invalid" }]) {
      await expect(fixture(() => Response.json(bad)).thumbnailer.thumbnail(safetyPng, "image/png", signal())).rejects.toMatchObject({ code: "AI_AGENT_MEDIA_THUMBNAIL_UNAVAILABLE" });
    }
    await expect(fixture(() => Response.json({ detail: { code: "IMAGE_VALIDATION_UNAVAILABLE" } }, { status: 503 })).thumbnailer
      .thumbnail(safetyPng, "image/png", signal())).rejects.toMatchObject({ code: "AI_AGENT_MEDIA_THUMBNAIL_UNAVAILABLE" });
  });
});
