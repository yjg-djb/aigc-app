import { createHash, randomBytes } from "node:crypto";
import { requireContentUuid } from "../context/content-community.ts";
import { captureMaterial, materialError, verifyMaterialBytes, type Material, type MaterialObjectStore, type MaterialRepository } from "../context/creative-material.ts";
import type { PrivateResultReader } from "../context/ai-private-result.ts";

export function createCreativeMaterialService(options: { repository: MaterialRepository; store: MaterialObjectStore; privateStorage: PrivateResultReader; publicBase: string }) {
  const { repository: repo, store } = options;
  if (!/^https:\/\/[^/?#@]+(?:\/mobile-candidate\/app-api)?$/u.test(options.publicBase)) throw materialError("CONFIGURATION_INVALID",500);
  const digest = (value: string) => createHash("sha256").update(value).digest("hex");
  async function dto(m: Material) {
    const token = randomBytes(32).toString("base64url");
    await repo.issuePreview(m.ownerId,m.id,digest(token));
    return { id:m.id, name:m.name, contentType:m.contentType, byteLength:m.byteLength,
      previewUrl:`${options.publicBase}/api/ai/materials/preview?token=${token}`, previewExpiresAt:new Date(Date.now()+300000).toISOString(), publicUrl:m.publicUrl };
  }
  return {
    async prune() {
      await repo.prune();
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
      const token=randomBytes(32).toString("base64url");await repo.issuePreview(owner,id,digest(token));
      return { id:m.id,name:m.name,contentType:m.contentType,byteLength:m.byteLength,publicUrl:m.publicUrl,
        previewUrl:`${options.publicBase}/api/ai/materials/preview?token=${token}`,previewExpiresAt:new Date(Date.now()+300000).toISOString() };
    },
    async readPreview(token: string,signal: AbortSignal) {
      if (!/^[A-Za-z0-9_-]{43}$/u.test(token)) throw materialError("PREVIEW_EXPIRED",404);
      const m=await repo.readPreview(digest(token)); const bytes=await store.read(m,signal);
      await repo.readPreview(digest(token));return {bytes,contentType:m.contentType};
    },
    async readPublic(id: string,signal: AbortSignal) {
      requireContentUuid(id,"素材"); const url=`${options.publicBase}/api/ai/materials/${id}/public`;
      const m=await repo.isPublic(id,url);const bytes=await store.read(m,signal);
      await repo.isPublic(id,url); return {bytes,contentType:m.contentType};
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
