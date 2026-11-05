import { describe, expect, it, vi } from "vitest";
import type { Material } from "../../server/context/creative-material.ts";
import { createDisplayVehicleMaterialAdapter } from "../../server/orchestration/display-vehicle-material-adapter.ts";

const owner="a7000000-0000-4000-8000-000000000001", id="a7000000-0000-4000-8000-000000000002";
const image = (): Material => ({ id, ownerId: owner, name: "我的车", contentType: "image/png", byteLength: 300,
  md5: "b".repeat(32), sha256: "a".repeat(64), objectKey: "private-key", publicUrl: "https://example.invalid/public", state: "ready" });
function harness(first: Material = image(), second: Material = first) {
  const owned=vi.fn().mockResolvedValueOnce(first).mockResolvedValue(second);
  const preview=vi.fn().mockResolvedValue({ previewUrl: "https://example.invalid/preview?token=private", previewExpiresAt: "2027-01-01T00:00:00Z" });
  return { owned, preview, ...createDisplayVehicleMaterialAdapter({ owned }, { preview }) };
}
describe("personal vehicle material adapter", () => {
  it("resolves only an owned ready image and issues its private preview grant", async () => {
    const h=harness(), ref=await h.repository.resolve(owner,id);
    expect(ref).toMatchObject({ id, ownerId: owner, kind: "personal", revision: image().sha256 });
    const grant=await h.issuer.issue(owner,ref!);
    expect(grant.url).toContain("/preview?");expect(grant.sha256).toBe(image().sha256);
    expect(h.preview).toHaveBeenCalledWith(owner,id);
  });
  it.each([{ ...image(), ownerId: "a7000000-0000-4000-8000-000000000003" }, { ...image(), state: "reserved" as const },
    { ...image(), sha256: null }, { ...image(), contentType: "video/mp4" as const }])("rejects foreign, incomplete and non-image material", async material => {
    await expect(harness(material).repository.resolve(owner,id)).rejects.toThrow();
  });
  it("rejects changes between snapshot and grant", async () => {
    const h=harness(), ref=await h.repository.resolve(owner,id);
    h.owned.mockResolvedValueOnce({ ...image(), sha256: "c".repeat(64) });
    await expect(h.issuer.issue(owner,ref!)).rejects.toThrow();expect(h.preview).not.toHaveBeenCalled();
  });
});
