import { isUint8Array } from "node:util/types";
import { captureCompanyAsset, companyAssetSnapshot, type CompanyAssetDescriptor } from "../context/agent-company-asset.ts";
import { captureAgentPrivateReceipt, type AgentPrivateReviewPort } from "../context/creative-agent-private-result.ts";
import { privateResultId, type PrivateResultDescriptor } from "../context/ai-private-result.ts";
import { safetyError, safetyHash, type SafetyReviewInput, type SafetyReviewJournal, type SafetyReviewProvider } from "../context/agent-safety-review.ts";
import type { PersonPhotoReviewInput } from "../context/try-on-person-media.ts";

/** One durable submission per exact asset/policy; unknown synchronous replies require reconciliation, not another paid POST. */
export function createAgentSafetyReviewService(journal: SafetyReviewJournal, provider: SafetyReviewProvider, options: { readonly maxCalls: number; readonly acceptanceId: string }) {
  const scopeHash = provider.scopeHash, policyVersion = provider.policyVersion, maxCalls = options.maxCalls, acceptanceId = options.acceptanceId;
  const validate = (received: Uint8Array, metadata: Pick<PrivateResultDescriptor, "sha256" | "byteLength" | "contentType">) => {
    if (!isUint8Array(received) || received.byteLength < 16 || received.byteLength > 7000000 || metadata.byteLength !== received.byteLength) throw safetyError("AI_SAFETY_IMAGE_SIZE_INVALID", 422);
    const bytes = Buffer.from(received);
    const signature = metadata.contentType === "image/png" ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : metadata.contentType === "image/jpeg" ? bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
        : metadata.contentType === "image/webp" && bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP";
    if (!signature || safetyHash(bytes) !== metadata.sha256) throw safetyError("AI_SAFETY_IMAGE_INVALID", 422); return bytes;
  };
  async function run(input: SafetyReviewInput, bytes: Uint8Array, signal: AbortSignal) {
    signal.throwIfAborted(); const claim = await journal.claim(input, maxCalls); signal.throwIfAborted();
    if (claim.result) return claim.result;
    if (!claim.acquired) throw safetyError("AI_SAFETY_RESPONSE_UNKNOWN");
    let result;
    try { result = await provider.review(input.dataId, bytes, signal); }
    catch { await journal.uncertain(input, claim.token); throw safetyError("AI_SAFETY_RESPONSE_UNKNOWN"); }
    await journal.complete(input, claim.token, result); return result;
  }
  const review: AgentPrivateReviewPort["review"] = async (metadata, received, signal) => {
    const captured = captureAgentPrivateReceipt({ ...metadata, reviewId: "pending", reviewPolicy: "pending" }), bytes = validate(received, captured);
    // Retention is not part of audit identity: re-downloading the same original image may have a new local expiry.
    const binding = { userId: captured.userId, generationId: captured.generationId, projectId: captured.projectId, taskId: captured.taskId,
      scopeHash: captured.scopeHash, idempotencyKey: captured.idempotencyKey, requestFingerprint: captured.requestFingerprint,
      artifactId: captured.artifactId, providerRequestId: captured.providerRequestId, sha256: captured.sha256, byteLength: captured.byteLength, contentType: captured.contentType };
    await journal.assertAcceptance(acceptanceId, scopeHash); signal.throwIfAborted();
    const dataId = safetyHash(JSON.stringify({ scopeHash, generationId: binding.generationId, artifactId: binding.artifactId }));
    return run({ dataId, scopeHash, inputSha256: safetyHash(JSON.stringify(binding)), purpose: "asset", sha256: captured.sha256, policyVersion }, bytes, signal);
  };
  return {
    review,
    scopeHash, policyVersion,
    async reviewPersonal(input: PersonPhotoReviewInput, received: Uint8Array, signal: AbortSignal) {
      // Copy the caller's authority and bytes before the asynchronous acceptance
      // check. Neither may be rebound while that database operation is pending.
      const captured = Object.freeze({ ...input });
      if (captured.scopeHash !== scopeHash || captured.policyVersion !== policyVersion || captured.purpose !== "personal_photo"
        || typeof captured.dataId !== "string" || !/^[a-f0-9]{64}$/u.test(captured.dataId)
        || typeof captured.inputSha256 !== "string" || !/^[a-f0-9]{64}$/u.test(captured.inputSha256)
        || !isUint8Array(received) || received.byteLength < 16 || received.byteLength > 7000000)
        throw safetyError("AI_SAFETY_BINDING_CONFLICT");
      const original = Buffer.from(received);
      const contentType = original.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? "image/png"
        : original.subarray(0, 3).equals(Buffer.from([255, 216, 255])) ? "image/jpeg" : "image/webp";
      const bytes = validate(original, { contentType, sha256: captured.sha256, byteLength: original.byteLength });
      await journal.assertAcceptance(acceptanceId, scopeHash); signal.throwIfAborted();
      return run(captured, bytes, signal);
    },
    async reviewCompany(metadata: CompanyAssetDescriptor, received: Uint8Array, signal: AbortSignal) {
      const source = captureCompanyAsset(metadata), bytes = validate(received, source);
      await journal.assertAcceptance(acceptanceId, scopeHash); signal.throwIfAborted();
      const dataId = safetyHash(JSON.stringify({ scopeHash, companyAssetId: source.assetId, userId: source.userId }));
      const result = await run({ dataId, scopeHash, inputSha256: safetyHash(companyAssetSnapshot(source)), purpose: "company_asset", sha256: source.sha256, policyVersion }, bytes, signal);
      return { dataId, ...result };
    },
    async preflight(signal: AbortSignal) { signal.throwIfAborted(); await journal.assertAcceptance(acceptanceId, scopeHash); signal.throwIfAborted(); },
    /** Explicit operator acceptance operation; never called by host startup. Counts against the same finite allowance. */
    async probe(probeId: string, received: Uint8Array, contentType: PrivateResultDescriptor["contentType"], signal: AbortSignal) {
      privateResultId(probeId); const bytes = validate(received, { sha256: safetyHash(received), byteLength: received.byteLength, contentType });
      const binding = { probeId, sha256: safetyHash(bytes), byteLength: bytes.byteLength, contentType };
      const dataId = safetyHash(JSON.stringify({ scopeHash, probeId }));
      const result = await run({ dataId, scopeHash, inputSha256: safetyHash(JSON.stringify(binding)), purpose: "probe", sha256: binding.sha256, policyVersion }, bytes, signal);
      return { dataId, ...result };
    },
  };
}
