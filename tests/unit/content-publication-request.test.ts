import { describe, expect, it } from "vitest";
import { captureContentJson, capturePublicationRequest, contentFingerprint, normalizeCreation, normalizePublication } from "../../server/context/content-community.ts";

describe("publication request intent capture", () => {
  it("keeps omitted defaults unresolved and separate from explicit null and values", () => {
    const omitted = capturePublicationRequest({ idempotency_key: "transport-key", creation_id: "route-target" });
    expect(omitted).toEqual({ fields: {} });
    expect(capturePublicationRequest({ title: null })).toEqual({ fields: { title: null } });
    expect(contentFingerprint(omitted)).not.toBe(contentFingerprint(capturePublicationRequest({ title: null })));
    expect(contentFingerprint(capturePublicationRequest({ expected_version: 0 }))).not.toBe(contentFingerprint(omitted));
  });

  it("takes a deep frozen copy instead of retaining the caller's changing input", () => {
    const products = ["11111111-1111-4111-8111-111111111111"];
    const body = { title: "Original", related_product_ids: products };
    const captured = capturePublicationRequest(body), originalFingerprint = contentFingerprint(captured);
    body.title = "Changed";
    products.push("22222222-2222-4222-8222-222222222222");
    expect(captured.fields.title).toBe("Original");
    expect(captured.fields.related_product_ids).toEqual(["11111111-1111-4111-8111-111111111111"]);
    expect(Object.isFrozen(captured)).toBe(true);
    expect(Object.isFrozen(captured.fields)).toBe(true);
    expect(Object.isFrozen(captured.fields.related_product_ids)).toBe(true);
    expect(contentFingerprint(captured)).toBe(originalFingerprint);
  });

  it("ignores transport and unused fields but preserves all supplied business fields", () => {
    const fields = { expected_version: 1, content_kind: "scene", title: "Scene", body: "Story", cover_asset_ref: null,
      video_asset_ref: "https://assets.example.test/video.mp4", related_product_ids: [] };
    expect(capturePublicationRequest({ ...fields, idempotency_key: "key", creation_id: "id", trace: "transport" }).fields).toEqual(fields);
    expect(contentFingerprint(capturePublicationRequest({ body: "Story", title: "Scene" })))
      .toBe(contentFingerprint(capturePublicationRequest({ title: "Scene", body: "Story" })));
  });

  it("does not apply current defaults until the caller deliberately normalizes", () => {
    const captured = capturePublicationRequest({ content_kind: "product" });
    expect(captured.fields).toEqual({ content_kind: "product" });
    const original = normalizePublication(captured.fields, { title: "First", publication_version: 0, payload: { item: { story: "Original story" } } });
    const later = normalizePublication(captured.fields, { title: "Later", publication_version: 4, payload: { item: { story: "Later story" } } });
    expect(original).toMatchObject({ expectedVersion: 0, title: "First", body: "Original story" });
    expect(later).toMatchObject({ expectedVersion: 4, title: "Later", body: "Later story" });
    expect(captured.fields).toEqual({ content_kind: "product" });
  });

  it("retains invalid business input so replay capture cannot silently replace it with defaults", () => {
    const request = capturePublicationRequest({ expected_version: -1, title: "", related_product_ids: ["invalid"] });
    expect(request.fields).toEqual({ expected_version: -1, title: "", related_product_ids: ["invalid"] });
    expect(() => normalizePublication(request.fields, {})).toThrow();
  });

  it.each([NaN, Infinity, () => "value", new Date("2026-10-05T00:00:00Z")])("rejects non-JSON values rather than lossy serialization: %s", value => {
    expect(() => capturePublicationRequest({ title: value })).toThrow(expect.objectContaining({ code: "CONTENT_INPUT_INVALID" }));
  });

  it("rejects cycles and oversized JSON before retaining an intent", () => {
    const circular: { self?: object } = {};
    circular.self = circular;
    expect(() => captureContentJson(circular)).toThrow(expect.objectContaining({ code: "CONTENT_INPUT_INVALID" }));
    expect(() => capturePublicationRequest({ body: "x".repeat(65537) })).toThrow(expect.objectContaining({ code: "CONTENT_INPUT_TOO_LARGE", statusCode: 413 }));
  });

  it("preserves the existing 64 KiB draft payload allowance inside its larger envelope", () => {
    const payload = { story: "x".repeat(65524) };
    expect(Buffer.byteLength(JSON.stringify(payload), "utf8")).toBe(65536);
    const normalized = normalizeCreation({ payload });
    expect(Buffer.byteLength(JSON.stringify(normalized), "utf8")).toBeGreaterThan(65536);
    expect(captureContentJson(normalized, 131072)).toEqual(normalized);
  });

  it("still rejects draft payload one byte above the existing 64 KiB limit", () => {
    const payload = { story: "x".repeat(65525) };
    expect(Buffer.byteLength(JSON.stringify(payload), "utf8")).toBe(65537);
    expect(() => normalizeCreation({ payload })).toThrow(expect.objectContaining({ code: "CONTENT_DRAFT_PAYLOAD_TOO_LARGE", statusCode: 413 }));
  });
});
