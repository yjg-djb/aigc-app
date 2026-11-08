import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createDisplayAgentArtifactAdapter } from "../../server/integrations/display-agent-artifact-adapter.ts";
import type { DisplaySubmission } from "../../server/context/display-agent-submission.ts";
import { displayResultWire } from "../fixtures/display-agent-result.ts";

function fixture() {
  const userId = randomUUID(), projectId = randomUUID(), film = randomUUID(), vehicle = randomUUID(), item = randomUUID();
  const vehicleHash = "b".repeat(64), filmHash = "a".repeat(64), id = randomUUID();
  const intent = { mode: "vehicle_product_v1", projectId, item: { source: "favorite", id: film },
    vehicle: { id: vehicle, sha256: vehicleHash, revision: "v1" }, scene: "自然光" };
  const body = { user_id: userId, project_id: projectId,
    vehicle_catalog_film: { contract_version: "vehicle_catalog_film_v1", item_id: item, content_sha256: filmHash,
      image: { url: "https://assets.example/film.png", mime_type: "image/png" } },
    vehicle_transfer: { contract_version: "vehicle_transfer_v1", content_sha256: vehicleHash,
      asset: { url: "https://assets.example/vehicle.png", mime_type: "image/png" } },
    options: { auto_select_outputs: false, generate_model_display: false, generate_poster: false, generate_scene: true, scene_description: "自然光" } };
  const requestBody = JSON.stringify(body);
  const submission: DisplaySubmission = { userId, projectId, generationId: id, scopeHash: "c".repeat(64), idempotencyKey: id,
    intentJson: JSON.stringify(intent), requestBody, requestFingerprint: createHash("sha256").update(requestBody).digest("hex"),
    designReferenceExpiresAt: new Date(Date.now() + 60000).toISOString(), state: "bound", dispatchToken: randomUUID(), taskId: randomUUID() };
  const wire = displayResultWire(submission);
  const proof = { same_vehicle: true, vehicle_reference_sufficient: true, film_design_preserved: true, film_placement_valid: true };
  const result = { ...wire.result, source: body.vehicle_catalog_film.image, vehicle_catalog_film: body.vehicle_catalog_film,
    vehicle_transfer: body.vehicle_transfer, plan: { product_family: "vehicle_wrap", subcategory: "body_wrap" },
    reviews: wire.result.reviews.map(review => ({ ...review, vehicle_transfer: proof })) };
  return { submission, body, wire, result, adapter: createDisplayAgentArtifactAdapter({ allowedOrigins: ["https://assets.example"], retentionMs: 60000, fetcher: wire.fetcher }) };
}

describe("vehicle product publication", () => {
  it("accepts only the original film and vehicle with complete review", async () => {
    const x = fixture();
    const result = await x.adapter.read(x.submission, { ...x.wire.snapshot, result: x.result }, new AbortController().signal);
    expect(result.assets).toHaveLength(1); expect(result.assets[0]!.kind).toBe("scene"); expect(x.wire.fetcher).toHaveBeenCalledOnce();
  });
  it("does not download an unverified vehicle or a changed product", async () => {
    const x = fixture();
    const badReview = { ...x.result, reviews: x.result.reviews.map(review => ({ ...review, vehicle_transfer: { ...review.vehicle_transfer, same_vehicle: false } })) };
    await expect(x.adapter.read(x.submission, { ...x.wire.snapshot, result: badReview }, new AbortController().signal)).rejects.toThrow();
    const badFilm = { ...x.result, vehicle_catalog_film: { ...x.result.vehicle_catalog_film, item_id: randomUUID() } };
    await expect(x.adapter.read(x.submission, { ...x.wire.snapshot, result: badFilm }, new AbortController().signal)).rejects.toThrow();
    const badVehicle = { ...x.result, vehicle_transfer: { ...x.result.vehicle_transfer, content_sha256: "d".repeat(64) } };
    await expect(x.adapter.read(x.submission, { ...x.wire.snapshot, result: badVehicle }, new AbortController().signal)).rejects.toThrow();
    expect(x.wire.fetcher).not.toHaveBeenCalled();
  });
});
