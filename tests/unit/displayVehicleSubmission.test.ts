import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { AgentAppTaskRepository } from "../../server/context/agent-app-task.ts";
import { captureDisplayAgentCommand, displayIdentityDigest } from "../../server/context/display-agent-command.ts";
import { captureDisplayIntent, displayRequestFingerprint, validateDisplaySubmission } from "../../server/context/display-agent-submission.ts";
import { privateResultKey, type PrivateResultRecord } from "../../server/context/ai-private-result.ts";
import { createDisplayAgentPreparationService } from "../../server/orchestration/display-agent-preparation-service.ts";
import { createDisplayVehicleReferenceService } from "../../server/orchestration/display-vehicle-reference-service.ts";
import { createAgentAppTaskService } from "../../server/orchestration/agent-app-task-service.ts";
import { createDisplayAgentStagingAdapter } from "../../server/integrations/display-agent-staging-adapter.ts";
import { createDisplayAgentArtifactAdapter } from "../../server/integrations/display-agent-artifact-adapter.ts";
import { displayManifest, displayWire } from "../fixtures/display-agent-submission.ts";
import { displayResultWire } from "../fixtures/display-agent-result.ts";

function vehicleWire() {
  const { record, submission } = displayWire();
  const identity = { ...record.identity_fingerprint, specialist_skill_id: "category.vehicle_wrap.body_wrap", product_form: "汽车车身贴膜" };
  const digest = displayIdentityDigest(JSON.stringify(identity));
  const selected = { id: randomUUID(), sha256: "a".repeat(64), revision: "v1" };
  const selection = { confirmationId: record.handle.confirmation_id, sourceTaskId: record.handle.source_task_id,
    sourceTaskVersion: record.handle.source_task_version, identityFingerprintSha256: digest,
    outputs: ["scene"] as const, scene: "展厅" };
  const confirmed = { ...record, identity_fingerprint: identity,
    design_brief: { ...record.design_brief, identity_fingerprint: identity },
    handle: { ...record.handle, identity_fingerprint_sha256: digest } };
  const intent = captureDisplayIntent({ projectId: submission.projectId, selection, modelId: null, vehicle: selected });
  const command = captureDisplayAgentCommand({ userId: submission.userId, projectId: submission.projectId,
    selection, confirmedRecordJson: JSON.stringify(confirmed),
    vehicleReference: { url: "https://synthetic.invalid/car", sha256: selected.sha256, mimeType: "image/png" } });
  return { intent, command, confirmed, submission, selected };
}

describe("vehicle display submissions", () => {
  it("includes an independently authorized car reference with the original design", () => {
    const h = vehicleWire(), body = JSON.parse(h.command.body);
    expect(body.design_brief).toEqual(h.confirmed.design_brief);
    expect(body.vehicle_transfer).toEqual({ contract_version: "vehicle_transfer_v1",
      content_sha256: h.selected.sha256, asset: { url: "https://synthetic.invalid/car", mime_type: "image/png" } });
    const stored = { ...h.submission, intentJson: JSON.stringify(h.intent), requestBody: h.command.body,
      requestFingerprint: displayRequestFingerprint(h.command.body), designReferenceExpiresAt: h.command.designReferenceExpiresAt };
    expect(validateDisplaySubmission(stored, h.submission.userId)).toEqual(h.intent);
    const changed = JSON.parse(h.command.body); changed.vehicle_transfer.content_sha256 = "b".repeat(64);
    const altered = JSON.stringify(changed);
    expect(() => validateDisplaySubmission({ ...stored, requestBody: altered, requestFingerprint: displayRequestFingerprint(altered) }, h.submission.userId)).toThrow();
  });
  it("rejects vehicle input on a non-vehicle work and mismatched output modes", () => {
    const h = vehicleWire();
    const altered = { ...h.confirmed, identity_fingerprint: { ...h.confirmed.identity_fingerprint, specialist_skill_id: "category.jewelry.ring" } };
    expect(() => captureDisplayAgentCommand({ userId: h.submission.userId, projectId: h.submission.projectId,
      selection: h.intent.selection, confirmedRecordJson: JSON.stringify(altered), vehicleReference: { url: "https://synthetic.invalid/car", sha256: h.selected.sha256, mimeType: "image/png" } })).toThrow();
    expect(() => captureDisplayIntent({ ...h.intent, modelId: randomUUID() })).toThrow();
  });
  it("checks vehicle ownership and version and limits the command to the reference expiry", async () => {
    const h = vehicleWire(), generationId = randomUUID(), now = Date.now();
    const descriptor = { userId: h.submission.userId, generationId, sha256: "c".repeat(64), byteLength: 100,
      contentType: "image/png" as const, expiresAt: new Date(now + 600_000).toISOString() };
    const result: PrivateResultRecord = { ...descriptor, objectKey: privateResultKey(descriptor) };
    const confirmed = { ...h.confirmed, design_asset: { ...h.confirmed.design_asset, sha256: descriptor.sha256, expires_at: descriptor.expiresAt } };
    const source = { userId: h.submission.userId, projectId: h.submission.projectId, generationId, recordJson: JSON.stringify(confirmed) };
    const reference = { ...h.selected, kind: "personal" as const, ownerId: h.submission.userId, mimeType: "image/png" as const,
      byteLength: 200, expiresAt: new Date(now + 120_000).toISOString() };
    const expiresAt = new Date(now + 60_000).toISOString();
    const vehicle = createDisplayVehicleReferenceService({ async resolve() { return reference; } },
      { async issue() { return { url: "https://synthetic.invalid/car", sha256: h.selected.sha256, expiresAt }; } });
    const prep = createDisplayAgentPreparationService({ async resolve() { return source; } },
      { async authorize() { return result; } }, { async resolve() { return null; } }, vehicle);
    const prepared = await prep.prepare(h.submission.userId, h.submission.projectId, h.intent.selection, undefined, undefined, h.selected);
    expect(prepared.designReferenceExpiresAt).toBe(expiresAt);
    expect(JSON.parse(prepared.body).vehicle_transfer.content_sha256).toBe(h.selected.sha256);
    await expect(prep.assertVehicleAccess(h.submission.userId, { ...h.selected, revision: "v2" })).rejects.toThrow();
  });
  it("rejects an unavailable vehicle before admitting a billable task", async () => {
    const h = vehicleWire(), admit = vi.fn();
    const repository = { find: vi.fn().mockResolvedValue(null), admit } as unknown as AgentAppTaskRepository;
    const policy = { scopeHash: "a".repeat(64), provider: "provider", model: "model", priceVersion: "v1",
      credits: 1, dispatchTtlSeconds: 60, undeliveredPolicy: "hold_for_review_v1" as const };
    const service = createAgentAppTaskService(repository, { creative: policy, display: policy }, {
      verifyDesignSource: vi.fn(), assertModelAccess: vi.fn(), cancel: vi.fn(), readConfirmation: vi.fn(), confirm: vi.fn(),
    });
    await expect(service.create(h.submission.userId, "display", { idempotencyKey: randomUUID(),
      expectedPriceVersion: "v1", input: h.intent })).rejects.toMatchObject({ code: "AI_DISPLAY_VEHICLE_UNAVAILABLE" });
    expect(admit).not.toHaveBeenCalled();
  });
  it("checks explicit upstream vehicle capability before accepting a switch", async () => {
    let available = false;
    const fetcher: Parameters<typeof createDisplayAgentStagingAdapter>[1] = async () => Response.json({ ...displayManifest,
      vehicle_transfer: { version: "vehicle_transfer_v1", available } });
    const agent = createDisplayAgentStagingAdapter({ AI_ENGINE_ENABLED: "true", AI_ENGINE_BASE_URL: "https://synthetic.invalid/api/v1",
      AI_ENGINE_API_TOKEN: "synthetic-service-token-32-characters" }, fetcher);
    await expect(agent.preflightVehicleTransfer!()).rejects.toMatchObject({ code: "AI_DISPLAY_VEHICLE_UNAVAILABLE" });
    available = true;
    await expect(agent.preflightVehicleTransfer!()).resolves.toBeUndefined();
  });
  it("refuses a result without explicit vehicle and film review evidence", async () => {
    const h=vehicleWire(),stored={...h.submission,state:"bound" as const,taskId:randomUUID(),intentJson:JSON.stringify(h.intent),
      requestBody:h.command.body,requestFingerprint:displayRequestFingerprint(h.command.body),designReferenceExpiresAt:h.command.designReferenceExpiresAt};
    const result=displayResultWire(stored),adapter=createDisplayAgentArtifactAdapter({allowedOrigins:["https://assets.example"],retentionMs:60000,fetcher:result.fetcher});
    await expect(adapter.read(stored,result.snapshot,new AbortController().signal)).rejects.toThrow();
    Object.assign(result.result.reviews[0]!,{vehicle_transfer:{same_vehicle:true,vehicle_reference_sufficient:true,film_design_preserved:true,film_placement_valid:false}});
    await expect(adapter.read(stored,result.snapshot,new AbortController().signal)).rejects.toThrow();
    Object.assign(result.result.reviews[0]!,{vehicle_transfer:{same_vehicle:true,vehicle_reference_sufficient:true,film_design_preserved:true,film_placement_valid:true}});
    expect((await adapter.read(stored,result.snapshot,new AbortController().signal)).assets).toHaveLength(1);
  });
});
