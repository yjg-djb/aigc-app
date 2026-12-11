import { describe, expect, it, vi } from "vitest";

import { normalizeAfterSaleCreate, normalizeAfterSaleEvidenceUpload } from "../../server/context/after-sales.ts";
import { createAfterSaleClient } from "../../clients/after-sales/client.ts";

const requestId = "af210000-0000-4000-8000-000000000001";
const key = "af210000-0000-4000-8000-000000000002";
const evidenceId = "af210000-0000-4000-8000-000000000003";
const fulfillmentId = "af210000-0000-4000-8000-000000000005";
const stagedId = "af210000-0000-4000-8000-000000000006";
const bytes = Uint8Array.from([255, 216, 255, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 255, 217]);
const accepted = {
  id: evidenceId,
  request_id: requestId,
  file_name: "receipt.jpg",
  content_type: "image/jpeg",
  byte_length: bytes.byteLength,
  sha256: "a".repeat(64),
  created_at: "2026-10-09T00:00:00.000Z",
};
const acceptedStaged = {
  id: stagedId,
  fulfillment_id: fulfillmentId,
  file_name: "package.jpg",
  content_type: "image/jpeg",
  byte_length: bytes.byteLength,
  sha256: "b".repeat(64),
  expires_at: "2026-10-10T00:00:00.000Z",
  created_at: "2026-10-09T00:00:00.000Z",
};

describe("after-sale image evidence", () => {
  it("accepts only bounded, content-sniffed supported images", () => {
    expect(normalizeAfterSaleEvidenceUpload(" receipt.jpg ", "image/jpeg", bytes, key)).toMatchObject({
      fileName: "receipt.jpg", contentType: "image/jpeg", byteLength: bytes.byteLength, idempotencyKey: key,
    });
    expect(() => normalizeAfterSaleEvidenceUpload("receipt.jpg", "image/png", bytes, key)).toThrowError(expect.objectContaining({ code: "AFTER_SALE_EVIDENCE_FORMAT_INVALID" }));
    expect(() => normalizeAfterSaleEvidenceUpload("../receipt.jpg", "image/jpeg", bytes, key)).toThrowError(expect.objectContaining({ code: "AFTER_SALE_EVIDENCE_INVALID" }));
    expect(() => normalizeAfterSaleEvidenceUpload("receipt.jpg", "image/jpeg", new Uint8Array(8), key)).toThrowError(expect.objectContaining({ code: "AFTER_SALE_EVIDENCE_INVALID" }));
  });

  it("validates staged_evidence_ids bounds (0..3 unique UUIDs) and distinguishes explicit vs omitted", () => {
    const base = { fulfillmentId, requestType: "refund_only", reasonCode: "quality", reason: "商品破损需要售后", idempotencyKey: key };
    const withStaged = normalizeAfterSaleCreate({ ...base, staged_evidence_ids: [stagedId] }, key);
    expect(withStaged.stagedEvidenceIds).toEqual([stagedId]);
    expect(withStaged.stagedEvidenceExplicit).toBe(true);
    const explicitEmpty = normalizeAfterSaleCreate({ ...base, staged_evidence_ids: [] }, key);
    expect(explicitEmpty.stagedEvidenceIds).toBeUndefined();
    expect(explicitEmpty.stagedEvidenceExplicit).toBe(true);
    const legacyOmitted = normalizeAfterSaleCreate(base, key);
    expect(legacyOmitted.stagedEvidenceIds).toBeUndefined();
    expect(legacyOmitted.stagedEvidenceExplicit).toBeUndefined();
    // Server owns _awaiting_initial_evidence; client-supplied flag must always be stripped while keeping normal metadata
    const spoofAttempt = normalizeAfterSaleCreate({
      ...base,
      evidence: { _awaiting_initial_evidence: true, client_note: "keep-me" },
      staged_evidence_ids: [stagedId],
    }, key);
    expect(spoofAttempt.evidence).toEqual({ client_note: "keep-me" });
    expect("_awaiting_initial_evidence" in spoofAttempt.evidence).toBe(false);
    expect(() => normalizeAfterSaleCreate({ ...base, staged_evidence_ids: [stagedId, stagedId] }, key))
      .toThrowError(expect.objectContaining({ code: "AFTER_SALE_EVIDENCE_INVALID" }));
    expect(() => normalizeAfterSaleCreate({
      ...base,
      staged_evidence_ids: [
        "af210000-0000-4000-8000-000000000011",
        "af210000-0000-4000-8000-000000000012",
        "af210000-0000-4000-8000-000000000013",
        "af210000-0000-4000-8000-000000000014",
      ],
    }, key)).toThrowError(expect.objectContaining({ code: "AFTER_SALE_EVIDENCE_LIMIT_EXCEEDED" }));
  });

  it("requires the upload receipt and an authority re-read before reporting success", async () => {
    const read = vi.fn(async (path: string) => path.endsWith("/evidence") ? [accepted] : accepted);
    const upload = vi.fn(async () => ({ data: accepted, status: 201, idempotencyKey: key, idempotencyReplayed: false }));
    const client = createAfterSaleClient({ read, write: vi.fn(), upload }, "af210000-0000-4000-8000-000000000004", () => true);
    await expect(client.uploadEvidence(requestId, bytes, "image/jpeg", "receipt.jpg", key)).resolves.toMatchObject({ id: evidenceId, sha256: accepted.sha256 });
    expect(upload).toHaveBeenCalledWith(`/api/after-sales/${requestId}/evidence`, bytes, "image/jpeg", "receipt.jpg", key);
    expect(read).toHaveBeenLastCalledWith(`/api/after-sales/${requestId}/evidence`);
  });

  it("stages fulfillment evidence with receipt and authority re-read before atomic case creation", async () => {
    const read = vi.fn(async (path: string) => path.endsWith("/staged-evidence") ? [acceptedStaged] : acceptedStaged);
    const upload = vi.fn(async () => ({ data: acceptedStaged, status: 201, idempotencyKey: key, idempotencyReplayed: false }));
    const client = createAfterSaleClient({ read, write: vi.fn(), upload }, "af210000-0000-4000-8000-000000000004", () => true);
    await expect(client.stageEvidence(fulfillmentId, bytes, "image/jpeg", "package.jpg", key)).resolves.toMatchObject({
      id: stagedId,
      fulfillment_id: fulfillmentId,
      sha256: acceptedStaged.sha256,
    });
    expect(upload).toHaveBeenCalledWith(`/api/after-sales/fulfillments/${fulfillmentId}/staged-evidence`, bytes, "image/jpeg", "package.jpg", key);
    expect(read).toHaveBeenLastCalledWith(`/api/after-sales/fulfillments/${fulfillmentId}/staged-evidence`);
    await expect(client.listStagedEvidence(fulfillmentId)).resolves.toEqual([acceptedStaged]);
  });
});
