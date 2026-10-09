import { describe, expect, it, vi } from "vitest";

import { normalizeAfterSaleEvidenceUpload } from "../../server/context/after-sales.ts";
import { createAfterSaleClient } from "../../clients/after-sales/client.ts";

const requestId = "af210000-0000-4000-8000-000000000001";
const key = "af210000-0000-4000-8000-000000000002";
const evidenceId = "af210000-0000-4000-8000-000000000003";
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

describe("after-sale image evidence", () => {
  it("accepts only bounded, content-sniffed supported images", () => {
    expect(normalizeAfterSaleEvidenceUpload(" receipt.jpg ", "image/jpeg", bytes, key)).toMatchObject({
      fileName: "receipt.jpg", contentType: "image/jpeg", byteLength: bytes.byteLength, idempotencyKey: key,
    });
    expect(() => normalizeAfterSaleEvidenceUpload("receipt.jpg", "image/png", bytes, key)).toThrowError(expect.objectContaining({ code: "AFTER_SALE_EVIDENCE_FORMAT_INVALID" }));
    expect(() => normalizeAfterSaleEvidenceUpload("../receipt.jpg", "image/jpeg", bytes, key)).toThrowError(expect.objectContaining({ code: "AFTER_SALE_EVIDENCE_INVALID" }));
    expect(() => normalizeAfterSaleEvidenceUpload("receipt.jpg", "image/jpeg", new Uint8Array(8), key)).toThrowError(expect.objectContaining({ code: "AFTER_SALE_EVIDENCE_INVALID" }));
  });

  it("requires the upload receipt and an authority re-read before reporting success", async () => {
    const read = vi.fn(async (path: string) => path.endsWith("/evidence") ? [accepted] : accepted);
    const upload = vi.fn(async () => ({ data: accepted, status: 201, idempotencyKey: key, idempotencyReplayed: false }));
    const client = createAfterSaleClient({ read, write: vi.fn(), upload }, "af210000-0000-4000-8000-000000000004", () => true);
    await expect(client.uploadEvidence(requestId, bytes, "image/jpeg", "receipt.jpg", key)).resolves.toMatchObject({ id: evidenceId, sha256: accepted.sha256 });
    expect(upload).toHaveBeenCalledWith(`/api/after-sales/${requestId}/evidence`, bytes, "image/jpeg", "receipt.jpg", key);
    expect(read).toHaveBeenLastCalledWith(`/api/after-sales/${requestId}/evidence`);
  });
});
