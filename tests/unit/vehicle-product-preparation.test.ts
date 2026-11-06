import { describe, expect, it, vi } from "vitest";
import { captureVehicleProductIntent, type VehicleDisplaySource } from "../../server/context/vehicle-product-display.ts";
import { createVehicleProductPreparationService } from "../../server/orchestration/vehicle-product-preparation-service.ts";

const user = "80000000-0000-4000-8000-000000000001", projectId = "80000000-0000-4000-8000-000000000002";
const id = "80000000-0000-4000-8000-000000000003", vehicleId = "80000000-0000-4000-8000-000000000004";
const productKey = "80000000-0000-4000-8000-000000000005", generation = "80000000-0000-4000-8000-000000000006";
const now = Date.parse("2026-01-01T00:00:00Z"), expiry = "2026-01-01T00:05:00.000Z", filmHash = "a".repeat(64), carHash = "b".repeat(64);
const intent = (source: "work" | "favorite" | "cart") => ({ mode: "vehicle_product_v1" as const, projectId,
  item: { source, id }, vehicle: { id: vehicleId, sha256: carHash, revision: "v1" }, scene: "自然光" });

function fixture(source: "work" | "favorite" | "cart") {
  const asset: VehicleDisplaySource["asset"] = source === "work" ? { kind: "private_result", record: {
    generationId: id, userId: user, sha256: filmHash, byteLength: 1, contentType: "image/png", expiresAt: expiry, objectKey: "private" } }
    : { kind: "catalog", url: "https://catalog.synthetic.invalid/product.png" };
  const value: VehicleDisplaySource = { source, id, productKey, productId: null, variantId: null, title: "车身贴膜", asset, snapshotJson: "immutable-snapshot" };
  const sources = { admitted: vi.fn(async () => value), resolve: vi.fn(async () => value) };
  const media = { source: vi.fn(async () => ({ url: "https://assets.synthetic.invalid/film", sha256: filmHash,
    contentType: "image/png" as const, expiresAt: expiry })) };
  const vehicles = { prepare: vi.fn(async () => ({ url: "https://assets.synthetic.invalid/car", expiresAt: expiry,
    reference: { id: vehicleId, kind: "platform" as const, ownerId: null, revision: "v1", sha256: carHash,
      mimeType: "image/png" as const, byteLength: 1, expiresAt: null } })), assertCurrent: vi.fn(async () => ({
    id: vehicleId, kind: "platform" as const, ownerId: null, revision: "v1", sha256: carHash,
    mimeType: "image/png" as const, byteLength: 1, expiresAt: null })) };
  return { value, sources, media, vehicles, service: createVehicleProductPreparationService(sources, media, vehicles, () => now) };
}

describe("vehicle product preparation", () => {
  it.each(["work", "favorite", "cart"] as const)("creates the same body-film model contract for %s", async source => {
    const f = fixture(source), prepared = await f.service.prepare(user, generation, intent(source));
    const body = JSON.parse(prepared.body);
    expect(body).toMatchObject({ user_id: user, project_id: projectId,
      vehicle_catalog_film: { contract_version: "vehicle_catalog_film_v1", item_id: productKey, content_sha256: filmHash },
      vehicle_transfer: { contract_version: "vehicle_transfer_v1", content_sha256: carHash },
      options: { generate_scene: true, generate_model_display: false, generate_poster: false, scene_description: "自然光" } });
    expect(body).not.toHaveProperty("design_brief"); expect(prepared.designReferenceExpiresAt).toBe(expiry);
    expect(f.sources.resolve).toHaveBeenCalledTimes(2); expect(f.sources.admitted).toHaveBeenCalledTimes(2);
    expect(f.vehicles.assertCurrent).toHaveBeenCalledOnce();
  });
  it("rejects an admitted source belonging to a different selected item", async () => {
    const f = fixture("favorite"); f.sources.admitted.mockResolvedValueOnce({ ...f.value, id: vehicleId });
    await expect(f.service.prepare(user, generation, intent("favorite"))).rejects.toMatchObject({ code: "AI_VEHICLE_ADMISSION_REQUIRED" });
    expect(f.media.source).not.toHaveBeenCalled();
  });
  it("rejects a product changed during materialization", async () => {
    const f = fixture("cart"); f.sources.resolve.mockResolvedValueOnce(f.value).mockResolvedValueOnce({ ...f.value, snapshotJson: "changed" });
    await expect(f.service.prepare(user, generation, intent("cart"))).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_CHANGED" });
  });
  it("rejects a work image whose bytes do not match the admitted work", async () => {
    const f = fixture("work"); f.media.source.mockResolvedValueOnce({ url: "https://assets.synthetic.invalid/film", sha256: "c".repeat(64), contentType: "image/png", expiresAt: expiry });
    await expect(f.service.prepare(user, generation, intent("work"))).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_CHANGED" });
    expect(f.vehicles.prepare).not.toHaveBeenCalled();
  });
  it("rejects a different vehicle revision", async () => {
    const f = fixture("favorite"); const picked = intent("favorite"); picked.vehicle.revision = "old";
    await expect(f.service.prepare(user, generation, picked)).rejects.toMatchObject({ code: "AI_DISPLAY_VEHICLE_UNAVAILABLE" });
  });
  it("rejects extra product or scene fields and invalid vehicle hashes", () => {
    expect(() => captureVehicleProductIntent({ ...intent("cart"), item: { ...intent("cart").item, second: id } })).toThrow();
    expect(() => captureVehicleProductIntent({ ...intent("cart"), vehicle: { ...intent("cart").vehicle, sha256: "bad" } })).toThrow();
  });
});
