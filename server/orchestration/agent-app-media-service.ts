import { allowedMediaPathPrefix } from "../context/ai-media-path.ts";
import { createHash, randomBytes } from "node:crypto";
import type { CardThumbnailer } from "../integrations/creative-agent-image-thumbnailer.ts";
import { agentMediaSnapshot, agentMediaTokenHash, type AgentMediaGrant, type AgentMediaRepository, type AgentMediaSource } from "../context/agent-app-media.ts";
import { privateResultError, privateResultId, type PrivateResultReader, type PrivateResultRecord } from "../context/ai-private-result.ts";
import { assertPrivateStorageIdentity } from "../context/ai-private-storage-identity.ts";
import { readAuthorizedAgentMedia } from "./agent-media-read.ts";

const CARD_CACHE_ENTRIES = 64;
export function createAgentMediaService(repository: AgentMediaRepository, reader: PrivateResultReader, configuration: { readonly origin: string; readonly pathPrefix?: string; readonly ttlMs: number; readonly timeoutMs: number },
  thumbnailer?: CardThumbnailer) {
  // Card JPEGs keyed by the exact source bytes: a changed or re-approved source never serves an old card.
  const cards = new Map<string, Uint8Array>();
  const origin = new URL(configuration.origin).origin, ttlMs = configuration.ttlMs, timeoutMs = configuration.timeoutMs;
  const pathPrefix = configuration.pathPrefix ?? "";
  if (configuration.origin !== origin || !origin.startsWith("https://") || !Number.isSafeInteger(ttlMs) || ttlMs < 60000 || ttlMs > 3600000
    || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000 || !allowedMediaPathPrefix(origin, pathPrefix)) throw privateResultError("AI_AGENT_MEDIA_CONFIGURATION_INVALID", 500);
  async function issue(viewerId: string, source: AgentMediaSource, modelId: string | null) {
    await repository.assertViewer(privateResultId(viewerId));
    const current = modelId ? (await repository.model(viewerId, modelId))?.source : "generationId" in source ? await repository.source(source.userId, source.generationId) : undefined;
    if (!current || agentMediaSnapshot(source) !== agentMediaSnapshot(current) || (!modelId && viewerId !== source.userId)) throw privateResultError();
    assertPrivateStorageIdentity(source.storageIdentity, reader.storageIdentity);
    const token = randomBytes(32).toString("base64url"), expiresAt = new Date(Math.min(Date.now() + ttlMs, source.expiresAt === null ? Infinity : Date.parse(source.expiresAt))).toISOString();
    const grant: AgentMediaGrant = { viewerId, source, modelId, expiresAt };
    await repository.saveGrant(agentMediaTokenHash(token), grant);
    await repository.authorizeGrant(agentMediaTokenHash(token));
    return { url: `${origin}${pathPrefix}/api/ai/agent-media/content?access_token=${token}`, expiresAt };
  }
  return {
    issuer: { issue: (source: PrivateResultRecord) => issue(source.userId, Object.freeze({ ...source }), null) },
    models: { async resolve(userId: string, id: string) { const model = await repository.model(userId, id); return model ? issue(userId, model.source, model.id) : null; } },
    listModels: repository.listModels,
    preflight: repository.preflight,
    async readModel(userId: string, modelId: string, signal: AbortSignal) {
      return readAuthorizedAgentMedia(async () => {
        const model = await repository.model(userId, modelId); if (!model) throw privateResultError(); return model.source;
      }, reader, signal, timeoutMs);
    },
    /** Authorized exactly as readModel (viewer, approval, source snapshot, expiry); only the bytes shrink. */
    async readModelCard(userId: string, modelId: string, signal: AbortSignal) {
      const original = await readAuthorizedAgentMedia(async () => {
        const model = await repository.model(userId, modelId); if (!model) throw privateResultError(); return model.source;
      }, reader, signal, timeoutMs);
      if (!thumbnailer) return original;
      const key = `${privateResultId(modelId)}:${createHash("sha256").update(original.bytes).digest("hex")}`;
      let card = cards.get(key);
      if (!card) {
        try { card = await thumbnailer.thumbnail(original.bytes, original.contentType, signal); }
        catch (error) {
          signal.throwIfAborted();
          // The card still shows: the original is the same authorized image, only larger.
          console.warn(JSON.stringify({ event: "agent_model_card_thumbnail_failed", code: error && typeof error === "object" && "code" in error ? String(error.code) : "unknown" }));
          return original;
        }
        cards.set(key, card);
        while (cards.size > CARD_CACHE_ENTRIES) cards.delete(cards.keys().next().value!);
      }
      return { bytes: card, contentType: "image/jpeg", expiresAt: original.expiresAt };
    },
    async read(token: string, signal: AbortSignal) {
      if (!/^[A-Za-z0-9_-]{43}$/u.test(token) || Buffer.from(token, "base64url").toString("base64url") !== token) throw privateResultError();
      const hash = agentMediaTokenHash(token);
      // Both authority checks include grant expiry, viewer, catalog revocation and the exact source object.
      let grant: AgentMediaGrant | undefined;
      const result = await readAuthorizedAgentMedia(async () => {
        const current = await repository.authorizeGrant(hash);
        if (grant && (grant.viewerId !== current.viewerId || grant.modelId !== current.modelId || grant.expiresAt !== current.expiresAt)) throw privateResultError();
        grant = current; return current.source;
      }, reader, signal, timeoutMs);
      return { ...result, expiresAt: grant!.expiresAt };
    },
  };
}
