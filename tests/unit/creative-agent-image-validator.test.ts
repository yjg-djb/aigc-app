// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { TestFetch } from "../fixtures/fetch.ts";
import { safetyPng } from "../fixtures/agent-safety-review.ts";
import { personPhotoHash } from "../../server/context/try-on-person-media.ts";
import { createCreativeAgentRequest } from "../../server/integrations/creative-agent-http.ts";
import { createCreativeAgentImageValidator } from "../../server/integrations/creative-agent-image-validator.ts";

const input = { sha256: personPhotoHash(safetyPng), byteLength: safetyPng.length, contentType: "image/png" as const };
const receipt = () => ({ policy: "decoded-still-v1", ...input, width: 2, height: 2, frames: 1 });
const signal = () => new AbortController().signal;
const options = { baseUrl: "https://creative.synthetic.invalid/api/v1", token: "synthetic-service-token-32-characters", timeoutMs: 1000 };
function fixture(response: () => Response = () => Response.json(receipt())) {
  const fetcher = vi.fn<TestFetch>(async () => response());
  return { fetcher, validator: createCreativeAgentImageValidator({ ...options, fetcher }) };
}

describe("authenticated full-image decode adapter", () => {
  it("uses original binary bytes, fixed content bindings, one authenticated nonredirecting request and strict receipt", async () => {
    const h = fixture(); await h.validator.validate(input, safetyPng, signal());
    expect(h.fetcher).toHaveBeenCalledOnce();
    const [url, request] = h.fetcher.mock.calls[0]!;
    expect(url).toBe(`${options.baseUrl}/media/image-validation`);
    const headers = new Headers(request?.headers);
    expect(headers.get("authorization")).toBe(`Bearer ${options.token}`);
    expect(headers.get("content-type")).toBe("image/png"); expect(headers.get("content-length")).toBe(String(safetyPng.length));
    expect(headers.get("x-content-sha256")).toBe(input.sha256); expect(headers.get("accept")).toBe("application/json");
    expect(request?.method).toBe("POST"); expect(request?.redirect).toBe("error");
    expect(request?.body).toEqual(new Uint8Array(safetyPng));
  });
  it("preflights with the committed 73-byte decodable 2x2 PNG and refuses another size", async () => {
    const h = fixture(); await h.validator.preflight(signal());
    expect(safetyPng.length).toBe(73); expect(h.fetcher.mock.calls[0]?.[1]?.body).toEqual(new Uint8Array(safetyPng));
    const wrong = fixture(() => Response.json({ ...receipt(), width: 1, height: 1 }));
    await expect(wrong.validator.preflight(signal())).rejects.toMatchObject({ code: "AI_PERSON_PHOTO_VALIDATION_UNAVAILABLE" });
  });
  it("copies metadata and binary before awaiting transport", async () => {
    let release!: (response: Response) => void;
    const fetcher = vi.fn<TestFetch>(async () => new Promise<Response>(resolve => { release = resolve; }));
    const validator = createCreativeAgentImageValidator({ ...options, fetcher });
    const bytes = Buffer.from(safetyPng), mutable = { ...input };
    const pending = validator.validate(mutable, bytes, signal()); bytes.fill(0); mutable.sha256 = "f".repeat(64);
    release(Response.json(receipt())); await pending;
    expect(fetcher.mock.calls[0]?.[1]?.body).toEqual(new Uint8Array(safetyPng));
    expect(new Headers(fetcher.mock.calls[0]?.[1]?.headers).get("x-content-sha256")).toBe(input.sha256);
  });
  it.each([
    { sha256: "e".repeat(64) }, { byteLength: safetyPng.length + 1 }, { byteLength: 7_000_001 }, { byteLength: 15 },
  ])("rejects changed local content binding %j without a request", async change => {
    const h = fixture(); await expect(h.validator.validate({ ...input, ...change }, safetyPng, signal())).rejects.toMatchObject({ code: "AI_PERSON_PHOTO_CONTENT_INVALID" });
    expect(h.fetcher).not.toHaveBeenCalled();
  });
  it.each([
    { policy: "signature-only" }, { sha256: "e".repeat(64) }, { byteLength: 74 }, { contentType: "image/jpeg" },
    { width: 0 }, { height: -1 }, { width: 1.5 }, { width: "2" }, { width: 16_777_217 }, { width: 5000, height: 5000 },
    { frames: 2 }, { frames: "1" }, { extra: true },
  ])("rejects an unbound or incomplete decode receipt %j", async change => {
    const h = fixture(() => Response.json({ ...receipt(), ...change }));
    await expect(h.validator.validate(input, safetyPng, signal())).rejects.toMatchObject({ code: "AI_PERSON_PHOTO_VALIDATION_UNAVAILABLE", statusCode: 503 });
    expect(h.fetcher).toHaveBeenCalledOnce();
  });
  it("preserves the exact 422 content refusal through binary HTTP rather than generic JSON rejection", async () => {
    const h = fixture(() => Response.json({ detail: { code: "IMAGE_VALIDATION_CONTENT_INVALID" } }, { status: 422 }));
    await expect(h.validator.validate(input, safetyPng, signal())).rejects.toMatchObject({ code: "AI_PERSON_PHOTO_CONTENT_INVALID", statusCode: 422 });
    expect(h.fetcher).toHaveBeenCalledOnce();
  });
  it.each([
    [404, "IMAGE_VALIDATION_CONTENT_INVALID"], [503, "IMAGE_VALIDATION_UNAVAILABLE"], [401, "IMAGE_VALIDATION_AUTH_REQUIRED"],
    [429, "IMAGE_VALIDATION_BUSY"], [400, "IMAGE_VALIDATION_INPUT_INVALID"], [413, "IMAGE_VALIDATION_TOO_LARGE"],
    [415, "IMAGE_VALIDATION_MEDIA_TYPE_UNSUPPORTED"], [422, "UNRELATED_CONTENT_ERROR"], [201, "IMAGE_VALIDATION_CONTENT_INVALID"],
  ] as const)("keeps %s/%s unavailable without alternate transport or retry", async (status, code) => {
    const h = fixture(() => Response.json({ detail: { code } }, { status }));
    await expect(h.validator.validate(input, safetyPng, signal())).rejects.toMatchObject({ code: "AI_PERSON_PHOTO_VALIDATION_UNAVAILABLE" });
    expect(h.fetcher).toHaveBeenCalledOnce();
  });
  it("maps the decoder timeout to an observable timeout", async () => {
    const h = fixture(() => Response.json({ detail: { code: "IMAGE_VALIDATION_TIMEOUT" } }, { status: 504 }));
    await expect(h.validator.validate(input, safetyPng, signal())).rejects.toMatchObject({ code: "AI_PERSON_PHOTO_VALIDATION_TIMEOUT", statusCode: 504 });
  });
  it.each(["not json", JSON.stringify({ status: "ok" }), JSON.stringify({ ...receipt(), height: null })])("does not accept malformed response %s", async body => {
    const h = fixture(() => new Response(body));
    await expect(h.validator.validate(input, safetyPng, signal())).rejects.toMatchObject({ code: "AI_PERSON_PHOTO_VALIDATION_UNAVAILABLE" });
  });
  it("preserves caller cancellation and rejects an uncooperative late result", async () => {
    let release!: (response: Response) => void;
    const fetcher = vi.fn<TestFetch>(async () => new Promise<Response>(resolve => { release = resolve; }));
    const validator = createCreativeAgentImageValidator({ ...options, fetcher }), abort = new AbortController();
    const pending = validator.validate(input, safetyPng, abort.signal), reason = Error("Synthetic request cancelled");
    abort.abort(reason); await expect(pending).rejects.toBe(reason); release(Response.json(receipt()));
    expect(fetcher).toHaveBeenCalledOnce(); expect(fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    await expect(validator.validate(input, safetyPng, abort.signal)).rejects.toBe(reason); expect(fetcher).toHaveBeenCalledOnce();
  });
  it("bounds transport latency and response size without retries", async () => {
    const fetcher = vi.fn<TestFetch>(async () => new Promise<Response>(() => {}));
    await expect(createCreativeAgentImageValidator({ ...options, timeoutMs: 10, fetcher }).validate(input, safetyPng, signal()))
      .rejects.toMatchObject({ code: "AI_PERSON_PHOTO_VALIDATION_TIMEOUT", statusCode: 504 });
    expect(fetcher).toHaveBeenCalledOnce();
    const large = fixture(() => new Response("{}", { headers: { "content-length": "1048577" } }));
    await expect(large.validator.validate(input, safetyPng, signal())).rejects.toMatchObject({ code: "AI_PERSON_PHOTO_VALIDATION_UNAVAILABLE" });
    expect(large.fetcher).toHaveBeenCalledOnce();
  });
  it("leaves existing JSON content type, successful value and rejected status mapping unchanged", async () => {
    const fetcher = vi.fn<TestFetch>(async () => Response.json({ task: "synthetic" }));
    const request = createCreativeAgentRequest({ ...options, fetcher });
    expect(await request("/tasks", { method: "POST", body: JSON.stringify({ input: true }), headers: { "content-type": "text/plain" } })).toEqual({ task: "synthetic" });
    expect(new Headers(fetcher.mock.calls[0]?.[1]?.headers).get("content-type")).toBe("application/json");
    fetcher.mockResolvedValueOnce(Response.json({ detail: { code: "IMAGE_VALIDATION_CONTENT_INVALID" } }, { status: 422 }));
    await expect(request("/tasks")).rejects.toMatchObject({ code: "AI_ENGINE_REQUEST_REJECTED", statusCode: 422 });
  });
});
