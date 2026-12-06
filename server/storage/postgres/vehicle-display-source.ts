import {isSpecialistLibraryRead,specialistWork,specialistProduct} from "./agent-specialist-read.ts";
import type { QueryExecutor } from "../../core/database.ts";
import { privateResultId, privateResultKey, validatePrivateResult, type PrivateResultRecord } from "../../context/ai-private-result.ts";
import { displayIdentityDigest } from "../../context/display-agent-command.ts";
import { displayProductProfile } from "../../context/display-product-profile.ts";
import { tryOnError, tryOnGarmentKey, tryOnSlot, tryOnSource, type TryOnSource } from "../../context/display-try-on.ts";
import { isRelativeCatalogImageAddress } from "../../context/catalog-image-address.ts";
import { productPolicyAuthorityPredicate } from "./catalog-read-repository.ts";
import { savedWorkReadTable } from "./saved-work-retention-schema.ts";
import type { VehicleDisplaySource } from "../../context/vehicle-product-display.ts";

type Row = Record<string, unknown>;
const object = (v: unknown): Record<string, unknown> => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};

/** The entry point determines authorization, never the display subject. Window film is excluded. */
export async function resolveVehicleDisplaySource(tx: QueryExecutor, rawUserId: string,
  item: { readonly source: TryOnSource; readonly id: string }): Promise<VehicleDisplaySource> {
  const userId = privateResultId(rawUserId), source = tryOnSource(item.source), id = privateResultId(item.id);
  if (!isSpecialistLibraryRead(tx) && !(await tx.query("select id from profiles where id=$1::uuid and account_status='active' for share", [userId])).rows.length)
    throw tryOnError("AI_TRY_ON_SOURCE_UNAVAILABLE", 404);
  let asset: VehicleDisplaySource["asset"], productId: string | null = null, variantId: string | null = null;
  let title: string, productKey: string, version: unknown;
  if (source === "work") {
    const row = isSpecialistLibraryRead(tx) ? await specialistWork(tx,id) : (await tx.query<Row>(`select r.*,r.expires_at::text expires_at_exact,s.brief_json,s.task_id,s.task_version,s.identity_sha256,s.quality_review_id
      from ai_generation_jobs j join ai_agent_app_tasks a on a.generation_id=j.id and a.agent='creative'
      join ai_confirmed_design_sources s on s.generation_id=j.id and s.user_id=j.user_id
      join ${await savedWorkReadTable(tx)} r on r.generation_id=j.id and r.user_id=j.user_id
      where exists(select 1 from ai_design_confirmations c where c.generation_id=j.id and c.user_id=j.user_id)
        and j.id=$1::uuid and j.user_id=$2::uuid and j.status='completed' and r.state='active' and r.expires_at>clock_timestamp()
        and r.sha256=s.asset_sha256 and j.storage_path=r.object_key and j.image_url='/api/ai/private-results/'||j.id::text||'/content'
      for share of j,a,s,r`, [id, userId])).rows[0];
    if (!row) throw tryOnError("AI_TRY_ON_SOURCE_UNAVAILABLE", 404);
    const brief = object(JSON.parse(String(row.brief_json)));
    if (displayIdentityDigest(JSON.stringify(brief.identity_fingerprint)) !== row.identity_sha256) throw tryOnError("AI_TRY_ON_SOURCE_CHANGED", 409);
    const profile = displayProductProfile({ source, id, brief, garmentSlot: null, canSelectGarment: false });
    const attrs = object(brief.catalog_attributes), identity = object(brief.identity_fingerprint);
    if (profile.subject !== "vehicle" || profile.placement !== "vehicle_body" || attrs.try_on_slot != null || brief.try_on_slot != null
      || [brief.product_type, identity.product_form].some(clue => tryOnSlot(undefined, clue) !== null))
      throw tryOnError("AI_VEHICLE_SOURCE_UNSUPPORTED", 409);
    const record: PrivateResultRecord = { ...validatePrivateResult({ generationId: id, userId, sha256: String(row.sha256), byteLength: Number(row.byte_length),
      contentType: String(row.content_type) as PrivateResultRecord["contentType"], expiresAt: new Date(String(row.expires_at)).toISOString(), storageIdentity: String(row.storage_identity) }), objectKey: String(row.object_key) };
    if (privateResultKey(record) !== record.objectKey) throw tryOnError("AI_TRY_ON_SOURCE_UNAVAILABLE", 404);
    asset = { kind: "private_result", record }; title = String(brief.title ?? "创作作品");
    productKey = tryOnGarmentKey(`work:${id}:${record.sha256}`);
    version = { taskId: row.task_id, taskVersion: row.task_version, identitySha256: row.identity_sha256,
      qualityReviewId: row.quality_review_id, expiresAt: row.expires_at_exact, designBrief: brief };
  } else {
    const relation = source === "favorite" ? "join product_favorites relation on relation.product_id=product.id and relation.user_id=$2::uuid"
      : "join cart_items relation on relation.product_id=product.id and relation.user_id=$2::uuid";
    const variant = source === "cart" ? "left join product_variants variant on variant.id=relation.variant_id and variant.product_id=product.id" : "left join product_variants variant on false";
    const where = source === "favorite" ? "product.id=$1::uuid" : "relation.id=$1::uuid and (relation.variant_id is null or variant.id is not null)";
    const row = isSpecialistLibraryRead(tx) ? await specialistProduct(tx,source,id) : (await tx.query<Row>(`select product.id product_id,product.name,product.catalog_attributes,product.metadata,product.category,
      product.updated_at::text product_updated_at,product.price_version,product.cover_url,variant.id variant_id,variant.image_url,
      variant.attributes variant_attributes,variant.updated_at::text variant_updated_at,variant.price_version variant_price_version,
      relation.created_at::text relation_created_at,${source === "cart" ? "relation.updated_at::text relation_updated_at,relation.customization," : ""}
      (select count(*) from product_variants where product_id=product.id)::integer variant_count
      from products product join stores store on store.id=product.store_id ${relation} ${variant}
      where ${where} and product.status='active' and product.resource_type='product' and product.brand_rights_current and product.ip_rights_current
        and store.status='active' and store.qualification_expires_at>clock_timestamp() ${productPolicyAuthorityPredicate}
      for share of product,store,relation`, [id, userId])).rows[0];
    if (!row) throw tryOnError("AI_TRY_ON_SOURCE_UNAVAILABLE", 404);
    if (source === "cart" && !row.variant_id && Number(row.variant_count) > 0) throw tryOnError("AI_TRY_ON_VARIANT_REQUIRED", 409);
    if (row.variant_id && !isSpecialistLibraryRead(tx)) {
      const locked = (await tx.query<{ updated_at: string }>("select updated_at::text from product_variants where id=$1::uuid and product_id=$2::uuid for share", [row.variant_id, row.product_id])).rows[0];
      if (!locked || locked.updated_at !== row.variant_updated_at) throw tryOnError("AI_TRY_ON_SOURCE_CHANGED", 409);
    }
    const attrs = object(row.catalog_attributes), variantAttrs = object(row.variant_attributes), metadata = object(row.metadata);
    const profile = displayProductProfile({ source, id, attributes: attrs, category: row.category, garmentSlot: null, canSelectGarment: false });
    if (profile.subject !== "vehicle" || profile.placement !== "vehicle_body" || attrs.try_on_slot != null || variantAttrs.try_on_slot != null
      || metadata.try_on_slot != null || tryOnSlot(undefined, row.category) !== null)
      throw tryOnError("AI_VEHICLE_SOURCE_UNSUPPORTED", 409);
    if (variantAttrs.product_type !== undefined) {
      const v = displayProductProfile({ source, id, attributes: { product_type: variantAttrs.product_type }, garmentSlot: null, canSelectGarment: false });
      if (v.subject !== "vehicle" || v.placement !== "vehicle_body") throw tryOnError("AI_VEHICLE_SOURCE_UNSUPPORTED", 409);
    }
    const url = String((row.variant_id ? row.image_url : row.cover_url) ?? "");
    let parsed: URL; try { parsed = isRelativeCatalogImageAddress(url) ? new URL(url, "https://catalog-relative.invalid") : new URL(url); } catch { throw tryOnError("AI_TRY_ON_IMAGE_UNAVAILABLE", 409); }
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.hash || url.length > 8192) throw tryOnError("AI_TRY_ON_IMAGE_UNAVAILABLE", 409);
    productId = privateResultId(row.product_id); variantId = row.variant_id ? privateResultId(row.variant_id) : null;
    asset = { kind: "catalog", url }; title = String(row.name);
    productKey = tryOnGarmentKey(`catalog:${productId}:${variantId ?? "base"}:${url}`);
    version = { productUpdatedAt: String(row.product_updated_at), priceVersion: row.price_version, variantUpdatedAt: row.variant_updated_at ?? null,
      variantPriceVersion: row.variant_price_version ?? null, relationCreatedAt: String(row.relation_created_at),
      ...(source === "cart" ? { relationUpdatedAt: String(row.relation_updated_at), customization: object(row.customization) } : {}), attributes: attrs, variantAttributes: variantAttrs };
  }
  const snapshotJson = JSON.stringify({ source, id, productKey, productId, variantId, title, asset, version });
  if (Buffer.byteLength(snapshotJson) > 512 * 1024) throw tryOnError("AI_TRY_ON_SOURCE_TOO_LARGE", 413);
  return Object.freeze({ source, id, productKey, productId, variantId, title, asset, snapshotJson });
}

/** Re-read and compare the stored server snapshot before invoking a paid provider. */
export async function assertVehicleDisplaySource(tx: QueryExecutor, userId: string,
  item: { readonly source: TryOnSource; readonly id: string }, storedSnapshotJson: string): Promise<VehicleDisplaySource> {
  const current = await resolveVehicleDisplaySource(tx, userId, item);
  if (typeof storedSnapshotJson !== "string" || current.snapshotJson !== storedSnapshotJson)
    throw tryOnError("AI_TRY_ON_SOURCE_CHANGED", 409);
  return current;
}
