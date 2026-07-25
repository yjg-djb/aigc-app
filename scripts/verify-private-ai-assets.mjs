import { configured, SUPABASE_URL } from "../server/config.mjs";
import { supabaseRequest } from "../server/repositories/data.mjs";
import {
  canonicalAssetReference,
  parsePrivateAssetReference,
  signAssetReference,
} from "../server/services/asset-storage.mjs";

if (!configured.database) {
  throw new Error("需要先配置 Supabase 后端连接");
}

const rows = await supabaseRequest("generation_jobs", {
  query: "?select=id,image_url&image_url=not.is.null&order=created_at.desc&limit=1",
});
const job = rows?.[0];
if (!job?.image_url) {
  throw new Error("没有可用于验证的 AI 素材");
}

const stableReference = canonicalAssetReference(job.image_url);
const privateAsset = parsePrivateAssetReference(stableReference);
if (!privateAsset) {
  throw new Error("最新生成记录不是 ai-assets 私有素材");
}

const signed = await signAssetReference(stableReference);
const signedResponse = await fetch(signed.imageUrl);
const legacyPublicResponse = await fetch(
  `${SUPABASE_URL}/storage/v1/object/public/${privateAsset.bucket}/${privateAsset.path}`,
);

if (!signedResponse.ok) {
  throw new Error(`签名素材读取失败 (${signedResponse.status})`);
}
if (legacyPublicResponse.ok) {
  throw new Error("旧公开地址仍可直接读取");
}

console.log(JSON.stringify({
  generationId: job.id,
  bucket: privateAsset.bucket,
  signedStatus: signedResponse.status,
  signedContentType: signedResponse.headers.get("content-type"),
  legacyPublicStatus: legacyPublicResponse.status,
  expiresAt: signed.imageExpiresAt,
}, null, 2));
