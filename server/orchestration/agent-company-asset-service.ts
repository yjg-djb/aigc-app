import { isUint8Array } from "node:util/types";
import { captureCompanyAsset, companyAssetSnapshot, type CompanyAssetDescriptor, type CompanyAssetRecord, type CompanyAssetStore } from "../context/agent-company-asset.ts";
import type { PrivateObjectCleaner } from "../context/ai-private-cleanup.ts";
import { assertPrivateStorageIdentity } from "../context/ai-private-storage-identity.ts";
import { safetyError, safetyHash, type SafetyDecision } from "../context/agent-safety-review.ts";

export interface CompanyAssetRepository {
  prepare(source: CompanyAssetRecord): Promise<string>;
  beginWrite(source: CompanyAssetRecord, dataId: string): Promise<boolean>;
  publish(source: CompanyAssetRecord): Promise<CompanyAssetRecord>;
  authorize(userId: string, assetId: string): Promise<CompanyAssetRecord>;
  revoke(userId: string, assetId: string): Promise<void>;
  claimCleanup(): Promise<{ source: CompanyAssetRecord; token: string } | null>;
  finishCleanup(source: CompanyAssetRecord, token: string): Promise<void>;
}
export interface CompanyAssetReview {
  reviewCompany(source: CompanyAssetDescriptor, bytes: Uint8Array, signal: AbortSignal): Promise<SafetyDecision & { readonly dataId: string }>;
}
/** Trusted operator port. Rights references are supplied by the catalog owner, never accepted from an App upload route. */
export function createCompanyAssetService(repository: CompanyAssetRepository, storage: CompanyAssetStore & PrivateObjectCleaner, review: CompanyAssetReview) {
  return {
    async ingest(input: CompanyAssetDescriptor, received: Uint8Array, signal: AbortSignal) {
      signal.throwIfAborted(); const source = captureCompanyAsset(input);
      assertPrivateStorageIdentity(source.storageIdentity, storage.storageIdentity);
      if (!isUint8Array(received) || received.byteLength !== source.byteLength) throw safetyError("AI_COMPANY_ASSET_CONTENT_INVALID", 422);
      const bytes = Buffer.from(received);
      if (safetyHash(bytes) !== source.sha256) throw safetyError("AI_COMPANY_ASSET_CONTENT_INVALID", 422);
      const state = await repository.prepare(source); signal.throwIfAborted();
      let acquired = false;
      if (state === "prepared") {
        const decision = await review.reviewCompany(source, bytes, signal); signal.throwIfAborted();
        if (decision.decision !== "allow" || decision.sha256 !== source.sha256) throw safetyError("AI_COMPANY_ASSET_REVIEW_REQUIRED", 422);
        acquired = await repository.beginWrite(source, decision.dataId);
      }
      signal.throwIfAborted();
      if (acquired) {
        const stored = await storage.writeCompanyAsset(source, bytes, { signal });
        if (companyAssetSnapshot(stored) !== companyAssetSnapshot(source)) throw safetyError("AI_COMPANY_ASSET_CONTENT_INVALID", 502);
      } else {
        // Persisted write intent is never redispatched, including after process death or a lost receipt.
        const stored = await storage.read(source.objectKey, { signal, maxBytes: source.byteLength, storageIdentity: source.storageIdentity });
        if (stored.byteLength !== source.byteLength || safetyHash(stored) !== source.sha256) throw safetyError("AI_COMPANY_ASSET_CONTENT_INVALID", 502);
      }
      signal.throwIfAborted(); return repository.publish(source);
    },
    revoke: repository.revoke,
    async cleanupNext(signal: AbortSignal) {
      signal.throwIfAborted(); const claim = await repository.claimCleanup(); if (!claim) return false;
      signal.throwIfAborted(); assertPrivateStorageIdentity(claim.source.storageIdentity, storage.storageIdentity);
      const result = await storage.remove(claim.source.objectKey, signal, claim.source.storageIdentity);
      signal.throwIfAborted();
      if (result.objectKey !== claim.source.objectKey || result.outcome !== "absence_observed") throw safetyError("AI_COMPANY_CLEANUP_RECEIPT_INVALID");
      await repository.finishCleanup(claim.source, claim.token); return true;
    },
  };
}
