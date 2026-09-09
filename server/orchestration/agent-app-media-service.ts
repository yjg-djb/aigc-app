import { randomBytes } from "node:crypto";
import { agentMediaSnapshot, agentMediaTokenHash, type AgentMediaGrant, type AgentMediaRepository } from "../context/agent-app-media.ts";
import { privateResultError, privateResultId, type PrivateResultReader, type PrivateResultRecord } from "../context/ai-private-result.ts";
import { assertPrivateStorageIdentity } from "../context/ai-private-storage-identity.ts";
import { createPrivateResultReadService } from "./ai-private-result-service.ts";

export function createAgentMediaService(repository: AgentMediaRepository, reader: PrivateResultReader, configuration: { readonly origin: string; readonly ttlMs: number; readonly timeoutMs: number }) {
  const origin = new URL(configuration.origin).origin, ttlMs = configuration.ttlMs, timeoutMs = configuration.timeoutMs;
  if (configuration.origin !== origin || !origin.startsWith("https://") || !Number.isSafeInteger(ttlMs) || ttlMs < 60000 || ttlMs > 3600000
    || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000) throw privateResultError("AI_AGENT_MEDIA_CONFIGURATION_INVALID", 500);
  async function issue(viewerId: string, source: PrivateResultRecord, modelId: string | null) {
    await repository.assertViewer(privateResultId(viewerId));
    const current = await repository.source(source.userId, source.generationId);
    if (agentMediaSnapshot(source) !== agentMediaSnapshot(current) || (!modelId && viewerId !== source.userId)) throw privateResultError();
    assertPrivateStorageIdentity(source.storageIdentity, reader.storageIdentity);
    const token = randomBytes(32).toString("base64url"), expiresAt = new Date(Math.min(Date.now() + ttlMs, Date.parse(source.expiresAt))).toISOString();
    const grant: AgentMediaGrant = { viewerId, source, modelId, expiresAt };
    await repository.saveGrant(agentMediaTokenHash(token), grant);
    await repository.authorizeGrant(agentMediaTokenHash(token));
    return { url: `${origin}/api/ai/agent-media/content?access_token=${token}`, expiresAt };
  }
  return {
    issuer: { issue: (source: PrivateResultRecord) => issue(source.userId, Object.freeze({ ...source }), null) },
    models: { async resolve(userId: string, id: string) { const model = await repository.model(userId, id); return model ? issue(userId, model.source, model.id) : null; } },
    listModels: repository.listModels,
    preflight: repository.preflight,
    async readModel(userId: string, modelId: string, signal: AbortSignal) {
      const initial = await repository.model(userId, modelId); if (!initial) throw privateResultError();
      const service = createPrivateResultReadService({ async authorize() {
        const model = await repository.model(userId, modelId); if (!model) throw privateResultError(); return model.source;
      } }, reader, timeoutMs);
      return service.read(initial.source.userId, initial.source.generationId, signal);
    },
    async read(token: string, signal: AbortSignal) {
      if (!/^[A-Za-z0-9_-]{43}$/u.test(token) || Buffer.from(token, "base64url").toString("base64url") !== token) throw privateResultError();
      const hash = agentMediaTokenHash(token);
      // Both authority checks include grant expiry, viewer, catalog revocation and the exact source object.
      let grant: AgentMediaGrant | undefined;
      const service = createPrivateResultReadService({ async authorize() {
        const current = await repository.authorizeGrant(hash);
        if (grant && (grant.viewerId !== current.viewerId || grant.modelId !== current.modelId || grant.expiresAt !== current.expiresAt)) throw privateResultError();
        grant = current; return current.source;
      } }, reader, timeoutMs);
      // Initial lookup provides the source identity; the bounded read repeats it before IO and before returning bytes.
      const initial = await repository.authorizeGrant(hash); grant = initial;
      const result = await service.read(initial.source.userId, initial.source.generationId, signal);
      return { ...result, expiresAt: initial.expiresAt };
    },
  };
}
