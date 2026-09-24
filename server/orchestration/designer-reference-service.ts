import { createHash, randomBytes } from "node:crypto";
import type { DesignerReferenceRepository, DesignerReferenceSource } from "../context/designer-reference.ts";
import { designerError, designerFingerprint } from "../context/designer-session.ts";
import { AI_PRIVATE_RESULT_MAX_BYTES, type PrivateResultReader } from "../context/ai-private-result.ts";
import { assertPrivateStorageIdentity } from "../context/ai-private-storage-identity.ts";

type Image = { readonly bytes: Uint8Array; readonly sha256: string; readonly contentType: "image/png" | "image/jpeg" | "image/webp" };
const digest = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const unavailable = () => designerError("REFERENCE_UNAVAILABLE", 409);
export function createDesignerReferenceService(options: {
  repository: DesignerReferenceRepository; storage: PrivateResultReader;
  catalog(address: string, signal: AbortSignal): Promise<Image>;
  origin: string; pathPrefix?: string; ttlMs: number;
}) {
  const { repository, storage } = options, prefix = options.pathPrefix ?? "";
  if (new URL(options.origin).origin !== options.origin || !options.origin.startsWith("https://")
    || !["", "/mobile-candidate/app-api"].includes(prefix) || !Number.isSafeInteger(options.ttlMs)
    || options.ttlMs < 60000 || options.ttlMs > 3600000) throw designerError("REFERENCE_CONFIGURATION_INVALID", 500);
  async function readSource(source: DesignerReferenceSource, signal: AbortSignal): Promise<Image> {
    if (source.kind === "catalog") return options.catalog(source.address, signal);
    assertPrivateStorageIdentity(source.record.storageIdentity, storage.storageIdentity);
    const bytes = await storage.read(source.record.objectKey, { signal, maxBytes: AI_PRIVATE_RESULT_MAX_BYTES, storageIdentity: source.record.storageIdentity });
    if (bytes.byteLength !== source.record.byteLength || digest(bytes) !== source.record.sha256) throw unavailable();
    return { bytes, sha256: source.record.sha256, contentType: source.record.contentType };
  }
  async function assertSource(owner: string, id: string, expected: DesignerReferenceSource) {
    const current = await repository.resolve(owner, id);
    if (!current || designerFingerprint(current) !== designerFingerprint(expected)) throw unavailable();
  }
  async function readGrant(token: string, signal: AbortSignal, identity?: { owner: string; id: string }) {
    signal.throwIfAborted();
    if (!/^[A-Za-z0-9_-]{43}$/u.test(token) || Buffer.from(token, "base64url").toString("base64url") !== token) throw unavailable();
    const grant = await repository.find(digest(token));
    if (!grant || Date.parse(grant.expiresAt) <= Date.now()
      || identity && (grant.owner !== identity.owner || grant.generationId !== identity.id)) throw unavailable();
    await assertSource(grant.owner, grant.generationId, grant.source);
    const image = await readSource(grant.source, signal); signal.throwIfAborted();
    if (image.sha256 !== grant.sha256 || image.bytes.byteLength !== grant.byteLength || image.contentType !== grant.contentType) throw unavailable();
    await assertSource(grant.owner, grant.generationId, grant.source);
    if (Date.parse(grant.expiresAt) <= Date.now()) throw unavailable();
    return { ...image, expiresAt: grant.expiresAt };
  }
  return {
    async prepare(owner: string, id: string, upstream: Record<string, unknown>, signal: AbortSignal) {
      const source = await repository.resolve(owner, id);
      // An explicit local, text-only template has no catalog image to invent.
      if (!source) return upstream;
      const image = await readSource(source, signal); signal.throwIfAborted();
      await assertSource(owner, id, source);
      const expiresAt = new Date(Math.min(Date.now() + options.ttlMs,
        source.kind === "design" ? Date.parse(source.record.expiresAt) : Infinity)).toISOString();
      if (Date.parse(expiresAt) <= Date.now()) throw unavailable();
      const token = randomBytes(32).toString("base64url");
      const urlPrefix = `${options.origin}${prefix}/api/ai/designer-reference/content?access_token=`;
      await repository.save(digest(token), { owner, generationId: id, source, sha256: image.sha256,
        contentType: image.contentType, byteLength: image.bytes.byteLength, expiresAt, urlPrefix });
      const url = `${urlPrefix}${token}`;
      const creative = upstream.creative as Record<string, unknown>;
      return { ...upstream, creative: { ...creative, images: [url] },
        image: { ...(upstream.image as Record<string, unknown> | undefined), reference_images: [url] } };
    },
    async assertPrepared(owner: string, id: string, input: Readonly<Record<string, unknown>>, signal: AbortSignal) {
      const creative = input.creative as { images?: unknown } | undefined;
      const image = input.image as { reference_images?: unknown } | undefined;
      const source = await repository.resolve(owner, id); signal.throwIfAborted();
      if (!source && creative?.images === undefined && image?.reference_images === undefined) return;
      if (!source || !Array.isArray(creative?.images) || creative.images.length !== 1
        || !Array.isArray(image?.reference_images) || image.reference_images.length !== 1
        || typeof image.reference_images[0] !== "string" || creative.images[0] !== image.reference_images[0]) throw unavailable();
      let url: URL;
      try { url = new URL(image.reference_images[0]); } catch { throw unavailable(); }
      const token = url.searchParams.get("access_token") ?? "";
      if (image.reference_images[0] !== `${options.origin}${prefix}/api/ai/designer-reference/content?access_token=${token}`) throw unavailable();
      // Reuse the committed request unchanged. An expired/revoked reference must
      // fail before dispatch; a fresh token would change its idempotent body.
      await readGrant(token, signal, { owner, id });
    },
    read: readGrant,
    prune: repository.prune,
  };
}
