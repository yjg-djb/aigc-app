import { createHash } from "node:crypto";
import { privateResultError, privateResultKey, validatePrivateResult, type PrivateResultRecord } from "./ai-private-result.ts";
import { requirePrivateStorageIdentity } from "./ai-private-storage-identity.ts";
import { companyAssetSnapshot, type CompanyAssetRecord } from "./agent-company-asset.ts";

export type AgentMediaSource = PrivateResultRecord | CompanyAssetRecord;

export interface AgentMediaGrant {
  readonly viewerId: string;
  readonly source: AgentMediaSource;
  readonly modelId: string | null;
  readonly expiresAt: string;
}
export interface AgentSystemModel { readonly id: string; readonly title: string; readonly source: AgentMediaSource; }
export interface AgentMediaRepository {
  assertViewer(userId: string): Promise<void>;
  source(userId: string, generationId: string): Promise<PrivateResultRecord>;
  model(userId: string, modelId: string): Promise<AgentSystemModel | null>;
  listModels(userId: string, after?: string): Promise<readonly { readonly id: string; readonly title: string }[]>;
  saveGrant(tokenSha256: string, grant: AgentMediaGrant): Promise<void>;
  authorizeGrant(tokenSha256: string): Promise<AgentMediaGrant>;
  preflight(signal: AbortSignal): Promise<void>;
}
export interface AgentMediaAccess {
  read(token: string, signal: AbortSignal): Promise<{ readonly bytes: Uint8Array; readonly contentType: string; readonly expiresAt: string }>;
  readModel(userId: string, modelId: string, signal: AbortSignal): Promise<{ readonly bytes: Uint8Array; readonly contentType: string; readonly expiresAt: string }>;
  /** The same authorized read, as a small JPEG for list cards (the original when no thumbnailer is configured). */
  readModelCard(userId: string, modelId: string, signal: AbortSignal): Promise<{ readonly bytes: Uint8Array; readonly contentType: string; readonly expiresAt: string }>;
  listModels(userId: string, after?: string): Promise<readonly { readonly id: string; readonly title: string }[]>;
}

/** Canonical, complete object identity, including storage destination and original retention. */
export function agentMediaSnapshot(source: AgentMediaSource): string {
  if ("assetId" in source) return companyAssetSnapshot(source);
  const value = validatePrivateResult(source);
  requirePrivateStorageIdentity(value.storageIdentity);
  if (source.objectKey !== privateResultKey(value)) throw privateResultError();
  return JSON.stringify({ ...value, objectKey: source.objectKey });
}
export const agentMediaTokenHash = (token: string) => createHash("sha256").update(token).digest("hex");
