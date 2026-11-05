import { describe, expect, it, vi } from "vitest";
import { createDisplayVehicleReferenceService, type DisplayVehicleReference } from "../../server/orchestration/display-vehicle-reference-service.ts";

const owner = "a7000000-0000-4000-8000-000000000001";
const vehicleId = "a7000000-0000-4000-8000-000000000002";
const other = "a7000000-0000-4000-8000-000000000003";
const now = Date.parse("2026-11-05T00:00:00.000Z");
const expiry = new Date(now + 120_000).toISOString();
const base = (): DisplayVehicleReference => ({ id: vehicleId, kind: "personal", ownerId: owner,
  revision: "v1", sha256: "a".repeat(64), mimeType: "image/png", byteLength: 300, expiresAt: expiry });

function setup(first: DisplayVehicleReference | null = base(), second: DisplayVehicleReference | null = first) {
  const resolve = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
  const issue = vi.fn(async () => ({ url: "https://media.example/image?token=short", expiresAt: expiry, sha256: "a".repeat(64) }));
  return { resolve, issue, service: createDisplayVehicleReferenceService({ resolve }, { issue }, () => now) };
}

describe("display vehicle reference authorization", () => {
  it("binds the signed reference to the owner, exact bytes and expiry", async () => {
    const h = setup(), result = await h.service.prepare(owner, vehicleId);
    expect(result.reference).toEqual(base());
    expect(result.url).toBe("https://media.example/image?token=short");
    expect(h.resolve).toHaveBeenCalledTimes(2);
    expect(h.issue).toHaveBeenCalledWith(owner, base());
  });
  it("accepts an approved platform vehicle without a personal owner", async () => {
    const reference = { ...base(), kind: "platform" as const, ownerId: null };
    expect((await setup(reference).service.prepare(owner, vehicleId)).reference).toEqual(reference);
  });
  it.each([null, { ...base(), ownerId: other }, { ...base(), expiresAt: new Date(now).toISOString() }])
  ("rejects unavailable, foreign and expired references before issuing a grant", async value => {
    const h = setup(value);
    await expect(h.service.prepare(owner, vehicleId)).rejects.toMatchObject({ code: "AI_DISPLAY_VEHICLE_UNAVAILABLE" });
    expect(h.issue).not.toHaveBeenCalled();
  });
  it.each([null, { ...base(), sha256: "b".repeat(64) }, { ...base(), revision: "v2" }])
  ("rejects revocation or changed bytes during grant issuance", async value => {
    await expect(setup(base(), value).service.prepare(owner, vehicleId)).rejects.toMatchObject({ code: "AI_DISPLAY_VEHICLE_UNAVAILABLE" });
  });
  it("rejects an incorrectly scoped grant", async () => {
    const h = setup();
    h.issue.mockResolvedValueOnce({ url: "https://media.example/image", expiresAt: expiry, sha256: "b".repeat(64) });
    await expect(h.service.prepare(owner, vehicleId)).rejects.toMatchObject({ code: "AI_DISPLAY_VEHICLE_UNAVAILABLE" });
  });
});
