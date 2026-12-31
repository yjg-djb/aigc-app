import { createHash, randomBytes } from "node:crypto";
import { requireContentUuid } from "../context/content-community.ts";
import { captureMaterial, materialError, verifyMaterialBytes, type Material, type MaterialObjectStore, type MaterialRepository } from "../context/creative-material.ts";
import type { PrivateResultReader } from "../context/ai-private-result.ts";

export function createCreativeMaterialService(options: { repository: MaterialRepository; store: MaterialObjectStore; privateStorage: PrivateResultReader; publicBase: string }) {
  const { repository: repo, store } = options;
  if (options.publicBase !== "https://api.fcztcx.com/app-api" && !/^https:\/\/[^/?#@]+(?:\/mobile-candidate\/app-api)?$/u.test(options.publicBase)) throw materialError("CONFIGURATION_INVALID",500);
  const digest = (value: string) => createHash("sha256").update(value).digest("hex");
  const production = options.publicBase === "https://api.fcztcx.com/app-api";
  async function published(id: string) {
    requireContentUuid(id,"素材");
    return repo.isPublic(id,`${options.publicBase}/api/ai/materials/${id}/public`);
  }
  function metadata(m: Material) {
    if (m.state !== "ready" || !m.sha256 || !/^[0-9a-f]{64}$/u.test(m.sha256)) throw materialError("NOT_AVAILABLE",404);
    return { contentType:m.contentType, byteLength:m.byteLength, etag:`"sha256-${m.sha256}"` };
  }
  async function dto(m: Material, viewer = m.ownerId) {
    const token = randomBytes(32).toString("base64url");
    const expiresAt=await repo.issuePreview(viewer,m.id,digest(token));
    return { id:m.id, name:m.name, contentType:m.contentType, byteLength:m.byteLength,
      previewUrl:`${options.publicBase}/api/ai/materials/preview?token=${token}`, previewExpiresAt:expiresAt, publicUrl:m.publicUrl };
  }
  return {
    async prune() {
      await repo.prune();
      if (repo.purgeNextDeletedMaterial) {
        for (let count = 0; count < 20; count++) {
          if (!await repo.purgeNextDeletedMaterial(material => store.remove(material, AbortSignal.timeout(30_000)))) break;
        }
        return;
      }
      // Account deletion revokes a deleted owner's materials; remove their files here, then the records.
      for (const material of await repo.deletedOwnerMaterials(20)) {
        await store.remove(material, AbortSignal.timeout(30_000));
        await repo.forget(material);
      }
    },
    async reserve(owner: string,value: unknown,key: string) {
      const material = await repo.reserve(owner,captureMaterial(value),requireContentUuid(key,"请求"));
      return { id:material.id, state:material.state, ...(material.state==="ready" ? { material:await dto(material) } : { upload:await store.sign(material) }) };
    },
    async complete(owner: string,id: string,signal: AbortSignal) {
      const m = await repo.owned(owner,requireContentUuid(id,"素材"));
      const bytes = await store.read(m,signal);
      const ready = await repo.ready(owner,m.id,verifyMaterialBytes(m,bytes)); return dto(ready);
    },
    async preview(owner: string,id: string) { const m=await repo.access(owner,requireContentUuid(id,"素材"));
      return dto(m,owner);
    },
    async readPreview(token: string,signal: AbortSignal) {
      if (!/^[A-Za-z0-9_-]{43}$/u.test(token)) throw materialError("PREVIEW_EXPIRED",404);
      const m=await repo.readPreview(digest(token)); const bytes=await store.read(m,signal);
      await repo.readPreview(digest(token));return {bytes,contentType:m.contentType};
    },
    // Nginx checks this on every cache hit, including conditional and partial reads.
    ...(production ? { async publicMetadata(id: string) { return metadata(await published(id)); } } : {}),
    async readPublic(id: string,signal: AbortSignal) {
      const m=await published(id);
      const bytes=await store.read(m,signal,production ? "public" : undefined);
      const current=await published(id);
      if (!production) return {bytes,contentType:m.contentType};
      if (current.sha256!==m.sha256 || current.contentType!==m.contentType || current.byteLength!==bytes.byteLength)
        throw materialError("CONTENT_MISMATCH");
      return {bytes,...metadata(current)};
    },
    async listIp(owner: string) { return { items:await repo.listIp(owner) }; },
    async works(owner: string) { return {items:await repo.works(owner)}; },
    async importWork(owner: string,id: string,key: string,signal: AbortSignal) {
      requireContentUuid(id,"作品");requireContentUuid(key,"请求");
      const source=await repo.authorizeWork(owner,id);
      const bytes=await options.privateStorage.read(source.objectKey,{signal,maxBytes:8388608,storageIdentity:source.storageIdentity});
      await repo.authorizeWork(owner,id);
      if (createHash("sha256").update(bytes).digest("hex")!==source.sha256) throw materialError("CONTENT_MISMATCH");
      const m=await repo.reserve(owner,{name:"创作作品 "+id,contentType:source.contentType,byteLength:bytes.byteLength,md5:createHash("md5").update(bytes).digest("hex")},key);
      if(m.state!=="ready")await store.write(m,bytes,signal);
      await repo.authorizeWork(owner,id);return dto(await repo.ready(owner,m.id,verifyMaterialBytes(m,bytes)));
    },
  };
}
