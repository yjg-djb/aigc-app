import hashlib
import json
from pathlib import Path

actual = Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage = Path(__file__).resolve().parent
relative = Path('server/storage/postgres/content-community-repository.ts')
original = (actual / relative).read_bytes()
baseline = stage / 'original' / relative
baseline.parent.mkdir(parents=True, exist_ok=True)
if baseline.exists():
    assert baseline.read_bytes() == original
else:
    baseline.write_bytes(original)
source = original.decode('utf-8')
start = source.index('async function assertPublicationReferences(')
end = source.index('async function interactionReplay', start)
source = source[:start] + '''// A registered role is a publication prerequisite, not evidence of decoding or transcoding.
async function assertPublicationReferences(tx: QueryExecutor, userId: string, creationId: string,
  input: { readonly contentKind: string; readonly coverAssetRef: string | null; readonly videoAssetRef: string | null; readonly relatedProductIds: readonly string[] }): Promise<void> {
  if (input.contentKind === "video" && !input.videoAssetRef) throw contentError("视频作品缺少已上传的视频素材", 409, "CONTENT_VIDEO_ASSET_REQUIRED");
  if (input.relatedProductIds.length) {
    const products = await tx.query<Row>("select id from products where id=any($1::uuid[]) and status='active'", [input.relatedProductIds]);
    if (products.rows.length !== new Set(input.relatedProductIds).size) throw contentError("关联商品不存在或已不可用", 409, "CONTENT_RELATED_PRODUCT_CONFLICT");
  }
  const references = [input.coverAssetRef, input.videoAssetRef].filter((value): value is string => Boolean(value));
  if (!references.length) return;
  // Callers already hold the creation lock. Keep the referenced rows stable until this publication commits.
  const assets = await tx.query<Row>(`select a.url,a.asset_type from creation_assets a join creation_projects c on c.id=a.project_id
    where a.project_id=$1::uuid and c.user_id=$2::uuid and a.url=any($3::text[]) order by a.id for share of a`, [creationId, userId, references]);
  const owned = new Set(assets.rows.map(row => String(row.url)));
  if (references.some(reference => !owned.has(reference))) throw contentError("发布素材必须来自当前作品已保存的服务端资产", 409, "CONTENT_ASSET_OWNERSHIP_CONFLICT");
  if (input.videoAssetRef && !assets.rows.some(row => row.url === input.videoAssetRef && row.asset_type === "video")) {
    throw contentError("视频引用必须来自当前作品登记的视频素材", 409, "CONTENT_VIDEO_ASSET_TYPE_CONFLICT");
  }
}
async function assertVisibleVideoReference(tx: QueryExecutor, creation: Row): Promise<void> {
  await assertPublicationReferences(tx, String(creation.user_id), String(creation.id), {
    contentKind: String(creation.content_kind), coverAssetRef: null,
    videoAssetRef: creation.video_asset_ref == null ? null : String(creation.video_asset_ref), relatedProductIds: [],
  });
}
''' + source[end:]
old = 'select id,user_id,moderation_status,publication_status as status from creation_projects'
assert source.count(old) == 1
source = source.replace(old, 'select id,user_id,moderation_status,publication_status as status,content_kind,video_asset_ref from creation_projects')
old = 'const next=action==="approve"?"published":"rejected",timestamp=now()'
assert source.count(old) == 1
source = source.replace(old, 'if(action==="approve")await assertVisibleVideoReference(tx,current);'+old)
old = 'await tx.query("update content_publication_appeals set status='
# The precise transition is inspected below, not guessed by broad substitution.
marker = 'if(!creation||creation.publication_status!=="rejected"||numeric(creation.publication_version)!==numeric(appeal.publication_version))throw contentError("申诉对应作品已变化",409);'
if marker not in source:
    for line in source.splitlines():
        if 'reviewPublicationAppeal(actorId' in line: print(line)
    raise AssertionError('Need exact appeal transition marker')
source = source.replace(marker, marker+'if(action==="approve")await assertVisibleVideoReference(tx,creation);')
marker = 'const reportStatus=input.reportId?'
assert source.count(marker) == 1
source = source.replace(marker, 'if(type==="creation"&&to==="active"&&target.status==="published")await assertVisibleVideoReference(tx,target);'+marker)
destination = stage / relative
destination.parent.mkdir(parents=True, exist_ok=True)
destination.write_text(source, encoding='utf-8', newline='\n')
(stage / 'source-provenance.json').write_text(json.dumps({'actual':str(actual / relative), 'baselineSha256':hashlib.sha256(original).hexdigest(), 'stageSha256':hashlib.sha256(destination.read_bytes()).hexdigest()}, indent=2)+'\n',encoding='utf-8')
