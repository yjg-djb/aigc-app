import { allowedMediaPathPrefix } from "../context/ai-media-path.ts";
import type { MaterialObjectStore } from "../context/creative-material.ts";
import { createHash, randomBytes } from "node:crypto";
import type { DesignerReferenceRepository, DesignerReferenceSource } from "../context/designer-reference.ts";
import { designerError, designerFingerprint } from "../context/designer-session.ts";
import { AI_PRIVATE_RESULT_MAX_BYTES, type PrivateResultReader } from "../context/ai-private-result.ts";
import { assertPrivateStorageIdentity } from "../context/ai-private-storage-identity.ts";

type Image = { readonly bytes: Uint8Array; readonly sha256: string; readonly contentType: "image/png" | "image/jpeg" | "image/webp" };
const digest = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const unavailable = () => designerError("REFERENCE_UNAVAILABLE", 409);
export function createDesignerReferenceService(options: {
  repository: DesignerReferenceRepository; storage: PrivateResultReader; materialStore?: MaterialObjectStore;
  catalog(address: string, signal: AbortSignal): Promise<Image>;
  origin: string; pathPrefix?: string; ttlMs: number;
}) {
  const { repository, storage } = options, prefix = options.pathPrefix ?? "";
  if (new URL(options.origin).origin !== options.origin || !options.origin.startsWith("https://")
    || !allowedMediaPathPrefix(options.origin, prefix) || !Number.isSafeInteger(options.ttlMs)
    || options.ttlMs < 60000 || options.ttlMs > 3600000) throw designerError("REFERENCE_CONFIGURATION_INVALID", 500);
  async function readSource(source: DesignerReferenceSource, signal: AbortSignal): Promise<Image> {
    if (source.kind === "catalog") return options.catalog(source.address, signal);
    if (source.kind === "material") {
      if (!options.materialStore || !source.material.sha256 || !["image/jpeg","image/png","image/webp"].includes(source.material.contentType)) throw unavailable();
      const bytes=await options.materialStore.read(source.material,signal);
      if(bytes.byteLength!==source.material.byteLength||digest(bytes)!==source.material.sha256)throw unavailable();
      return { bytes,sha256:source.material.sha256,contentType:source.material.contentType as Image["contentType"] };
    }
    assertPrivateStorageIdentity(source.record.storageIdentity, storage.storageIdentity);
    const bytes = await storage.read(source.record.objectKey, { signal, maxBytes: AI_PRIVATE_RESULT_MAX_BYTES, storageIdentity: source.record.storageIdentity });
    if (bytes.byteLength !== source.record.byteLength || digest(bytes) !== source.record.sha256) throw unavailable();
    return { bytes, sha256: source.record.sha256, contentType: source.record.contentType };
  }
  async function sources(owner:string,id:string) {
    const scoped=await repository.selectedSources?.(owner,id);
    if(scoped) return scoped;
    const main=await repository.resolve(owner,id),extra=await repository.resolveMaterials?.(owner,id)??[];
    if(extra.length>3)throw unavailable();return [...(main?[main]:[]),...extra];
  }
  async function assertSource(owner:string,id:string,expected:DesignerReferenceSource) {
    if(!(await sources(owner,id)).some(current=>designerFingerprint(current)===designerFingerprint(expected)))throw unavailable();
  }
  async function readGrant(token: string, signal: AbortSignal, identity?: { owner: string; id: string }) {
    signal.throwIfAborted();
    if (!/^[A-Za-z0-9_-]{43}$/u.test(token) || Buffer.from(token, "base64url").toString("base64url") !== token) throw unavailable();
    const grant = await repository.find(digest(token));
    if (!grant || Date.parse(grant.expiresAt) <= Date.now()
      || identity && (grant.owner !== identity.owner || grant.generationId !== identity.id)) throw unavailable();
    const recheck = async () => {
      if (!repository.currentGrant) return assertSource(grant.owner, grant.generationId, grant.source);
      const current = await repository.currentGrant(digest(token));
      if (!current || designerFingerprint(current) !== designerFingerprint(grant)) throw unavailable();
    };
    await recheck();
    const image = await readSource(grant.source, signal); signal.throwIfAborted();
    if (image.sha256 !== grant.sha256 || image.bytes.byteLength !== grant.byteLength || image.contentType !== grant.contentType) throw unavailable();
    await recheck();
    if (Date.parse(grant.expiresAt) <= Date.now()) throw unavailable();
    return { ...image, expiresAt: grant.expiresAt };
  }
  return {
    async prepare(owner: string, id: string, upstream: Record<string, unknown>, signal: AbortSignal) {
      const selected=await sources(owner,id);
      if(!selected.length)return upstream;
      const urls:string[]=[];
      for(const source of selected){
        const image=await readSource(source,signal);signal.throwIfAborted();await assertSource(owner,id,source);
        const expiresAt=new Date(Math.min(Date.now()+options.ttlMs,source.kind==="design"?Date.parse(source.record.expiresAt):Infinity)).toISOString();
        if(Date.parse(expiresAt)<=Date.now())throw unavailable();
        const token=randomBytes(32).toString("base64url"),urlPrefix=`${options.origin}${prefix}/api/ai/designer-reference/content?access_token=`;
        await repository.save(digest(token),{owner,generationId:id,source,sha256:image.sha256,contentType:image.contentType,byteLength:image.bytes.byteLength,expiresAt,urlPrefix});
        urls.push(urlPrefix+token);
      }
      const creative=upstream.creative as Record<string,unknown>;
      return {...upstream,creative:{...creative,images:urls},image:{...(upstream.image as Record<string,unknown>|undefined),reference_images:urls}};
    },
    async assertPrepared(owner: string, id: string, input: Readonly<Record<string, unknown>>, signal: AbortSignal) {
      const creative = input.creative as { images?: unknown } | undefined;
      const image = input.image as { reference_images?: unknown } | undefined;
      const selected=await sources(owner,id);signal.throwIfAborted();
      if(!selected.length&&creative?.images===undefined&&image?.reference_images===undefined)return;
      if(!selected.length||!Array.isArray(creative?.images)||!Array.isArray(image?.reference_images)
        ||creative.images.length!==selected.length||image.reference_images.length!==selected.length)throw unavailable();
      for(let index=0;index<selected.length;index++){
        const address=image.reference_images[index];if(typeof address!=="string"||creative.images[index]!==address)throw unavailable();
        let url:URL;try{url=new URL(address);}catch{throw unavailable();}
        const token=url.searchParams.get("access_token")??"";
        if(address!==`${options.origin}${prefix}/api/ai/designer-reference/content?access_token=${token}`)throw unavailable();
        const grant=await repository.find(digest(token));
        if(!grant||designerFingerprint(grant.source)!==designerFingerprint(selected[index]))throw unavailable();
        await readGrant(token,signal,{owner,id});
      }
    },
    read: readGrant,
    prune: repository.prune,
  };
}
