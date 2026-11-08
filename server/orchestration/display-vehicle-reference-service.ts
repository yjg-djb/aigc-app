import { aiGenerationError } from "../context/ai-generation.ts";
import { requireCreativeAgentId } from "../context/creative-agent-task.ts";

/** A vehicle is a separate, server-authorized reference, not a person model. */
export interface DisplayVehicleReference {
  readonly id: string;
  readonly kind: "platform" | "personal";
  readonly ownerId: string | null;
  readonly revision: string;
  readonly sha256: string;
  readonly mimeType: "image/png" | "image/jpeg" | "image/webp";
  readonly byteLength: number;
  readonly expiresAt: string | null;
}

export interface DisplayVehicleReferenceRepository {
  /** Returns only an approved platform image or this user's available image. */
  resolve(ownerId: string, id: string): Promise<DisplayVehicleReference | null>;
}

export interface DisplayVehicleReferenceIssuer {
  /** A short-lived grant for exactly the supplied immutable snapshot. */
  issue(ownerId: string, reference: DisplayVehicleReference): Promise<{
    readonly url: string;
    readonly expiresAt: string;
    readonly sha256: string;
  }>;
}

const unavailable = () => aiGenerationError("车辆图片不可用，请重新选择", 409, "AI_DISPLAY_VEHICLE_UNAVAILABLE");

function capture(value: DisplayVehicleReference | null, ownerId: string, id: string, now: number): DisplayVehicleReference {
  if (!value || value.id !== id || !["platform", "personal"].includes(value.kind)
    || (value.kind === "personal" ? value.ownerId !== ownerId : value.ownerId !== null)
    || !/^[a-f0-9]{64}$/u.test(value.sha256)
    || typeof value.revision !== "string" || !/^[A-Za-z0-9._:-]{1,120}$/u.test(value.revision)
    || !["image/png", "image/jpeg", "image/webp"].includes(value.mimeType)
    || !Number.isSafeInteger(value.byteLength) || value.byteLength < 1 || value.byteLength > 8 * 1024 * 1024
    || (value.expiresAt !== null && (!Number.isFinite(Date.parse(value.expiresAt)) || Date.parse(value.expiresAt) <= now))) throw unavailable();
  return Object.freeze({ id: value.id, kind: value.kind, ownerId: value.ownerId, revision: value.revision,
    sha256: value.sha256, mimeType: value.mimeType, byteLength: value.byteLength, expiresAt: value.expiresAt });
}

/** Resolve and recheck an immutable, owner-scoped vehicle before a paid task is submitted. */
export function createDisplayVehicleReferenceService(repository: DisplayVehicleReferenceRepository, issuer: DisplayVehicleReferenceIssuer, clock = Date.now) {
  return {
    async assertCurrent(user: string, selection: Readonly<{id:string;sha256:string;revision:string}>, signal?: AbortSignal) {
      const ownerId = requireCreativeAgentId(user, "用户"), id = requireCreativeAgentId(selection.id, "车辆素材");
      signal?.throwIfAborted();
      const current = capture(await repository.resolve(ownerId, id), ownerId, id, clock());
      signal?.throwIfAborted();
      if (current.sha256 !== selection.sha256 || current.revision !== selection.revision) throw unavailable();
      return current;
    },
    async prepare(user: string, vehicle: string, signal?: AbortSignal) {
      const ownerId = requireCreativeAgentId(user, "用户"), id = requireCreativeAgentId(vehicle, "车辆素材");
      signal?.throwIfAborted();
      const before = capture(await repository.resolve(ownerId, id), ownerId, id, clock());
      signal?.throwIfAborted();
      const grant = await issuer.issue(ownerId, before);
      signal?.throwIfAborted();
      const after = capture(await repository.resolve(ownerId, id), ownerId, id, clock());
      if (JSON.stringify(before) !== JSON.stringify(after) || grant.sha256 !== before.sha256) throw unavailable();
      let url: URL;
      try { url = new URL(grant.url); } catch { throw unavailable(); }
      const expiry = Date.parse(grant.expiresAt), now = clock();
      if (url.protocol !== "https:" || url.username || url.password || url.hash || grant.url.length > 8192
        || !Number.isFinite(expiry) || expiry <= now
        || (before.expiresAt !== null && expiry > Date.parse(before.expiresAt))) throw unavailable();
      return Object.freeze({ reference: before, url: grant.url, expiresAt: new Date(expiry).toISOString() });
    },
  };
}
