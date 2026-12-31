import {changeOwnComment,reportVisibleContent} from "./consumer-community-write.ts";
import {changeOwnPublication} from "./consumer-publication-write.ts";
import { synchronizeWebConsumer } from "./web-consumer-identity.ts";
import { ensureAiCreditAccount } from "./ai-credit-account.ts";
import { randomUUID } from "node:crypto";
import { lockConsumerProfile, restrictedConsumerWrites } from "./web-consumer-write-paths.ts";
import { materialIds, materialError } from "../../context/creative-material.ts";
import { requireMaterialAccess } from "./creative-material-repository.ts";
import { readPublicContentEntity } from "./public-content-entity-repository.ts";
import { listMarketFollowingProducts, listMarketFollowingStores } from "./market-following-repository.ts";
import { contentMutationEventSnapshotSql,verifyContentMutationReceiptSchema } from "./content-mutation-receipt-schema.ts";
import { lockIdentityProfile } from "./identity-profile-sync.ts";
import { publicationPolicyDecision } from "../../context/publication-policy.ts";
import { synchronizeIdentityRole } from "./identity-role-sync.ts";
import type { IdentityPrincipal } from "../../context/account.ts";
import { publicWorkTitle,assessContent,captureContentJson,capturePublicationRequest,contentError,contentFingerprint,normalizePublication,encodeContentCaseCursor,encodeContentEventCursor,encodeCursor,encodeOwnedCollectionCursor,encodeOwnedPublicationCursor,type ContentCaseItem,type ContentMutationResult,type ContentModerationEventItem,type ContentRepository,type ContentResourceType,type PublicationInput,type PublicationRequest } from "../../context/content-community.ts";
import type { Database,QueryExecutor } from "../../core/database.ts";
import { productHasSellableVariantPredicate, productPolicyAuthorityPredicate } from "./catalog-read-repository.ts";
import { contentViewerBlocksAvailable, requireContentViewerBlocksSchema } from "./content-viewer-blocks-schema.ts";
import { assertConsumerCanLinkProducts } from "./product-link-governance-guards.ts";

/** A product the market would show right now: active, current rights, in an active and qualified store. */
const ON_SALE = `product.status='active' and product.brand_rights_current and product.ip_rights_current
    and store.status='active' and store.qualification_expires_at>statement_timestamp() ${productPolicyAuthorityPredicate} ${productHasSellableVariantPredicate}`;
const publiclyOnSale = () => restrictedConsumerWrites() ? "select id from ido_consumer_writes.linkable_product_ids where id=any($1::uuid[])" : `select product.id from products product join stores store on store.id=product.store_id
  where product.id=any($1::uuid[]) and ${ON_SALE}`;
const activeProductLookupSql = () => restrictedConsumerWrites()
  ? "select id from ido_public_catalog.products where id=$1::uuid and status='active'"
  : "select id from products where id=$1::uuid and status='active'";
const LINKABLE = {
  bought: `select product.id::text id,product.name,product.cover_url,product.base_price,product.currency,max(o.created_at) at
    from orders o join order_items item on item.order_id=o.id join products product on product.id=item.product_id join stores store on store.id=product.store_id
    where o.user_id=$1::uuid and o.status in ('paid','processing','shipped','completed') and ${ON_SALE}
    group by product.id order by at desc,product.id desc limit $2`,
  favorites: `select product.id::text id,product.name,product.cover_url,product.base_price,product.currency,favorite.created_at at
    from product_favorites favorite join products product on product.id=favorite.product_id join stores store on store.id=product.store_id
    where favorite.user_id=$1::uuid and ${ON_SALE} order by favorite.created_at desc,product.id desc limit $2`,
} as const;
export const MAX_RELATED_PRODUCTS = 6;
/** Public reads leave out linked products that are no longer on sale; the work itself stays. */
export async function withOnSaleRelatedProducts<T extends Row>(executor: QueryExecutor, rows: readonly T[]): Promise<T[]> {
  const ids = [...new Set(rows.flatMap(row => Array.isArray(row.related_product_ids) ? row.related_product_ids.map(String) : []))];
  if (!ids.length) return [...rows];
  const onSale = new Set((await executor.query<{ id: string }>(publiclyOnSale(), [ids])).rows.map(row => String(row.id)));
  return rows.map(row => Array.isArray(row.related_product_ids) ? { ...row, related_product_ids: row.related_product_ids.map(String).filter(id => onSale.has(id)) } : row);
}
async function withAuthorCreatorBadges<T extends Row>(executor: QueryExecutor, rows: readonly T[]): Promise<T[]> {
  const userIds = [...new Set(rows.map(row => row.user_id).filter((id): id is string => typeof id === "string" && Boolean(id)))];
  if (!userIds.length) return [...rows];
  const fn = (await executor.query<{ ok: boolean }>(
    "select to_regprocedure('ido_trust.public_creator_badge(uuid)') is not null and has_function_privilege(current_user,'ido_trust.public_creator_badge(uuid)','EXECUTE') ok",
  )).rows[0]?.ok;
  let certifiedIds: Set<string>;
  if (fn) {
    const res = await executor.query<{ user_id: string }>(
      "select u::text user_id from unnest($1::uuid[]) u where (ido_trust.public_creator_badge(u)->>'certified')='true'",
      [userIds],
    );
    certifiedIds = new Set(res.rows.map(r => String(r.user_id)));
  } else {
    const table = (await executor.query<{ ok: boolean }>(
      "select to_regclass('public.creator_certifications') is not null and has_table_privilege(current_user,'public.creator_certifications','SELECT') ok",
    )).rows[0]?.ok;
    if (!table) return [...rows];
    const res = await executor.query<{ user_id: string }>(
      "select distinct user_id::text user_id from public.creator_certifications where user_id=any($1::uuid[]) and status='approved'",
      [userIds],
    );
    certifiedIds = new Set(res.rows.map(r => String(r.user_id)));
  }
  if (!certifiedIds.size) return [...rows];
  return rows.map(row => (certifiedIds.has(String(row.user_id)) ? { ...row, author_badge: "认证创作者" } : row));
}
import { enqueueVisibleComment } from "./content-comment-notifications.ts";
import { dispatchNotificationOutbox } from "./notification-outbox-dispatcher.ts";
import { authorStore } from "../../context/content-author-store.ts";
import { presentationStoreSql } from "./presentation-store-sql.ts";
import { isRestrictedCreationReaderRole, publicInteractionAuthorSql, savedCreationsReaderAvailable } from "./saved-creations-reader-schema.ts";

type Row=Record<string,unknown>;
function first<T extends object>(result:{readonly rows:readonly T[]}):T|null{return result.rows[0]??null;}
function object(value:unknown):Record<string,unknown>{return value&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:{};}
function iso(value:unknown):string|null{return value?(value instanceof Date?value:new Date(String(value))).toISOString():null;}
function numeric(value:unknown):number{return Number(value??0);}
function mutation(item:Readonly<Record<string,unknown>>,replayed:boolean,status:200|201):ContentMutationResult{return{item,replayed,status};}
export function publicCreation(row:Row):Readonly<Record<string,unknown>>{
  const body=String(row.public_body??"");
  const title=publicWorkTitle(row.public_title,body);
  return{id:String(row.id),kind:String(row.content_kind||"product"),title,body:body.trimStart().startsWith(title)?body.trimStart():body,cover_url:row.cover_asset_ref||null,video_url:row.video_asset_ref||null,author:{id:String(row.user_id),name:String(row.author_name||"具象创作者"),avatar_url:row.author_avatar_url||null,store_id:authorStore(row.author_store_id),...(row.author_badge?{badge:String(row.author_badge)}:{})},related_product_ids:row.related_product_ids||[],publication_version:numeric(row.publication_version),published_at:iso(row.published_at),like_count:numeric(row.like_count),save_count:numeric(row.save_count),comment_count:numeric(row.comment_count),share_count:numeric(row.share_count),viewer_liked:Boolean(row.viewer_liked),viewer_saved:Boolean(row.viewer_saved),viewer_following:Boolean(row.viewer_following)};}
function privateCreation(row:Row):Readonly<Record<string,unknown>>{const payload=object(row.payload),item=object(payload.item);return{id:String(row.id),product_id:row.product_id?String(row.product_id):null,title:String(row.public_title||row.title||payload.title||item.title||""),body:String(row.public_body||payload.story||item.story||item.desc||""),kind:String(row.content_kind||"product"),creation_status:String(row.status||"draft"),publication_status:String(row.publication_status||"draft"),moderation_status:String(row.moderation_status||"active"),visibility:String(row.visibility||"private"),policy_decision:String(row.publication_policy_decision||"allow"),review_note:row.publication_review_note||null,publication_version:numeric(row.publication_version),cover_asset_ref:row.cover_asset_ref||null,video_asset_ref:row.video_asset_ref||null,related_product_ids:Array.isArray(row.related_product_ids)?row.related_product_ids.map(String):[],published_at:iso(row.published_at),created_at:iso(row.created_at),updated_at:iso(row.updated_at),payload};}
function creationSummary(row:Row):Readonly<Record<string,unknown>>{const payload=object(row.payload),item=object(payload.item);return{id:String(row.id),product_id:row.product_id?String(row.product_id):null,title:String(row.title||payload.title||item.title||""),kind:String(row.content_kind||"product"),creation_status:String(row.status||"draft"),publication_status:String(row.publication_status||"draft"),publication_version:numeric(row.publication_version),created_at:iso(row.created_at),updated_at:iso(row.updated_at),payload};}
function favoriteState(productId:string,row:Row|null):Readonly<Record<string,unknown>>{return{product_id:productId,active:Boolean(row),created_at:row?iso(row.created_at):null};}
function comment(row:Row,viewerId:string|null):Readonly<Record<string,unknown>>{const hidden=row.status!=="published"||row.moderation_status==="hidden",reviewing=row.moderation_status==="reviewing";return{id:String(row.id),creation_id:String(row.creation_id),parent_id:row.parent_id?String(row.parent_id):null,author:{id:hidden?"":String(row.user_id),name:hidden?"评论作者":String(row.author_name||"IDO 用户"),avatar_url:hidden?null:row.author_avatar_url||null},body:hidden?row.moderation_status==="hidden"?"该评论因违反社区规则已隐藏":"该评论已删除":String(row.body),moderation_status:String(row.moderation_status),presentation_state:hidden?row.moderation_status==="hidden"?"hidden":"deleted":reviewing?"reviewing":"active",viewer_can_delete:Boolean(viewerId&&viewerId===String(row.user_id)&&row.status==="published"),created_at:iso(row.created_at)};}
function moderationEvent(row:Row):ContentModerationEventItem{return{id:String(row.id),resource_type:String(row.resource_type) as ContentResourceType,resource_id:String(row.resource_id),actor_role:String(row.actor_role),action:String(row.action),from_status:row.from_status?String(row.from_status):null,to_status:String(row.to_status),reason:row.reason?String(row.reason):null,report_id:row.report_id?String(row.report_id):null,appeal_id:row.appeal_id?String(row.appeal_id):null,created_at:iso(row.created_at)||""};}
function moderationAuditKey(actorId:string,key:string):string{return`content-moderation-audit:${actorId}:${key}`;}
function validModerationAudit(row:Row,actorId:string,type:ContentResourceType,id:string,fingerprint:string):boolean{const before=object(row.audit_before_state),after=object(row.audit_after_state),metadata=object(row.audit_metadata);return Boolean(row.audit_id)&&String(row.audit_actor_id)===actorId&&row.audit_permission==="platform.content.moderate"&&row.audit_action===`content_moderation.${String(row.action)}`&&row.audit_resource_type===`content_${type}`&&String(row.audit_resource_id)===id&&String(before.moderation_status??"")===String(row.from_status??"")&&String(after.moderation_status??"")===String(row.to_status??"")&&String(metadata.content_event_id)===String(row.id)&&metadata.request_fingerprint===fingerprint;}
async function ensureActor(tx:QueryExecutor,principal:IdentityPrincipal,purpose?:"recommendation"):Promise<void>{
  // A feed request synchronizes identity but has no credit or billing side effects.
  const provisionAiCredits = purpose !== "recommendation";
  if (await synchronizeWebConsumer(tx, principal, { initializeCredits: provisionAiCredits })) return;
  await lockIdentityProfile(tx,principal,{provisionAiCredits});
  await tx.query(`insert into profiles(id,identity_issuer,identity_subject,email,display_name,avatar_url) values($1::uuid,$2,$3,$4,$5,$6) on conflict(id) do update set identity_issuer=excluded.identity_issuer,identity_subject=excluded.identity_subject,email=excluded.email,display_name=excluded.display_name,avatar_url=excluded.avatar_url,updated_at=now()`,[principal.accountId,principal.issuer,principal.subject,principal.email,principal.displayName,principal.avatarUrl]);await synchronizeIdentityRole(tx,principal.accountId,principal.role);
  if (provisionAiCredits) await ensureAiCreditAccount(tx,principal.accountId);
}
async function setAccount(tx:QueryExecutor,id:string):Promise<void>{await tx.query("select set_config('app.account_id',$1,true)",[id]);}
async function readVisibleCreations(
  tx: QueryExecutor,
  viewerId: string | null,
  creationId: string | null,
  cursor: { readonly at: string; readonly id: string } | null,
  following: boolean,
  limit: number,
): Promise<readonly Row[] | null> {
  await setAccount(tx, viewerId ?? "");
  const reader = await tx.query<{ present: boolean }>(
    "select to_regprocedure('public.read_visible_creations(uuid,timestamptz,uuid,boolean,integer)') is not null present",
  );
  if (reader.rows[0]?.present) {
    return (await tx.query<Row>(
      "select * from public.read_visible_creations($1::uuid,$2::timestamptz,$3::uuid,$4::boolean,$5::integer)",
      [creationId, cursor?.at ?? null, cursor?.id ?? null, following, limit],
    )).rows;
  }
  if (await isRestrictedCreationReaderRole(tx)) {
    throw contentError("公开作品读取结构尚未安装", 503, "CONTENT_PUBLIC_READER_SCHEMA_REQUIRED");
  }
  return null;
}

async function lock(tx:QueryExecutor,key:string):Promise<void>{await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))",[key]);}
type ConsumerMutationAction = "create" | "publish" | "withdraw";
interface ConsumerMutationCommand {
  readonly action: ConsumerMutationAction;
  readonly userId: string;
  readonly eventKey: string;
  readonly targetId: string | null;
  readonly intent: Readonly<Record<string, unknown>>;
  readonly fingerprint: string;
  readonly eventFingerprint: string;
}
function consumerCommand(action: ConsumerMutationAction, userId: string, eventKey: string, targetId: string | null,
  intent: Readonly<Record<string, unknown>>, eventFingerprint?: string): ConsumerMutationCommand {
  const snapshot = object(captureContentJson(intent, 131072));
  const fingerprint = contentFingerprint(snapshot);
  return { action, userId, eventKey, targetId, intent: snapshot, fingerprint, eventFingerprint: eventFingerprint ?? fingerprint };
}
function receiptUnavailable(): Error { return contentError("原操作回执不可恢复，请勿更换原操作编号", 409, "CONTENT_MUTATION_RECEIPT_UNAVAILABLE"); }
function mutationConflict(action: ConsumerMutationAction): Error {
  return contentError("幂等键已用于其他内容", 409, action === "create" ? "CONTENT_DRAFT_IDEMPOTENCY_CONFLICT" : "CONTENT_PUBLICATION_IDEMPOTENCY_CONFLICT");
}
async function prepareConsumerMutation(tx: QueryExecutor, command: ConsumerMutationCommand): Promise<void> {
  await verifyContentMutationReceiptSchema(tx);
  await setAccount(tx, command.userId);
  await lock(tx, command.eventKey);
  const profile = await lockConsumerProfile(tx, command.userId);
  if (!profile || profile.account_status !== "active") throw contentError("账号当前不可操作作品", 403, "CONTENT_ACCOUNT_INACTIVE");
}
async function ownedMutationTarget(tx: QueryExecutor, userId: string, id: string): Promise<Row> {
  const query = restrictedConsumerWrites()
    ? "select * from ido_consumer_writes.lock_creation($1::uuid) where user_id=$2::uuid"
    : "select * from public.creation_projects where id=$1::uuid and user_id=$2::uuid for update";
  const current = first(await tx.query<Row>(query, [id, userId]));
  if (!current) throw contentError("作品不存在或无权访问", 404, "CONTENT_PUBLICATION_NOT_FOUND");
  return current;
}
function publicationEventSource() {
  return restrictedConsumerWrites() ? "ido_consumer_writes.own_publication_events" : "public.content_publication_events";
}
async function consumerMutationReplay(tx: QueryExecutor, command: ConsumerMutationCommand): Promise<ContentMutationResult | null> {
  const event = first(await tx.query<Row>(command.action === "create"
    ? `select id,creation_id,user_id actor_id,action,request_fingerprint,0 as to_version,'draft'::text as to_status,${contentMutationEventSnapshotSql} event_snapshot from public.content_creation_events e where source_event_key=$1`
    : `select id,creation_id,actor_id,actor_role,action,request_fingerprint,to_version,to_status,${contentMutationEventSnapshotSql} event_snapshot from ${publicationEventSource()} e where source_event_key=$1`, [command.eventKey]));
  const receipt = first(await tx.query<Row>("select * from content_mutation_receipts.receipts where source_event_key=$1", [command.eventKey]));
  if (!event) {
    if (receipt) throw receiptUnavailable();
    return null;
  }
  const eventAction = command.action === "withdraw" ? "delete" : command.action;
  if (String(event.actor_id) !== command.userId || event.action !== eventAction
    || command.action !== "create" && event.actor_role !== "consumer"
    || command.targetId !== null && String(event.creation_id) !== command.targetId) throw mutationConflict(command.action);
  // Authorization concerns current ownership; returned data concerns the original write.
  await ownedMutationTarget(tx, command.userId, String(event.creation_id));
  if (!receipt) throw receiptUnavailable();
  if (event.request_fingerprint !== command.eventFingerprint) throw mutationConflict(command.action);
  if (receipt.request_fingerprint !== command.fingerprint || contentFingerprint(receipt.request_intent) !== command.fingerprint) throw mutationConflict(command.action);
  const status = command.action === "create" ? 201 : 200;
  const item = object(receipt.response_item);
  if (receipt.action !== command.action || String(receipt.owner_id) !== command.userId
    || String(receipt.creation_id) !== String(event.creation_id) || receipt.event_fingerprint !== event.request_fingerprint
    || String(command.action === "create" ? receipt.creation_event_id : receipt.publication_event_id) !== String(event.id)
    || (command.action === "create" ? receipt.publication_event_id !== null : receipt.creation_event_id !== null)
    || contentFingerprint(receipt.event_snapshot) !== contentFingerprint(event.event_snapshot)
    || receipt.response_status !== status || item.id !== String(event.creation_id)
    || item.publication_version !== numeric(event.to_version) || item.publication_status !== event.to_status) throw receiptUnavailable();
  return mutation(item, true, status);
}
async function recordConsumerReceipt(tx: QueryExecutor, command: ConsumerMutationCommand, eventId: string, row: Row): Promise<ContentMutationResult> {
  const status = command.action === "create" ? 201 : 200;
  const item = privateCreation(row);
  const event = first(await tx.query<{ snapshot: Readonly<Record<string, unknown>> }>(command.action === "create"
    ? `select ${contentMutationEventSnapshotSql} snapshot from public.content_creation_events e where id=$1::uuid`
    : `select ${contentMutationEventSnapshotSql} snapshot from ${publicationEventSource()} e where id=$1::uuid`, [eventId]));
  if (!event) throw receiptUnavailable();
  await tx.query(`insert into content_mutation_receipts.receipts(source_event_key,owner_id,creation_id,action,creation_event_id,publication_event_id,
    request_intent,request_fingerprint,event_fingerprint,response_status,response_item,event_snapshot)
    values($1,$2::uuid,$3::uuid,$4,$5::uuid,$6::uuid,$7::jsonb,$8,$9,$10,$11::jsonb,$12::jsonb)`,
  [command.eventKey, command.userId, row.id, command.action, command.action === "create" ? eventId : null,
    command.action === "create" ? null : eventId, JSON.stringify(command.intent), command.fingerprint, command.eventFingerprint, status, JSON.stringify(item), JSON.stringify(event.snapshot)]);
  return mutation(item, false, status);
}
async function enqueue(tx:QueryExecutor,eventKey:string,userId:string,type:string,title:string,body:string,data:Readonly<Record<string,unknown>>,preference="interaction_enabled"):Promise<void>{await tx.query(`insert into commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload) values($1,'notification.content','content',gen_random_uuid(),$2::uuid,$3::jsonb) on conflict(event_key) do nothing`,[eventKey,userId,JSON.stringify({type,title,body,data,preference})]);}
async function publicationEvent(tx:QueryExecutor,input:{eventKey:string;fingerprint:string;creationId:string;actorId:string;role:string;action:string;fromStatus:string|null;toStatus:string;fromVersion:number;toVersion:number;reason:string;decision?:string}):Promise<Row>{const row=first(await tx.query<Row>(`insert into content_publication_events(creation_id,actor_id,actor_role,action,from_status,to_status,from_version,to_version,reason,policy_decision,source_event_key,request_fingerprint) values($1::uuid,$2::uuid,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id,creation_id,actor_id,actor_role,action,from_status,to_status,from_version,to_version,reason,created_at`,[input.creationId,input.actorId,input.role,input.action,input.fromStatus,input.toStatus,input.fromVersion,input.toVersion,input.reason,input.decision||null,input.eventKey,input.fingerprint]));if(!row)throw contentError("发布事件写入失败",409,"CONTENT_PUBLICATION_EVENT_WRITE_FAILED");return row;}
async function platformContentAudit(tx:QueryExecutor,input:{actorId:string;action:string;resourceType:string;resourceId:string;key:string;reason:string;before:unknown;after:unknown;fingerprint:string;contentEventId:string}):Promise<void>{await tx.query(`insert into platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata) values($1::uuid,'platform.content.moderate',$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9::jsonb)`,[input.actorId,input.action,input.resourceType,input.resourceId,input.key,input.reason,JSON.stringify(input.before),JSON.stringify(input.after),JSON.stringify({request_fingerprint:input.fingerprint,content_event_id:input.contentEventId})]);}
async function platformPublicationReplay(tx:QueryExecutor,eventKey:string,auditKey:string,fingerprint:string):Promise<boolean>{const row=first(await tx.query<Row>(`select e.id,e.creation_id,e.actor_id::text,e.action,e.from_status,e.to_status,e.from_version,e.to_version,e.request_fingerprint,a.id audit_id,a.actor_id::text audit_actor_id,a.permission audit_permission,a.action audit_action,a.resource_type audit_resource_type,a.resource_id audit_resource_id,a.before_state audit_before_state,a.after_state audit_after_state,a.metadata audit_metadata from content_publication_events e left join platform_admin_audit_events a on a.source_event_key=$2 where e.source_event_key=$1`,[eventKey,auditKey]));if(!row)return false;if(row.request_fingerprint!==fingerprint)throw contentError("幂等键已用于其他发布内容",409,"CONTENT_PUBLICATION_IDEMPOTENCY_CONFLICT");const before=object(row.audit_before_state),after=object(row.audit_after_state),metadata=object(row.audit_metadata),valid=Boolean(row.audit_id)&&row.audit_actor_id===row.actor_id&&row.audit_permission==="platform.content.moderate"&&row.audit_action===`content_publication.${String(row.action)}`&&row.audit_resource_type==="content_creation"&&String(row.audit_resource_id)===String(row.creation_id)&&String(before.publication_status??"")===String(row.from_status??"")&&String(after.publication_status??"")===String(row.to_status??"")&&String(metadata.content_event_id)===String(row.id)&&metadata.request_fingerprint===fingerprint;if(!valid)throw contentError("发布治理事件缺少匹配的不可变平台审计",409,"CONTENT_PUBLICATION_AUDIT_INVALID");return true;}
// A registered role is a publication prerequisite, not evidence of decoding or transcoding.
async function assertPublicationReferences(tx: QueryExecutor, userId: string, creationId: string,
  input: { readonly contentKind: string; readonly coverAssetRef: string | null; readonly videoAssetRef: string | null; readonly relatedProductIds: readonly string[] }): Promise<void> {
  if (input.contentKind === "video" && !input.videoAssetRef) throw contentError("视频作品缺少已上传的视频素材", 409, "CONTENT_VIDEO_ASSET_REQUIRED");
  if (input.relatedProductIds.length) {
    if (new Set(input.relatedProductIds).size > MAX_RELATED_PRODUCTS) throw contentError(`最多关联 ${MAX_RELATED_PRODUCTS} 件商品`, 422, "CONTENT_RELATED_PRODUCT_LIMIT");
    const products = await tx.query<Row>(publiclyOnSale(), [input.relatedProductIds]);
    if (products.rows.length !== new Set(input.relatedProductIds).size) throw contentError("关联商品不存在或已不可用", 409, "CONTENT_RELATED_PRODUCT_CONFLICT");
  }
  const references = [input.coverAssetRef, input.videoAssetRef].filter((value): value is string => Boolean(value));
  if (references.length) {
    // Callers already hold the creation lock. Keep the referenced rows stable until this publication commits.
    const assets = await tx.query<Row>(`select a.url,a.asset_type from creation_assets a join creation_projects c on c.id=a.project_id
      where a.project_id=$1::uuid and c.user_id=$2::uuid and a.url=any($3::text[]) order by a.id for share of a`, [creationId, userId, references]);
    const owned = new Set(assets.rows.map(row => String(row.url)));
    if (references.some(reference => !owned.has(reference))) throw contentError("发布素材必须来自当前作品已保存的服务端资产", 409, "CONTENT_ASSET_OWNERSHIP_CONFLICT");
    if (input.videoAssetRef && !assets.rows.some(row => row.url === input.videoAssetRef && row.asset_type === "video")) {
      throw contentError("视频引用必须来自当前作品登记的视频素材", 409, "CONTENT_VIDEO_ASSET_TYPE_CONFLICT");
    }
  }
  if (input.relatedProductIds.length) {
    await assertConsumerCanLinkProducts(tx, userId, input.relatedProductIds);
  }
}
async function assertVisibleVideoReference(tx: QueryExecutor, creation: Row): Promise<void> {
  await assertPublicationReferences(tx, String(creation.user_id), String(creation.id), {
    contentKind: String(creation.content_kind), coverAssetRef: null,
    videoAssetRef: creation.video_asset_ref == null ? null : String(creation.video_asset_ref), relatedProductIds: [],
  });
}
async function restrictedInteraction(
  tx: QueryExecutor, operation: "like" | "save" | "follow" | "block_author" | "hide_creation",
  target: string, active: boolean, key: string, fingerprint: string,
): Promise<ContentMutationResult | null> {
  if (process.env.WEB_CONSUMER_IDENTITY_SYNC !== "restricted-v1") return null;
  try {
    const result = await tx.query<{ item: Readonly<Record<string, unknown>>; replayed: boolean }>(
      "select item,replayed from ido_consumer_actions.interact($1,$2::uuid,$3,$4,$5)",
      [operation,target,active,key,fingerprint],
    );
    if (!result.rows[0]) throw new Error("CONTENT_INTERACTION_RECEIPT_MISSING");
    return mutation(result.rows[0].item,result.rows[0].replayed,200);
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? error.code : null;
    if (code === "P4101") throw contentError("幂等键已用于其他互动",409,"CONTENT_INTERACTION_IDEMPOTENCY_CONFLICT");
    if (code === "P4102") throw contentError("内容不存在或当前不可见",404,
      operation === "hide_creation" ? "PUBLIC_CONTENT_NOT_FOUND" : "CONTENT_RESOURCE_NOT_FOUND");
    if (code === "P4103") throw contentError(operation === "follow" ? "不能关注自己" : "不能屏蔽自己",400,
      operation === "follow" ? "CONTENT_FOLLOW_SELF_INVALID" : "CONTENT_BLOCK_SELF_INVALID");
    if (code === "P4104") throw contentError("创作者不存在",404);
    if (code === "P4105") throw contentError("关注操作过于频繁",429,"CONTENT_FOLLOW_RATE_LIMITED");
    throw error;
  }
}
async function interactionReplay<T>(tx:QueryExecutor,eventKey:string,fingerprint:string):Promise<T|null>{const row=first(await tx.query<Row>("select request_fingerprint,response_payload from content_interaction_events where source_event_key=$1",[eventKey]));if(!row)return null;if(row.request_fingerprint!==fingerprint)throw contentError("幂等键已用于其他互动",409,"CONTENT_INTERACTION_IDEMPOTENCY_CONFLICT");return row.response_payload as T;}
async function interactionEvent(tx:QueryExecutor,input:{eventKey:string;fingerprint:string;userId:string;creationId?:string|null;targetId?:string|null;action:string;response:unknown}):Promise<void>{await tx.query(`insert into content_interaction_events(user_id,creation_id,target_user_id,action,request_fingerprint,source_event_key,response_payload) values($1::uuid,$2::uuid,$3::uuid,$4,$5,$6,$7::jsonb)`,[input.userId,input.creationId||null,input.targetId||null,input.action,input.fingerprint,input.eventKey,JSON.stringify(input.response)]);}
async function readPublicInteractionAuthor(tx: QueryExecutor, type: ContentResourceType, id: string): Promise<string | null> {
  const installed = first(await tx.query<{ present: boolean }>(
    "select to_regprocedure('public.read_public_interaction_author_id(text,uuid)') is not null as present",
  ));
  if (!installed?.present && await isRestrictedCreationReaderRole(tx)) {
    throw contentError("公开互动读取结构尚未安装，请联系运维执行安装脚本", 503, "CONTENT_SAVED_READER_SCHEMA_REQUIRED");
  }
  const sql = installed?.present
    ? "select public.read_public_interaction_author_id($1::text,$2::uuid) as author_id"
    : publicInteractionAuthorSql;
  const row = first(await tx.query<{ author_id: string | null }>(sql, [type, id]));
  return row?.author_id ?? null;
}

async function requirePublicSaveAuthor(tx: QueryExecutor, creationId: string): Promise<string> {
  const authorId = await readPublicInteractionAuthor(tx, "creation", creationId);
  if (!authorId) throw contentError("内容不存在或当前不可见", 404, "CONTENT_RESOURCE_NOT_FOUND");
  return authorId;
}

async function available(tx:QueryExecutor,id:string):Promise<Row>{const row=first(await tx.query<Row>("select * from creation_projects where id=$1::uuid and publication_status='published' and moderation_status='active' and visibility='public'",[id]));if(!row)throw contentError("内容不存在或当前不可见",404,"CONTENT_RESOURCE_NOT_FOUND");return row;}
async function resource(tx:QueryExecutor,type:ContentResourceType,id:string,forUpdate=false):Promise<Row|null>{return first(await tx.query<Row>(type==="creation"?`select id,user_id,moderation_status,publication_status as status,content_kind,video_asset_ref from creation_projects where id=$1::uuid${forUpdate?" for update":""}`:`select id,user_id,moderation_status,status from content_comments where id=$1::uuid${forUpdate?" for update":""}`,[id]));}

async function bindDraftMaterials(tx: QueryExecutor, user: string, creation: string, ids: unknown) {
  const selected = materialIds(ids, 2), images: string[] = [], videos: string[] = [];
  for (const id of selected) {
    if (restrictedConsumerWrites()) {
      const bound=(await tx.query<{public_url:string;content_type:string}>("select * from ido_consumer_writes.link_draft_material($1::uuid,$2::uuid)",[creation,id])).rows[0];
      if(!bound)throw materialError("NOT_AVAILABLE",404);
      (bound.content_type.startsWith("video/")?videos:images).push(bound.public_url);
      continue;
    }
    const material = await requireMaterialAccess(tx, user, id);
    if (material.ownerId !== user) throw materialError("OWNERSHIP_CONFLICT",403);
    const video=material.contentType.startsWith("video/");
    (video?videos:images).push(material.publicUrl);
    await tx.query("insert into creation_assets(id,project_id,asset_type,url,metadata) values($1::uuid,$2::uuid,$3,$4,$5::jsonb)",
      [randomUUID(),creation,video?"video":"image",material.publicUrl,JSON.stringify({materialId:id,sha256:material.sha256})]);
  }
  if (images.length>1 || videos.length>1 || videos.length && !images.length) throw materialError("COVER_REQUIRED",400);
  return { cover:images[0]??null,video:videos[0]??null };
}
export function createPostgresContentRepository(database:Database,options:{publicationGovernanceEnabled?:boolean}={}):ContentRepository{
  async function publishCommand(command: ConsumerMutationCommand, id: string,
    resolve: (current: Row) => { readonly input: PublicationInput; readonly decision: "allow" | "review" }): Promise<ContentMutationResult> {
    return database.run(async tx => {
      await prepareConsumerMutation(tx, command);
      const replay = await consumerMutationReplay(tx, command);
      if (replay) return replay;
      const current = await ownedMutationTarget(tx, command.userId, id);
      // Omitted HTTP fields are normalized once, after the original-event lock.
      const resolved = resolve(current), input = resolved.input;
      if(restrictedConsumerWrites()){
        const selected=object(current.payload).materialIds;
        if(Array.isArray(selected))materialIds(selected,2);
        const change=await changeOwnPublication(tx,id,command.eventKey,command.eventFingerprint,{...input,action:"publish",decision:resolved.decision});
        return recordConsumerReceipt(tx,command,change.eventId,change.creation);
      }
      let decision = resolved.decision;
      if (Array.isArray(object(current.payload).materialIds) && (object(current.payload).materialIds as unknown[]).length) {
        for(const materialId of materialIds(object(current.payload).materialIds,2))await requireMaterialAccess(tx,command.userId,materialId);
        decision="review";
      }
      const version = numeric(current.publication_version);
      if (version !== input.expectedVersion) throw contentError("作品已在其他页面更新", 409, "CONTENT_PUBLICATION_VERSION_CONFLICT");
      await assertPublicationReferences(tx, command.userId, id, input);
      if (options.publicationGovernanceEnabled) {
        const settings = (await tx.query<{ require_publication_review: boolean }>("select require_publication_review from platform_content_settings where singleton=true")).rows[0];
        if (!settings) throw contentError("平台发布审核配置缺失", 503);
        const rules = (await tx.query<{ term: string; match_mode: string; decision: string }>("select payload->>'term' term,payload->>'match_mode' match_mode,payload->>'decision' decision from policy_governance_resources where resource_type='sensitive_term' and status='active' and payload->'scopes' ? 'content'")).rows;
        const governed = publicationPolicyDecision(input.body, publicationPolicyDecision(input.title, decision, false, rules), settings.require_publication_review, rules);
        if (governed === "block") throw contentError("内容命中平台禁止规则", 422, "SENSITIVE_POLICY_BLOCKED");
        decision = governed;
      }
      const nextVersion = version + 1, status = decision === "review" ? "pending_review" : "published", timestamp = now();
      await tx.query(`update creation_projects set content_kind=$3,public_title=$4,public_body=$5,cover_asset_ref=$6,video_asset_ref=$7,
        related_product_ids=$8::uuid[],publication_version=$9,publication_status=$10,publication_policy_decision=$11,visibility='public',
        published_at=case when $10='published' then $12::timestamptz else null end,status=case when $10='published' then 'published' else 'completed' end,
        updated_at=$12::timestamptz where id=$1::uuid and user_id=$2::uuid`,
      [id, command.userId, input.contentKind, input.title, input.body, input.coverAssetRef, input.videoAssetRef, input.relatedProductIds, nextVersion, status, decision, timestamp]);
      const event = await publicationEvent(tx, { eventKey: command.eventKey, fingerprint: command.eventFingerprint, creationId: id,
        actorId: command.userId, role: "consumer", action: "publish", fromStatus: String(current.publication_status), toStatus: status,
        fromVersion: version, toVersion: nextVersion, reason: "", decision });
      const row = first(await tx.query<Row>("select * from creation_projects where id=$1::uuid", [id]));
      if (!row) throw receiptUnavailable();
      return recordConsumerReceipt(tx, command, String(event.id), row);
    });
  }
  return{
  ensurePrincipal(principal,purpose){return database.run(tx=>ensureActor(tx,principal,purpose));},
  listCreations(userId,cursor,limit){return database.run(async tx=>{await setAccount(tx,userId);const params:unknown[]=[userId,limit+1],cursorSql=cursor?"and (updated_at,id)<($3::timestamptz,$4::uuid)":"";if(cursor)params.push(cursor.at,cursor.id);const rows=(await tx.query<Row>(`select id,product_id,title,payload,status,content_kind,publication_status,publication_version,created_at,updated_at,updated_at::text cursor_at from ${restrictedConsumerWrites() ? "ido_consumer_writes.own_creations" : "public.creation_projects"} where user_id=$1::uuid ${cursorSql} order by updated_at desc,id desc limit $2`,params)).rows,has=rows.length>limit,page=rows.slice(0,limit),last=page.at(-1);return{items:page.map(creationSummary),nextCursor:has&&last?encodeOwnedCollectionCursor("creation",last.cursor_at??last.updated_at,last.id,userId):null};});},
  saveCreation(userId,input,key,fingerprint){
    // The existing 64 KiB limit applies to payload, not its normalized envelope.
    const frozen = object(captureContentJson(input, 131072));
    const command = consumerCommand("create", userId, `content-draft:${userId}:${key}`, null, { version: 1, action: "create", input: frozen }, fingerprint);
    return database.run(async tx => {
      await prepareConsumerMutation(tx, command);
      const replay = await consumerMutationReplay(tx, command);
      if (replay) return replay;
      const productId = frozen.product_id ? String(frozen.product_id) : null;
      if (productId && !first(await tx.query<Row>(activeProductLookupSql(), [productId]))) throw contentError("关联商品不存在或已不可用", 409, "CREATION_PRODUCT_INVALID");
      const drafts = restrictedConsumerWrites() ? "ido_consumer_writes.private_drafts" : "creation_projects";
      let row = first(await tx.query<Row>(`insert into ${drafts}(user_id,product_id,title,payload,status,content_kind,publication_status,moderation_status,visibility)
        values($1::uuid,$2::uuid,$3,$4::jsonb,'draft','design','draft','active','private') returning *`,
      [userId, productId, frozen.title || null, JSON.stringify(frozen.payload || {})]));
      if (!row) throw contentError("作品保存失败", 409);
      if (Array.isArray(object(frozen.payload).materialIds) && (object(frozen.payload).materialIds as unknown[]).length) {
        const refs=await bindDraftMaterials(tx,userId,String(row.id),object(frozen.payload).materialIds);
        row=first(await tx.query<Row>(`update ${drafts} set cover_asset_ref=$2,video_asset_ref=$3 where id=$1::uuid returning *`,[row.id,refs.cover,refs.video]));
        if(!row)throw contentError("作品保存失败",409);
      }
      const event = first(await tx.query<Row>(`insert into content_creation_events(user_id,creation_id,action,source_event_key,request_fingerprint)
        values($1::uuid,$2::uuid,'create',$3,$4) returning id`, [userId, row.id, command.eventKey, command.eventFingerprint]));
      if (!event) throw receiptUnavailable();
      return recordConsumerReceipt(tx, command, String(event.id), row);
    });
  },
  updateCreation(userId,id,input,key,fingerprint){
    return database.run(async tx => {
      await setAccount(tx, userId);
      const eventKey = `content-draft-update:${userId}:${key}`;
      await lock(tx, eventKey);
      const profile = await lockConsumerProfile(tx, userId);
      if (!profile || profile.account_status !== "active") throw contentError("账号当前不可操作作品", 403, "CONTENT_ACCOUNT_INACTIVE");
      const edits = restrictedConsumerWrites() ? "ido_consumer_writes.draft_edits" : "public.content_publication_events";
      const drafts = restrictedConsumerWrites() ? "ido_consumer_writes.private_drafts" : "creation_projects";
      const replay = first(await tx.query<Row>(`select actor_id,creation_id,action,request_fingerprint,metadata from ${edits} where source_event_key=$1`, [eventKey]));
      if (replay) {
        if (String(replay.actor_id) !== userId || String(replay.creation_id) !== id || replay.action !== "draft_update" || replay.request_fingerprint !== fingerprint) {
          throw contentError("幂等键已用于其他草稿保存", 409, "CONTENT_DRAFT_IDEMPOTENCY_CONFLICT");
        }
        const savedItem = object(object(replay.metadata).response_item);
        if (!savedItem.id) throw receiptUnavailable();
        return mutation(savedItem, true, 200);
      }
      const current = await ownedMutationTarget(tx, userId, id);
      if (current.publication_status !== "draft" || current.visibility !== "private") {
        throw contentError("仅私密草稿支持直接保存修改", 409, "CONTENT_DRAFT_UPDATE_STATE_CONFLICT");
      }
      const version = numeric(current.publication_version);
      if (version !== input.expectedVersion) {
        throw contentError("作品已在其他页面更新", 409, "CONTENT_PUBLICATION_VERSION_CONFLICT");
      }
      if (input.relatedProductIds && input.relatedProductIds.length) {
        if (new Set(input.relatedProductIds).size > MAX_RELATED_PRODUCTS) throw contentError(`最多关联 ${MAX_RELATED_PRODUCTS} 件商品`, 422, "CONTENT_RELATED_PRODUCT_LIMIT");
        const products = await tx.query<Row>(publiclyOnSale(), [input.relatedProductIds]);
        if (products.rows.length !== new Set(input.relatedProductIds).size) throw contentError("关联商品不存在或已不可用", 409, "CONTENT_RELATED_PRODUCT_CONFLICT");
      }
      const nextVersion = version + 1;
      const timestamp = now();
      const row = first(await tx.query<Row>(
        `update ${drafts}
         set title=$3,
             public_title=$3,
             public_body=$4,
             payload=coalesce(payload,'{}'::jsonb) || jsonb_build_object('title',$3::text,'story',$4::text),
             related_product_ids=coalesce($5::uuid[],related_product_ids),
             publication_version=$6,
             publication_status='draft',
             status='draft',
             visibility='private',
             published_at=null,
             updated_at=$7::timestamptz
         where id=$1::uuid and user_id=$2::uuid
         returning *`,
        [id, userId, input.title, input.body, input.relatedProductIds ?? null, nextVersion, timestamp],
      ));
      if (!row) throw contentError("草稿保存失败", 409);
      const item = privateCreation(row);
      await tx.query(
        `insert into ${restrictedConsumerWrites() ? "ido_consumer_writes.draft_edits" : "content_publication_events"}(creation_id,actor_id,actor_role,action,from_status,to_status,from_version,to_version,reason,policy_decision,source_event_key,request_fingerprint,metadata)
         values($1::uuid,$2::uuid,'consumer','draft_update','draft','draft',$3,$4,'','allow',$5,$6,$7::jsonb)`,
        [id, userId, version, nextVersion, eventKey, fingerprint, JSON.stringify({ response_item: item })],
      );
      return mutation(item, false, 200);
    });
  },
  getOwnedCreation(userId,id){return database.run(async tx=>{await setAccount(tx,userId);const row=first(await tx.query<Row>(`select * from ${restrictedConsumerWrites() ? "ido_consumer_writes.own_creations" : "public.creation_projects"} where id=$1::uuid and user_id=$2::uuid`,[id,userId]));return row?privateCreation(row):null;});},
  listLinkableProducts(userId,source,limit){return database.run(async tx=>{await setAccount(tx,userId);
    return (await tx.query<Row>(restrictedConsumerWrites() ? (source === "bought" ? "select * from ido_consumer_writes.link_bought($1,$2)" : "select * from ido_consumer_writes.link_favorites($1,$2)") : LINKABLE[source],[userId,limit])).rows.map(row=>({id:String(row.id),name:String(row.name),cover_url:row.cover_url==null?null:String(row.cover_url),
      price:Number(row.base_price),currency:String(row.currency)}));});},
  listFavorites(userId,cursor,limit){return database.run(async tx=>{await setAccount(tx,userId);const params:unknown[]=[userId,limit+1],cursorSql=cursor?"and (created_at,product_id)<($3::timestamptz,$4::uuid)":"";if(cursor)params.push(cursor.at,cursor.id);const rows=(await tx.query<Row>(`select product_id,created_at,created_at::text cursor_at from product_favorites where user_id=$1::uuid ${cursorSql} order by created_at desc,product_id desc limit $2`,params)).rows,has=rows.length>limit,page=rows.slice(0,limit),last=page.at(-1);return{items:page.map(row=>favoriteState(String(row.product_id),row)),nextCursor:has&&last?encodeOwnedCollectionCursor("favorite",last.cursor_at??last.created_at,last.product_id,userId):null};});},
  listSavedCreations(userId,cursor,limit){return database.run(async tx=>{
    await setAccount(tx,userId);
    let rows:readonly Row[];
    if(await savedCreationsReaderAvailable(tx)){
      rows=(await tx.query<Row>("select * from public.read_viewer_saved_public_creations($1::uuid,$2::timestamptz,$3::uuid,$4::integer)",[userId,cursor?.at??null,cursor?.id??null,limit+1])).rows;
    }else{
      if(await isRestrictedCreationReaderRole(tx))throw contentError("收藏作品公开读取结构尚未安装，请联系运维执行安装脚本",503,"CONTENT_SAVED_READER_SCHEMA_REQUIRED");
      const params:unknown[]=[userId,limit+1],cursorSql=cursor?"and (r.created_at,r.creation_id)<($3::timestamptz,$4::uuid)":"";
      if(cursor)params.push(cursor.at,cursor.id);
      rows=(await tx.query<Row>(`with saved_page as (select c.*,r.created_at saved_at,to_char(r.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') cursor_at,p.display_name author_name,p.avatar_url author_avatar_url,${presentationStoreSql("p")} author_store_id,exists(select 1 from content_reactions lk where lk.creation_id=c.id and lk.user_id=$1::uuid and lk.reaction_kind='like') viewer_liked,true viewer_saved,exists(select 1 from content_follows f where f.creator_id=c.user_id and f.follower_id=$1::uuid) viewer_following from content_reactions r join creation_projects c on c.id=r.creation_id left join profiles p on p.id=c.user_id where r.user_id=$1::uuid and r.reaction_kind='save' and c.publication_status='published' and c.moderation_status='active' and c.visibility='public' ${cursorSql} order by r.created_at desc,r.creation_id desc limit $2), saves as (select saved.creation_id,count(*) save_count from content_reactions saved join saved_page on saved_page.id=saved.creation_id where saved.reaction_kind='save' group by saved.creation_id) select saved_page.*,coalesce(saves.save_count,0) save_count from saved_page left join saves on saves.creation_id=saved_page.id order by saved_page.saved_at desc,saved_page.id desc`,params)).rows;
    }
    const has=rows.length>limit,page=rows.slice(0,limit),last=page.at(-1);
    return{items:(await withAuthorCreatorBadges(tx,await withOnSaleRelatedProducts(tx,page))).map(publicCreation),nextCursor:has&&last?encodeOwnedCollectionCursor("saved_creation",last.cursor_at??last.saved_at,last.id,userId):null};
  });},
  getProductFavorite(userId,productId){return database.run(async tx=>{await setAccount(tx,userId);const row=first(await tx.query<Row>("select product_id,created_at from product_favorites where user_id=$1::uuid and product_id=$2::uuid",[userId,productId]));return favoriteState(productId,row);});},
  setProductFavorite(userId,productId,active,key,fingerprint){return database.run(async tx=>{await setAccount(tx,userId);const eventKey=`content-favorite:${userId}:${key}`;await lock(tx,eventKey);const replay=first(await tx.query<Row>("select request_fingerprint,response_payload from content_favorite_mutation_receipts where user_id=$1::uuid and idempotency_key=$2::uuid",[userId,key]));if(replay){if(replay.request_fingerprint!==fingerprint)throw contentError("幂等键已用于其他收藏意图",409,"CONTENT_FAVORITE_IDEMPOTENCY_CONFLICT");return mutation(object(replay.response_payload),true,active?201:200);}let row:Row|null=null;if(active){if(!first(await tx.query<Row>(activeProductLookupSql(),[productId])))throw contentError("商品不存在或已不可用",409,"CONTENT_FAVORITE_PRODUCT_INVALID");row=first(await tx.query<Row>("insert into product_favorites(user_id,product_id) values($1::uuid,$2::uuid) on conflict(user_id,product_id) do update set created_at=product_favorites.created_at returning product_id,created_at",[userId,productId]));if(!row)throw contentError("收藏失败",409,"CONTENT_FAVORITE_WRITE_FAILED");}else{await tx.query("delete from product_favorites where user_id=$1::uuid and product_id=$2::uuid",[userId,productId]);}const response=favoriteState(productId,row);await tx.query("insert into content_favorite_mutation_receipts(user_id,idempotency_key,product_id,active,request_fingerprint,response_payload) values($1::uuid,$2::uuid,$3::uuid,$4,$5,$6::jsonb)",[userId,key,productId,active,fingerprint,JSON.stringify(response)]);return mutation(response,false,active?201:200);});},
  listFeed(viewerId,cursor,limit,followingOnly=false){return database.run(async tx=>{
    let rows = await readVisibleCreations(tx, viewerId, null, cursor, followingOnly, limit + 1);
    if (rows === null) {
      const hasBlocks=viewerId?await contentViewerBlocksAvailable(tx):false;
      const blocksSql=hasBlocks?"and not exists(select 1 from public.content_blocked_authors b where b.user_id=$1::uuid and b.author_id=c.user_id) and not exists(select 1 from public.content_hidden_creations h where h.user_id=$1::uuid and h.creation_id=c.id)":"";
      const params:unknown[]=[viewerId,limit+1,followingOnly],cursorSql=cursor?"and (c.published_at,c.id)<($4::timestamptz,$5::uuid)":"";
      if(cursor)params.push(cursor.at,cursor.id);
      rows=(await tx.query<Row>(`with feed_page as (select c.*,c.published_at::text cursor_at,p.display_name author_name,p.avatar_url author_avatar_url,${presentationStoreSql("p")} author_store_id,exists(select 1 from content_reactions r where r.creation_id=c.id and r.user_id=$1::uuid and r.reaction_kind='like') viewer_liked,exists(select 1 from content_reactions r where r.creation_id=c.id and r.user_id=$1::uuid and r.reaction_kind='save') viewer_saved,exists(select 1 from content_follows f where f.creator_id=c.user_id and f.follower_id=$1::uuid) viewer_following from creation_projects c left join profiles p on p.id=c.user_id where c.publication_status='published' and c.moderation_status='active' and c.visibility='public' and ($3::boolean=false or exists(select 1 from content_follows f where f.creator_id=c.user_id and f.follower_id=$1::uuid)) ${blocksSql} ${cursorSql} order by c.published_at desc,c.id desc limit $2), saves as (select saved.creation_id,count(*) save_count from content_reactions saved join feed_page on feed_page.id=saved.creation_id where saved.reaction_kind='save' group by saved.creation_id) select feed_page.*,coalesce(saves.save_count,0) save_count from feed_page left join saves on saves.creation_id=feed_page.id order by feed_page.published_at desc,feed_page.id desc`,params)).rows;
    }
    const has=rows.length>limit,page=rows.slice(0,limit),last=page.at(-1);
    return{items:(await withAuthorCreatorBadges(tx,await withOnSaleRelatedProducts(tx,page))).map(publicCreation),nextCursor:has&&last?encodeCursor(last.cursor_at??last.published_at,last.id):null};
  });},
  listViewerBlocks(userId){return database.run(async tx=>{
    await setAccount(tx,userId);
    await requireContentViewerBlocksSchema(tx);
    const blocked=(await tx.query<{author_id:string}>("select author_id::text from public.content_blocked_authors where user_id=$1::uuid order by created_at desc",[userId])).rows.map(r=>String(r.author_id));
    const hidden=(await tx.query<{creation_id:string}>("select creation_id::text from public.content_hidden_creations where user_id=$1::uuid order by created_at desc",[userId])).rows.map(r=>String(r.creation_id));
    return{blocked_author_ids:blocked,hidden_creation_ids:hidden};
  });},
  setAuthorBlocked(userId,authorId,active,key,fingerprint){return database.run(async tx=>{
    await setAccount(tx,userId);
    await requireContentViewerBlocksSchema(tx);
    const restricted = await restrictedInteraction(tx,"block_author",authorId,active,key,fingerprint);
    if (restricted) return restricted;
    const eventKey=`content-interaction:${userId}:${key}`;
    await lock(tx,eventKey);
    const replay=await interactionReplay<Readonly<Record<string,unknown>>>(tx,eventKey,fingerprint);
    if(replay)return mutation(replay,true,200);
    if(userId===authorId)throw contentError("不能屏蔽自己",400,"CONTENT_BLOCK_SELF_INVALID");
    if(active){
      if(!first(await tx.query<Row>("select id from profiles where id=$1::uuid",[authorId])))throw contentError("创作者不存在",404);
      await tx.query("insert into public.content_blocked_authors(user_id,author_id) values($1::uuid,$2::uuid) on conflict do nothing",[userId,authorId]);
      await tx.query("delete from content_follows where follower_id=$1::uuid and creator_id=$2::uuid",[userId,authorId]);
    }else{
      await tx.query("delete from public.content_blocked_authors where user_id=$1::uuid and author_id=$2::uuid",[userId,authorId]);
    }
    const response={author_id:authorId,active};
    await interactionEvent(tx,{eventKey,fingerprint,userId,targetId:authorId,action:active?"block_author":"unblock_author",response});
    return mutation(response,false,200);
  });},
  setCreationHidden(userId,creationId,active,key,fingerprint){return database.run(async tx=>{
    await setAccount(tx,userId);
    await requireContentViewerBlocksSchema(tx);
    const restricted = await restrictedInteraction(tx,"hide_creation",creationId,active,key,fingerprint);
    if (restricted) return restricted;
    const eventKey=`content-interaction:${userId}:${key}`;
    await lock(tx,eventKey);
    const replay=await interactionReplay<Readonly<Record<string,unknown>>>(tx,eventKey,fingerprint);
    if(replay)return mutation(replay,true,200);
    if(active){
      const existing=first(await tx.query<Row>("select creation_id from public.content_hidden_creations where user_id=$1::uuid and creation_id=$2::uuid",[userId,creationId]));
      if(!existing){
        const hasPublicCheck=(await tx.query<{present:boolean}>("select to_regprocedure('public.is_public_creation_available(uuid)') is not null present")).rows[0]?.present===true;
        if(hasPublicCheck){
          const ok=(await tx.query<{available:boolean}>("select public.is_public_creation_available($1::uuid) available",[creationId])).rows[0]?.available===true;
          if(!ok)throw contentError("作品不存在或已不可用",404,"PUBLIC_CONTENT_NOT_FOUND");
        }else{
          await available(tx,creationId);
        }
      }
      await tx.query("insert into public.content_hidden_creations(user_id,creation_id) values($1::uuid,$2::uuid) on conflict do nothing",[userId,creationId]);
    }else{
      await tx.query("delete from public.content_hidden_creations where user_id=$1::uuid and creation_id=$2::uuid",[userId,creationId]);
    }
    const response={creation_id:creationId,active};
    await interactionEvent(tx,{eventKey,fingerprint,userId,creationId,action:active?"hide_creation":"unhide_creation",response});
    return mutation(response,false,200);
  });},
  getPublicEntity(viewerId,type,id,query){return readPublicContentEntity(database,viewerId,type,id,query);},
  listFollowingStores(userId){return database.run(async tx=>{await setAccount(tx,userId);return listMarketFollowingStores(tx,userId);});},
  listFollowingProducts(userId,query){return database.run(async tx=>{await setAccount(tx,userId);return listMarketFollowingProducts(tx,userId,query);});},
  getPublicCreation(viewerId,id){return database.run(async tx=>{
    const projected = await readVisibleCreations(tx, viewerId, id, null, false, 1);
    let row: Row | undefined | null;
    if (projected === null) {
      const hasBlocks = viewerId ? await contentViewerBlocksAvailable(tx) : false;
      const blockSql = hasBlocks ? "and not exists (select 1 from public.content_blocked_authors b where b.user_id=$2::uuid and b.author_id=c.user_id) and not exists (select 1 from public.content_hidden_creations h where h.user_id=$2::uuid and h.creation_id=c.id)" : "";
      row = first(await tx.query<Row>(`select c.*,p.display_name author_name,p.avatar_url author_avatar_url,${presentationStoreSql("p")} author_store_id,(select count(*) from content_reactions saved where saved.creation_id=c.id and saved.reaction_kind='save') save_count,exists(select 1 from content_reactions r where r.creation_id=c.id and r.user_id=$2::uuid and r.reaction_kind='like') viewer_liked,exists(select 1 from content_reactions r where r.creation_id=c.id and r.user_id=$2::uuid and r.reaction_kind='save') viewer_saved,exists(select 1 from content_follows f where f.creator_id=c.user_id and f.follower_id=$2::uuid) viewer_following from creation_projects c left join profiles p on p.id=c.user_id where c.id=$1::uuid and c.publication_status='published' and c.moderation_status='active' and c.visibility='public' ${blockSql}`, [id, viewerId]));
    } else {
      row = projected[0];
    }
    return row ? publicCreation((await withAuthorCreatorBadges(tx, await withOnSaleRelatedProducts(tx, [row])))[0]!) : null;
  });},
  listPublications(userId,cursor,limit){return database.run(async tx=>{await setAccount(tx,userId);const params:unknown[]=[userId,limit+1],cursorSql=cursor?"and (c.updated_at,c.id)<($3::timestamptz,$4::uuid)":"";if(cursor)params.push(cursor.at,cursor.id);const rows=(await tx.query<Row>(`select c.*,c.updated_at::text cursor_at from ${process.env.WEB_CONSUMER_IDENTITY_SYNC==="restricted-v1" ? "ido_consumer_writes.own_creations" : "creation_projects"} c where c.user_id=$1::uuid ${cursorSql} order by c.updated_at desc,c.id desc limit $2`,params)).rows,has=rows.length>limit,page=rows.slice(0,limit),last=page.at(-1);return{items:page.map(privateCreation),nextCursor:has&&last?encodeOwnedPublicationCursor(last.cursor_at??last.updated_at,last.id,userId):null};});},
  publish(userId,id,input,key,fingerprint,decision){
    const frozen: PublicationInput = Object.freeze({ ...input, relatedProductIds: Object.freeze([...input.relatedProductIds]) });
    const command = consumerCommand("publish", userId, `content-publication:${userId}:${key}`, id,
      { version: 1, action: "publish", mode: "normalized", creationId: id, input: frozen, decision }, fingerprint);
    return publishCommand(command, id, () => ({ input: frozen, decision }));
  },
  publishRequest(userId,id,request: PublicationRequest,key){
    const frozen = capturePublicationRequest(request.fields);
    const command = consumerCommand("publish", userId, `content-publication:${userId}:${key}`, id,
      { version: 1, action: "publish", mode: "request", creationId: id, fields: frozen.fields });
    return publishCommand(command, id, current => {
      // Preserve the old service's DTO-based defaults; only their timing changes.
      const input = normalizePublication(frozen.fields, privateCreation(current));
      const decision = assessContent(`${input.title}\n${input.body}`);
      if (decision === "block") throw contentError("内容命中平台禁止规则，请修改后再提交", 422, "SENSITIVE_POLICY_BLOCKED");
      return { input, decision };
    });
  },
  withdraw(userId,id,expectedVersion,reason,key,fingerprint){
    const command = consumerCommand("withdraw", userId, `content-publication-delete:${userId}:${key}`, id,
      { version: 1, action: "withdraw", creationId: id, expectedVersion, reason }, fingerprint);
    return database.run(async tx => {
      await prepareConsumerMutation(tx, command);
      const replay = await consumerMutationReplay(tx, command);
      if (replay) return replay;
      const current = await ownedMutationTarget(tx, userId, id);
      const version = numeric(current.publication_version);
      if (version !== expectedVersion) throw contentError("作品已在其他页面更新", 409, "CONTENT_PUBLICATION_VERSION_CONFLICT");
      if(restrictedConsumerWrites()){
        const change=await changeOwnPublication(tx,id,command.eventKey,command.eventFingerprint,{action:"withdraw",expectedVersion,reason});
        return recordConsumerReceipt(tx,command,change.eventId,change.creation);
      }
      await tx.query(`update creation_projects set publication_status='deleted',visibility='private',publication_version=publication_version+1,
        published_at=null,deleted_at=now(),updated_at=now() where id=$1::uuid`, [id]);
      const event = await publicationEvent(tx, { eventKey: command.eventKey, fingerprint: command.eventFingerprint, creationId: id,
        actorId: userId, role: "consumer", action: "delete", fromStatus: String(current.publication_status), toStatus: "deleted",
        fromVersion: version, toVersion: version + 1, reason });
      const row = first(await tx.query<Row>("select * from creation_projects where id=$1::uuid", [id]));
      if (!row) throw receiptUnavailable();
      return recordConsumerReceipt(tx, command, String(event.id), row);
    });
  },
  reviewPublication(actorId,id,action,reason,key,fingerprint,expectedVersion){return database.run(async tx=>{const eventKey=`content-publication-review:${actorId}:${key}`,auditKey=`content-publication-review-audit:${actorId}:${key}`;await lock(tx,eventKey);if(await platformPublicationReplay(tx,eventKey,auditKey,fingerprint)){const row=first(await tx.query<Row>("select * from creation_projects where id=$1::uuid",[id]));if(!row)throw contentError("作品不存在",404);return privateCreation(row);}if(first(await tx.query<Row>("select id from platform_admin_audit_events where source_event_key=$1",[auditKey])))throw contentError("发布治理审计键已被其他记录占用",409,"CONTENT_PUBLICATION_AUDIT_CONFLICT");const current=first(await tx.query<Row>("select * from creation_projects where id=$1::uuid for update",[id]));if(!current||current.publication_status!=="pending_review"||(expectedVersion!==undefined&&numeric(current.publication_version)!==expectedVersion))throw contentError("审核状态已经变化",409,"CONTENT_PUBLICATION_REVIEW_CONFLICT");if(action==="approve")await assertVisibleVideoReference(tx,current);const next=action==="approve"?"published":"rejected",timestamp=now(),version=numeric(current.publication_version);await tx.query(`update creation_projects set publication_status=$2,publication_review_note=$3,publication_reviewed_by=$4::uuid,publication_reviewed_at=$5::timestamptz,published_at=case when $2='published' then $5::timestamptz else null end,status=case when $2='published' then 'published' else 'completed' end,updated_at=$5::timestamptz where id=$1::uuid`,[id,next,reason,actorId,timestamp]);const event=await publicationEvent(tx,{eventKey,fingerprint,creationId:id,actorId,role:"platform",action:`review_${action}`,fromStatus:"pending_review",toStatus:next,fromVersion:version,toVersion:version,reason});await platformContentAudit(tx,{actorId,action:`content_publication.review_${action}`,resourceType:"content_creation",resourceId:id,key:auditKey,reason,before:{publication_status:"pending_review",publication_version:version},after:{publication_status:next,publication_version:version},fingerprint,contentEventId:String(event.id)});await enqueue(tx,`${eventKey}:notification`,String(current.user_id),"content_publication",action==="approve"?"你的作品已通过发布审核":"你的作品发布审核未通过",reason,{creation_id:id,action});const row=first(await tx.query<Row>("select * from creation_projects where id=$1::uuid",[id]));return privateCreation(row||current);});},
  submitPublicationAppeal(userId,id,version,reason,key,fingerprint){return database.run(async tx=>{await setAccount(tx,userId);
    if (process.env.WEB_CONSUMER_IDENTITY_SYNC === "restricted-v1") {
      const result = (await tx.query<{outcome:string;item:Row}>("select * from ido_consumer_writes.appeal_publication($1,$2,$3,$4,$5)",[id,version,reason,key,fingerprint])).rows[0];
      if (result?.outcome === "ok") return result.item;
      if (result?.outcome === "key") throw contentError("幂等键已用于其他申诉",409,"CONTENT_PUBLICATION_IDEMPOTENCY_CONFLICT");
      throw contentError("当前发布版本不能申诉",409,"CONTENT_PUBLICATION_APPEAL_STATE_CONFLICT");
    }
    const eventKey=`content-publication-appeal:${userId}:${key}`;await lock(tx,eventKey);const replay=first(await tx.query<Row>("select * from content_publication_appeals where source_event_key=$1",[eventKey]));if(replay){if(replay.request_fingerprint!==fingerprint)throw contentError("幂等键已用于其他申诉",409);return replay;}const creation=first(await tx.query<Row>("select * from creation_projects where id=$1::uuid and user_id=$2::uuid for update",[id,userId]));if(!creation||creation.publication_status!=="rejected"||numeric(creation.publication_version)!==version)throw contentError("当前发布版本不能申诉",409,"CONTENT_PUBLICATION_APPEAL_STATE_CONFLICT");const row=first(await tx.query<Row>(`insert into content_publication_appeals(creation_id,publication_version,submitted_by,reason,request_fingerprint,source_event_key) values($1::uuid,$2,$3::uuid,$4,$5,$6) returning *`,[id,version,userId,reason,fingerprint,eventKey]));if(!row)throw contentError("申诉创建失败",409);return row;});},
  reviewPublicationAppeal(actorId,id,action,reason,key,fingerprint){return database.run(async tx=>{const eventKey=`content-publication-appeal-review:${actorId}:${key}`,auditKey=`content-publication-appeal-review-audit:${actorId}:${key}`;await lock(tx,eventKey);if(await platformPublicationReplay(tx,eventKey,auditKey,fingerprint)){const row=first(await tx.query<Row>("select * from content_publication_appeals where id=$1::uuid",[id]));if(!row)throw contentError("申诉不存在",404);return row;}if(first(await tx.query<Row>("select id from platform_admin_audit_events where source_event_key=$1",[auditKey])))throw contentError("发布申诉审计键已被其他记录占用",409,"CONTENT_PUBLICATION_AUDIT_CONFLICT");const appeal=first(await tx.query<Row>("select * from content_publication_appeals where id=$1::uuid for update",[id]));if(!appeal||appeal.status!=="pending")throw contentError("申诉状态已经变化",409);const creation=first(await tx.query<Row>("select * from creation_projects where id=$1::uuid for update",[appeal.creation_id]));if(!creation||creation.publication_status!=="rejected"||numeric(creation.publication_version)!==numeric(appeal.publication_version))throw contentError("申诉对应作品已变化",409);if(action==="approve")await assertVisibleVideoReference(tx,creation);const next=action==="approve"?"published":"rejected",version=numeric(appeal.publication_version);await tx.query("update content_publication_appeals set status=$2,reviewed_by=$3::uuid,reviewed_at=now(),resolution_note=$4,updated_at=now() where id=$1::uuid",[id,action==="approve"?"approved":"rejected",actorId,reason]);if(action==="approve")await tx.query("update creation_projects set publication_status='published',status='published',published_at=now(),updated_at=now() where id=$1::uuid",[appeal.creation_id]);const event=await publicationEvent(tx,{eventKey,fingerprint,creationId:String(appeal.creation_id),actorId,role:"platform",action:`appeal_${action}`,fromStatus:"rejected",toStatus:next,fromVersion:version,toVersion:version,reason});await platformContentAudit(tx,{actorId,action:`content_publication.appeal_${action}`,resourceType:"content_creation",resourceId:String(appeal.creation_id),key:auditKey,reason,before:{publication_status:"rejected",publication_version:version,appeal_id:id,appeal_status:"pending"},after:{publication_status:next,publication_version:version,appeal_id:id,appeal_status:action==="approve"?"approved":"rejected"},fingerprint,contentEventId:String(event.id)});await enqueue(tx,`${eventKey}:notification`,String(creation.user_id),"content_publication",action==="approve"?"你的发布申诉已通过":"你的发布申诉未通过",reason,{creation_id:appeal.creation_id,appeal_id:id,action});return first(await tx.query<Row>("select * from content_publication_appeals where id=$1::uuid",[id]))||appeal;});},
  setFollow(userId,creatorId,active,key,fingerprint){return database.run(async tx=>{await setAccount(tx,userId);
    const restricted = await restrictedInteraction(tx,"follow",creatorId,active,key,fingerprint);
    if (restricted) return restricted;
    const eventKey=`content-interaction:${userId}:${key}`;await lock(tx,eventKey);const replay=await interactionReplay<Readonly<Record<string,unknown>>>(tx,eventKey,fingerprint);if(replay)return mutation(replay,true,200);if(userId===creatorId)throw contentError("不能关注自己",400,"CONTENT_FOLLOW_SELF_INVALID");if(!first(await tx.query<Row>("select id from profiles where id=$1::uuid",[creatorId])))throw contentError("创作者不存在",404);if(active){const count=first(await tx.query<{count:string}>("select count(*) from content_interaction_events where user_id=$1::uuid and action='follow' and created_at>now()-interval '1 hour'",[userId]));if(numeric(count?.count)>=30)throw contentError("关注操作过于频繁",429,"CONTENT_FOLLOW_RATE_LIMITED");await tx.query("insert into content_follows(follower_id,creator_id) values($1::uuid,$2::uuid) on conflict do nothing",[userId,creatorId]);}else await tx.query("delete from content_follows where follower_id=$1::uuid and creator_id=$2::uuid",[userId,creatorId]);const response={active};await interactionEvent(tx,{eventKey,fingerprint,userId,targetId:creatorId,action:active?"follow":"unfollow",response});if(active)await enqueue(tx,`${eventKey}:notification`,creatorId,"content_follow","有用户关注了你","你的创作获得了新的关注",{actor_id:userId},"follow_enabled");return mutation(response,false,200);});},
  setReaction(userId, creationId, kind, active, key, fingerprint) {
    return database.run(async tx => {
      await setAccount(tx, userId);
    const restricted = await restrictedInteraction(tx,kind,creationId,active,key,fingerprint);
    if (restricted) return restricted;
      const eventKey = `content-interaction:${userId}:${key}`;
      await lock(tx, eventKey);
      const replay = await interactionReplay<Readonly<Record<string, unknown>>>(tx, eventKey, fingerprint);
      if (replay) return mutation(replay, true, 200);

      let authorId: string | null = null;
      let changed: number;
      if (active) {
        authorId = kind === "save"
          ? await requirePublicSaveAuthor(tx, creationId)
          : String((await available(tx, creationId)).user_id);
        const inserted = await tx.query(
          "insert into content_reactions(user_id,creation_id,reaction_kind) values($1::uuid,$2::uuid,$3) on conflict do nothing",
          [userId, creationId, kind],
        );
        changed = inserted.rowCount;
      } else {
        if (kind === "like" && !first(await tx.query("select id from creation_projects where id=$1::uuid", [creationId]))) {
          throw contentError("内容不存在", 404);
        }
        const removed = await tx.query(
          "delete from content_reactions where user_id=$1::uuid and creation_id=$2::uuid and reaction_kind=$3",
          [userId, creationId, kind],
        );
        changed = removed.rowCount;
        // An existing save belongs to the viewer even after the work becomes private.
        if (kind === "save" && !changed) await requirePublicSaveAuthor(tx, creationId);
      }

      if (kind === "like" && changed) {
        await tx.query("update creation_projects set like_count=greatest(0,like_count+$2),updated_at=updated_at where id=$1::uuid", [creationId, active ? 1 : -1]);
      }
      const response = { kind, active };
      await interactionEvent(tx, { eventKey, fingerprint, userId, creationId, action: active ? kind : `un${kind}`, response });
      if (authorId && changed > 0 && authorId !== userId) {
        await enqueue(tx, `${eventKey}:notification`, authorId, `content_${kind}`, kind === "like" ? "你的作品获得了点赞" : "你的作品被收藏", "", { actor_id: userId, creation_id: creationId });
      }
      return mutation(response, false, 200);
    });
  },
  listComments(viewerId,creationId,cursor,limit){return database.run(async tx=>{
    if(process.env.WEB_CONSUMER_IDENTITY_SYNC==="restricted-v1"){
      await setAccount(tx,viewerId??"");
      if(!(await tx.query("select id from public.read_visible_creations($1,null,null,false,1)",[creationId])).rows.length)
        throw contentError("内容不存在或当前不可见",404,"CONTENT_RESOURCE_NOT_FOUND");
      const rows=(await tx.query<Row>("select * from ido_designer_web.phone_comments($1,$2,$3,$4)",[creationId,cursor?.at??null,cursor?.id??null,limit+1])).rows;
      const page=rows.slice(0,limit),last=page.at(-1);
      return {items:page.map(row=>comment(row,viewerId)),nextCursor:rows.length>limit&&last?encodeCursor(last.cursor_at??last.created_at,last.id):null};
    }
    await available(tx,creationId);const params:unknown[]=[creationId,viewerId,limit+1],cursorSql=cursor?"and (c.created_at,c.id)<($4::timestamptz,$5::uuid)":"";if(cursor)params.push(cursor.at,cursor.id);const rows=(await tx.query<Row>(`select c.*,c.created_at::text cursor_at,p.display_name author_name,p.avatar_url author_avatar_url from content_comments c left join profiles p on p.id=c.user_id where c.creation_id=$1::uuid and ((c.status='published' and c.moderation_status='active') or (c.status='published' and c.moderation_status='reviewing' and c.user_id=$2::uuid) or c.status='deleted' or c.moderation_status='hidden') ${cursorSql} order by c.created_at desc,c.id desc limit $3`,params)).rows,has=rows.length>limit,page=rows.slice(0,limit),last=page.at(-1);return{items:page.map(row=>comment(row,viewerId)),nextCursor:has&&last?encodeCursor(last.cursor_at??last.created_at,last.id):null};});},
  createComment(userId,creationId,input,key,fingerprint,decision){return database.run(async tx=>{await setAccount(tx,userId);
    if(restrictedConsumerWrites())return changeOwnComment(tx,"add",creationId,input.parentId,input.body,key,fingerprint);
    const eventKey=`content-interaction:${userId}:${key}`;await lock(tx,eventKey);const replay=await interactionReplay<Readonly<Record<string,unknown>>>(tx,eventKey,fingerprint);if(replay)return mutation(replay,true,201);await available(tx,creationId);const count=first(await tx.query<{count:string}>("select count(*) from content_interaction_events where user_id=$1::uuid and action='comment' and created_at>now()-interval '1 minute'",[userId]));if(numeric(count?.count)>=12)throw contentError("评论过于频繁",429,"CONTENT_COMMENT_RATE_LIMITED");if(input.parentId){const parent=first(await tx.query<Row>("select * from content_comments where id=$1::uuid and creation_id=$2::uuid and status='published' and moderation_status='active'",[input.parentId,creationId]));if(!parent)throw contentError("回复的评论已不可用",409,"CONTENT_COMMENT_PARENT_NOT_FOUND");}const row=first(await tx.query<Row>(`insert into content_comments(creation_id,user_id,parent_id,body,moderation_status,policy_decision,source_event_key) values($1::uuid,$2::uuid,$3::uuid,$4,$5,$6,$7) returning *`,[creationId,userId,input.parentId,input.body,decision==="review"?"reviewing":"active",decision,eventKey]));if(!row)throw contentError("评论创建失败",409);if(decision==="allow")await tx.query("update creation_projects set comment_count=comment_count+1,updated_at=updated_at where id=$1::uuid",[creationId]);const response=comment({...row,author_name:"IDO 用户"},userId);await interactionEvent(tx,{eventKey,fingerprint,userId,creationId,action:"comment",response});if(decision==="allow")await enqueueVisibleComment(tx,String(row.id));return mutation(response,false,201);});},
  deleteComment(userId,commentId,key,fingerprint){return database.run(async tx=>{await setAccount(tx,userId);
    if(restrictedConsumerWrites())return changeOwnComment(tx,"delete",commentId,null,null,key,fingerprint);
    const eventKey=`content-interaction:${userId}:${key}`;await lock(tx,eventKey);const replay=await interactionReplay<Readonly<Record<string,unknown>>>(tx,eventKey,fingerprint);if(replay)return mutation(replay,true,200);const row=first(await tx.query<Row>("select * from content_comments where id=$1::uuid and user_id=$2::uuid for update",[commentId,userId]));if(!row)throw contentError("评论不存在或不能删除",404,"CONTENT_COMMENT_NOT_FOUND");if(row.status!=="published")throw contentError("评论状态已经变化",409);await tx.query("update content_comments set status='deleted',body='[已删除]',deleted_at=now(),updated_at=now() where id=$1::uuid",[commentId]);if(row.moderation_status==="active")await tx.query("update creation_projects set comment_count=greatest(0,comment_count-1),updated_at=updated_at where id=$1::uuid",[row.creation_id]);const response={id:commentId,creation_id:String(row.creation_id),status:"deleted"};await interactionEvent(tx,{eventKey,fingerprint,userId,creationId:String(row.creation_id),action:"comment_delete",response});return mutation(response,false,200);});},
  recordShare(userId, creationId, channel, key, fingerprint) {
    return database.run(async tx => {
      await setAccount(tx, userId);
      const eventKey = `content-interaction:${userId}:${key}`;
      await lock(tx, eventKey);
      const replay = await interactionReplay<Readonly<Record<string, unknown>>>(tx, eventKey, fingerprint);
      if (replay) return replay;

      const isRecommendation = channel === "recommend";
      const guarded = isRecommendation && (await tx.query<{ installed: boolean }>(
        "select to_regprocedure('public.is_public_creation_available(uuid)') is not null installed",
      )).rows[0]?.installed === true;
      if (!guarded) await available(tx, creationId);
      const count = first(await tx.query<{ count: string }>(
        "select count(*) from content_share_events where user_id=$1::uuid and created_at>now()-interval '1 hour'", [userId],
      ));
      if (numeric(count?.count) >= 60) throw contentError("分享操作过于频繁", 429, "CONTENT_SHARE_RATE_LIMITED");
      const inserted = await tx.query(
        `insert into content_share_events(creation_id, user_id, channel, source_event_key)
         select $1::uuid, $2::uuid, $3, $4
         ${guarded ? "where public.is_public_creation_available($1::uuid)" : ""}
         returning creation_id`,
        [creationId, userId, channel, eventKey],
      );
      if (!inserted.rows.length) throw contentError("内容不存在或当前不可见", 404, "CONTENT_RESOURCE_NOT_FOUND");
      // Ranking uses distinct endorsing viewers across channels; the displayed counter counts actual shares.
      if (!isRecommendation) {
        await tx.query("update creation_projects set share_count=share_count+1,updated_at=updated_at where id=$1::uuid", [creationId]);
      }
      const response = { recorded: true, channel };
      await interactionEvent(tx, { eventKey, fingerprint, userId, creationId, action: isRecommendation ? "recommend" : "share", response });
      return response;
    });
  },
  submitReport(userId, input, key, fingerprint) {
    return database.run(async tx => {
      await setAccount(tx, userId);
    if(restrictedConsumerWrites())return reportVisibleContent(tx,input,key,fingerprint);
    
      const eventKey = `content-report:${userId}:${key}`;
      await lock(tx, eventKey);
      const receiptFields = "id,resource_type,resource_id,category,status,created_at";
      const replay = first(await tx.query<Row>(
        `select ${receiptFields},request_fingerprint from content_reports where source_event_key=$1 and reporter_id=$2::uuid`,
        [eventKey, userId],
      ));
      if (replay) {
        const { request_fingerprint, ...receipt } = replay;
        if (request_fingerprint !== fingerprint) throw contentError("幂等键已用于其他举报",409,"CONTENT_REPORT_IDEMPOTENCY_CONFLICT");
        return receipt;
      }
      const authorId = await readPublicInteractionAuthor(tx, input.resourceType, input.resourceId);
      if (!authorId) throw contentError("内容不存在或当前不可举报",404,"CONTENT_RESOURCE_NOT_REPORTABLE");
      if (authorId === userId) throw contentError("不能举报自己发布的内容",400,"CONTENT_REPORT_SELF_INVALID");
      const recent = first(await tx.query<{ count: string }>(
        "select count(*) from content_reports where reporter_id=$1::uuid and created_at>now()-interval '1 hour'", [userId],
      ));
      if (numeric(recent?.count) >= 20) throw contentError("举报提交过于频繁",429,"CONTENT_REPORT_RATE_LIMITED");
      try {
        const row = first(await tx.query<Row>(
          `insert into content_reports(reporter_id,resource_type,resource_id,category,details,request_fingerprint,source_event_key)
           values($1::uuid,$2,$3::uuid,$4,$5,$6,$7) returning ${receiptFields}`,
          [userId,input.resourceType,input.resourceId,input.category,input.details,fingerprint,eventKey],
        ));
        if (!row) throw contentError("举报创建失败",409);
        await tx.query(
          `insert into content_moderation_events(resource_type,resource_id,actor_id,actor_role,action,from_status,to_status,reason,report_id,source_event_key)
           values($1,$2::uuid,$3::uuid,'consumer','report_submit','active','active',$4,$5::uuid,$6)`,
          [input.resourceType,input.resourceId,userId,input.category,row.id,`${eventKey}:event`],
        );
        return row;
      } catch (error) {
        if (object(error).code === "23505") throw contentError("你已举报过该内容，平台正在处理",409,"CONTENT_REPORT_ALREADY_PENDING");
        throw error;
      }
    });
  },
  submitModerationAppeal(userId,input,key){return database.run(async tx=>{await setAccount(tx,userId);const eventKey=`content-appeal:${userId}:${key}`;await lock(tx,eventKey);const replay=first(await tx.query<Row>("select * from content_moderation_appeals where source_event_key=$1",[eventKey]));if(replay)return replay;const target=await resource(tx,input.resourceType,input.resourceId);if(!target||String(target.user_id)!==userId||target.moderation_status!=="hidden")throw contentError("当前内容不能申诉",409,"CONTENT_APPEAL_STATE_CONFLICT");try{const row=first(await tx.query<Row>(`insert into content_moderation_appeals(resource_type,resource_id,submitted_by,reason,source_event_key) values($1,$2::uuid,$3::uuid,$4,$5) returning *`,[input.resourceType,input.resourceId,userId,input.reason,eventKey]));if(!row)throw contentError("申诉创建失败",409);await tx.query(`insert into content_moderation_events(resource_type,resource_id,actor_id,actor_role,action,from_status,to_status,reason,appeal_id,source_event_key) values($1,$2::uuid,$3::uuid,'consumer','appeal_submit','hidden','hidden',$4,$5::uuid,$6)`,[input.resourceType,input.resourceId,userId,input.reason,row.id,`${eventKey}:event`]);return row;}catch(error){if(object(error).code==="23505")throw contentError("该内容已有待处理申诉",409,"CONTENT_APPEAL_ALREADY_PENDING");throw error;}});},
  listContentCases(actorId,query){return database.run(async tx=>{const params:unknown[]=[],where=["coalesce(c.id,m.id) is not null"];if(query.resourceType!=="all"){params.push(query.resourceType);where.push(`r.resource_type=$${params.length}`);}const statuses=query.queue==="reported"?["pending"]:query.queue==="reviewing"?["under_review"]:query.queue==="resolved"?["resolved","dismissed"]:[];if(statuses.length){params.push(statuses);where.push(`r.status=any($${params.length}::text[])`);}if(query.queue==="hidden")where.push("coalesce(c.moderation_status,m.moderation_status)='hidden'");if(query.queue==="appealed")where.push("appeal.id is not null");if(query.cursor){params.push(query.cursor.at,query.cursor.id);where.push(`(r.created_at,r.id)<($${params.length-1}::timestamptz,$${params.length}::uuid)`);}params.push(query.limit+1);const rows=(await tx.query<ContentCaseItem>(`select r.id::text,r.resource_type,r.resource_id::text,r.category,r.details,r.status,case when r.resource_type='creation' then c.moderation_status else m.moderation_status end moderation_status,coalesce(c.user_id,m.user_id)::text owner_id,case when r.resource_type='creation' then coalesce(c.public_title,c.title) else '评论' end content_title,case when r.resource_type='creation' then coalesce(c.public_body,'') else coalesce(m.body,'') end content_body,case when r.resource_type='creation' then c.cover_asset_ref else null end cover_asset_ref,case when r.resource_type='creation' then c.video_asset_ref else null end video_asset_ref,r.resolution,appeal.id::text pending_appeal_id,appeal.reason pending_appeal_reason,appeal.created_at::text pending_appeal_created_at,r.created_at::text,r.updated_at::text,r.resolved_at::text from content_reports r left join creation_projects c on r.resource_type='creation' and c.id=r.resource_id left join content_comments m on r.resource_type='comment' and m.id=r.resource_id left join lateral(select a.id,a.reason,a.created_at from content_moderation_appeals a where a.resource_type=r.resource_type and a.resource_id=r.resource_id and a.status='pending' order by a.created_at desc,a.id desc limit 1) appeal on true where ${where.join(" and ")} order by r.created_at desc,r.id desc limit $${params.length}`,params)).rows,has=rows.length>query.limit,items=rows.slice(0,query.limit),last=items.at(-1);return{items,nextCursor:has&&last?encodeContentCaseCursor(last.created_at,last.id,actorId,query.queue,query.resourceType):null};});},
  listModerationEvents(actorId,type,id,query){return database.run(async tx=>{const params:unknown[]=[type,id];let cursorSql="";if(query.cursor){params.push(query.cursor.at,query.cursor.id);cursorSql=`and (created_at,id)<($3::timestamptz,$4::uuid)`;}params.push(query.limit+1);const rows=(await tx.query<ContentModerationEventItem>(`select id::text,resource_type,resource_id::text,actor_role,action,from_status,to_status,reason,report_id::text,appeal_id::text,created_at::text from content_moderation_events where resource_type=$1 and resource_id=$2::uuid ${cursorSql} order by created_at desc,id desc limit $${params.length}`,params)).rows,has=rows.length>query.limit,items=rows.slice(0,query.limit),last=items.at(-1);return{items,nextCursor:has&&last?encodeContentEventCursor(last.created_at,last.id,actorId,type,id):null};});},
  moderate(actorId,type,id,input,key,fingerprint){return database.run(async tx=>{const eventKey=`content-moderation:${actorId}:${key}`,auditKey=moderationAuditKey(actorId,key);await lock(tx,eventKey);const replay=first(await tx.query<Row>(`select e.id,e.resource_type,e.resource_id,e.actor_role,e.action,e.from_status,e.to_status,e.reason,e.report_id,e.appeal_id,e.created_at,e.metadata,a.id audit_id,a.actor_id::text audit_actor_id,a.permission audit_permission,a.action audit_action,a.resource_type audit_resource_type,a.resource_id audit_resource_id,a.before_state audit_before_state,a.after_state audit_after_state,a.metadata audit_metadata from content_moderation_events e left join platform_admin_audit_events a on a.source_event_key=$2 where e.source_event_key=$1`,[eventKey,auditKey]));if(replay){if(object(replay.metadata).request_fingerprint!==fingerprint)throw contentError("幂等键已用于其他治理操作",409,"CONTENT_MODERATION_IDEMPOTENCY_CONFLICT");if(!validModerationAudit(replay,actorId,type,id,fingerprint))throw contentError("治理事件缺少匹配的不可变平台审计",409,"CONTENT_MODERATION_AUDIT_INVALID");return moderationEvent(replay);}if(first(await tx.query<Row>("select id from platform_admin_audit_events where source_event_key=$1",[auditKey])))throw contentError("治理审计键已被其他记录占用",409,"CONTENT_MODERATION_AUDIT_CONFLICT");const target=await resource(tx,type,id,true);if(!target)throw contentError("内容不存在",404);const from=String(target.moderation_status);let to:string;if(input.action==="start_review"&&["active","reviewing"].includes(from)&&input.reportId)to="reviewing";else if(input.action==="hide"&&["active","reviewing"].includes(from)&&input.reportId)to="hidden";else if(input.action==="dismiss"&&["active","reviewing"].includes(from)&&input.reportId)to="active";else if(input.action==="restore"&&from==="hidden")to="active";else if(input.action==="appeal_reject"&&from==="hidden"&&input.appealId)to="hidden";else throw contentError("内容状态已经变化",409,"CONTENT_MODERATION_STATE_CONFLICT");if(type==="creation"&&to==="active"&&target.status==="published")await assertVisibleVideoReference(tx,target);const reportStatus=input.reportId?input.action==="start_review"?"under_review":input.action==="dismiss"?"dismissed":"resolved":null,appealStatus=input.appealId?input.action==="restore"?"approved":"rejected":null;if(type==="creation")await tx.query("update creation_projects set moderation_status=$2,moderation_reason=$3,updated_at=now() where id=$1::uuid",[id,to,input.reason]);else await tx.query("update content_comments set moderation_status=$2,updated_at=now() where id=$1::uuid",[id,to]);if(input.reportId)await tx.query("update content_reports set status=$2,assigned_to=$3::uuid,resolution=$4,resolved_at=case when $2 in ('resolved','dismissed') then now() else null end,updated_at=now() where id=$1::uuid and resource_type=$5 and resource_id=$6::uuid",[input.reportId,reportStatus,actorId,input.reason,type,id]);if(input.appealId)await tx.query("update content_moderation_appeals set status=$2,reviewed_by=$3::uuid,reviewed_at=now(),resolution_note=$4,updated_at=now() where id=$1::uuid",[input.appealId,appealStatus,actorId,input.reason]);const row=first(await tx.query<Row>(`insert into content_moderation_events(resource_type,resource_id,actor_id,actor_role,action,from_status,to_status,reason,report_id,appeal_id,source_event_key,metadata) values($1,$2::uuid,$3::uuid,'platform',$4,$5,$6,$7,$8::uuid,$9::uuid,$10,$11::jsonb) returning id,resource_type,resource_id,actor_role,action,from_status,to_status,reason,report_id,appeal_id,created_at`,[type,id,actorId,input.action,from,to,input.reason,input.reportId,input.appealId,eventKey,JSON.stringify({request_fingerprint:fingerprint})]));if(!row)throw contentError("治理事件写入失败",409);await tx.query(`insert into platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata) values($1::uuid,'platform.content.moderate',$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9::jsonb)`,[actorId,`content_moderation.${input.action}`,`content_${type}`,id,auditKey,input.reason,JSON.stringify({moderation_status:from,report_id:input.reportId,appeal_id:input.appealId}),JSON.stringify({moderation_status:to,report_status:reportStatus,appeal_status:appealStatus}),JSON.stringify({request_fingerprint:fingerprint,content_event_id:String(row.id)})]);if(String(target.user_id)!==actorId&&["hide","restore","appeal_reject"].includes(input.action))await enqueue(tx,`${eventKey}:notification`,String(target.user_id),"content_moderation",input.action==="hide"?"你的内容已被隐藏":input.action==="restore"?"你的内容已恢复":"你的内容申诉未通过",input.reason,{resource_type:type,resource_id:id,action:input.action});if(type==="comment"&&to==="active"&&from!=="active")await enqueueVisibleComment(tx,id);return moderationEvent(row);});},
  dispatchOutbox(limit,workerId){return dispatchNotificationOutbox(database,"content",limit,workerId);},
};}

function now():string{return new Date().toISOString();}
export {privateCreation as publicationReviewResponse};
