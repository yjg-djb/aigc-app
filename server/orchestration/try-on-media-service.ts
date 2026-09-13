import { createHash } from "node:crypto";
import { agentMediaSnapshot, type AgentMediaRepository } from "../context/agent-app-media.ts";
import { tryOnError, type TryOnMediaPorts, type TryOnResolvedSource, type TryOnSource } from "../context/display-try-on.ts";
import type { PrivateResultReader } from "../context/ai-private-result.ts";
import type { createAgentMediaService } from "./agent-app-media-service.ts";
import type { createTryOnPersonMediaService } from "./try-on-person-media-service.ts";
import type { createTryOnCatalogImageReader } from "../integrations/try-on-catalog-image.ts";
import type { createTryOnSourceGrantService } from "./try-on-source-grant-service.ts";

type PrivateMedia = ReturnType<typeof createAgentMediaService>;
export function createTryOnMediaService(options: {
  readonly inspect: (user: string, source: TryOnSource, id: string) => Promise<TryOnResolvedSource>;
  readonly storage: PrivateResultReader;
  readonly media: PrivateMedia;
  readonly models: Pick<AgentMediaRepository, "model">;
  readonly personal: ReturnType<typeof createTryOnPersonMediaService>;
  readonly catalog: ReturnType<typeof createTryOnCatalogImageReader>;
  readonly issueSourceGrant: ReturnType<typeof createTryOnSourceGrantService>["issue"];
  readonly origin: string; readonly pathPrefix: string; readonly ttlMs: number;
}) {
  const changed = () => tryOnError("AI_TRY_ON_SOURCE_CHANGED", 409);
  async function readSource(user: string, source: TryOnSource, id: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const before = await options.inspect(user, source, id); signal.throwIfAborted();
    let result: { bytes: Uint8Array; contentType: "image/jpeg" | "image/png" | "image/webp"; sha256: string; expiresAt: string };
    if (before.asset.kind === "private_result") {
      const record = before.asset.record;
      const bytes = await options.storage.read(record.objectKey, { signal, maxBytes: record.byteLength, storageIdentity: record.storageIdentity });
      if (bytes.byteLength !== record.byteLength || createHash("sha256").update(bytes).digest("hex") !== record.sha256) throw changed();
      result = { bytes, contentType: record.contentType, sha256: record.sha256, expiresAt: record.expiresAt };
    } else result = { ...await options.catalog(before.asset.url, signal), expiresAt: new Date(Date.now() + options.ttlMs).toISOString() };
    const after = await options.inspect(user, source, id); signal.throwIfAborted();
    if (before.snapshotJson !== after.snapshotJson || Date.parse(result.expiresAt) <= Date.now()) throw changed();
    return { ...result, source: after };
  }
  const ports: TryOnMediaPorts = {
    async materialize(user, source, signal = AbortSignal.timeout(30000)) {
      const read = await readSource(user, source.source, source.id, signal);
      if (source.snapshotJson !== read.source.snapshotJson) throw changed();
      const issued = await options.issueSourceGrant(user, read.source, read);
      signal.throwIfAborted();
      if (issued.sha256 !== read.sha256 || issued.contentType !== read.contentType) throw changed();
      if ((await options.inspect(user, source.source, source.id)).snapshotJson !== source.snapshotJson) throw changed();
      signal.throwIfAborted();
      return { url: `${options.origin}${options.pathPrefix}/api/ai/try-on/source-media/content?access_token=${issued.token}`,
        expiresAt: issued.expiresAt, sha256: read.sha256, contentType: read.contentType };
    },
    async resolveModel(user, id, signal = AbortSignal.timeout(30000)) {
      signal.throwIfAborted();
      const model = await options.models.model(user, id); signal.throwIfAborted();
      if (model) {
        const read = await options.media.readModel(user, id, signal), issued = await options.media.models.resolve(user, id);
        const latest = await options.models.model(user, id); signal.throwIfAborted();
        if (!issued || !latest || agentMediaSnapshot(model.source) !== agentMediaSnapshot(latest.source)
          || createHash("sha256").update(read.bytes).digest("hex") !== model.source.sha256) throw changed();
        return { ...issued, sha256: model.source.sha256, contentType: model.source.contentType };
      }
      const read = await options.personal.readAuthorized(user, id, signal), grant = await options.personal.issueReadGrant(user, id);
      signal.throwIfAborted();
      if (read.sha256 !== grant.sha256 || read.contentType !== grant.contentType) throw changed();
      return { url: `${options.origin}${options.pathPrefix}/api/ai/try-on/person-media/content?access_token=${grant.token}`,
        expiresAt: grant.expiresAt, sha256: grant.sha256, contentType: grant.contentType };
    },
  };
  return { ...ports, readSource };
}
