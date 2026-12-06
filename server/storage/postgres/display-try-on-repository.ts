import {isAgentSchedulerDatabase} from "../../candidates/agent-scheduler-binding.ts";
import {leasedSelection,leasedWearable,leasedOutfit} from "./agent-specialist-inputs.ts";
import {isSpecialistLibraryRead,readSpecialistLibrary,specialistWork,specialistProduct,specialistListing} from "./agent-specialist-read.ts";
import { readDisplayCatalogMetadata } from "./display-catalog-metadata.ts";
import { savedWorkReadTable } from "./saved-work-retention-schema.ts";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { privateResultId, privateResultKey, validatePrivateResult, type PrivateResultRecord } from "../../context/ai-private-result.ts";
import { TRY_ON_SLOTS, tryOnError, tryOnGarmentKey, tryOnSlot, tryOnSlotFromClues, tryOnSource, tryOnSourcePath, type TryOnItem, type TryOnResolvedSource, type TryOnSource, type TryOnSourceRepository, type TryOnSourceView } from "../../context/display-try-on.ts";
import { productPolicyAuthorityPredicate } from "./catalog-read-repository.ts";
import { isRelativeCatalogImageAddress } from "../../context/catalog-image-address.ts";
import { displayProductProfile } from "../../context/display-product-profile.ts";
import { displayIdentityDigest } from "../../context/display-agent-command.ts";
import { wearableProductPlacement } from "../../context/wearable-product-profile.ts";
import type { WearableIntent, WearableSlot } from "../../context/wearable-display.ts";
import type { WearablePreparationSources } from "../../context/wearable-preparation.ts";
import { readWearableOverall } from "./wearable-overall-repository.ts";
import { resolveVehicleDisplaySource } from "./vehicle-display-source.ts";

type Row = Record<string, unknown>;
const obj = (value: unknown): Readonly<Record<string, unknown>> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const iso = (value: unknown) => new Date(String(value)).toISOString();
async function viewer(tx: QueryExecutor, userId: string) {
  if (isSpecialistLibraryRead(tx)) return;
  if (!(await tx.query("select id from profiles where id=$1::uuid and account_status='active' for share", [privateResultId(userId)])).rows.length) throw tryOnError("AI_TRY_ON_SOURCE_UNAVAILABLE", 404);
}
type WearableSource = Omit<TryOnResolvedSource, "slot"> & { readonly slot: WearableSlot };
type WearableSourceView = Omit<TryOnSourceView, "slot"> & { readonly slot: WearableSlot | null };
function resolved(view: WearableSourceView, asset: TryOnResolvedSource["asset"], version: unknown, designBrief?: Readonly<Record<string, unknown>>): WearableSource {
  if (!view.slot) throw tryOnError("AI_TRY_ON_SLOT_UNAVAILABLE", 409);
  const snapshotJson = JSON.stringify({ source: view.source, id: view.id, garmentKey: view.garmentKey, productId: view.productId, variantId: view.variantId,
    title: view.title, slot: view.slot, asset, version, ...(designBrief ? { designBrief } : {}) });
  if (Buffer.byteLength(snapshotJson) > 512 * 1024) throw tryOnError("AI_TRY_ON_SOURCE_TOO_LARGE", 413);
  return Object.freeze({ ...view, slot: view.slot, asset, snapshotJson, ...(designBrief ? { designBrief } : {}) });
}
/** Caller must bind the resulting snapshot to an admission transaction before dispatch. */
async function resolveDisplaySource(tx: QueryExecutor, userId: string, item: { readonly source: TryOnSource; readonly id: string; readonly slot?: WearableSlot }, wearable: boolean): Promise<WearableSource> {
  await viewer(tx, userId); const id = privateResultId(item.id), source = tryOnSource(item.source);
  let value: WearableSource;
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
    const brief = obj(JSON.parse(String(row.brief_json))), attrs = obj(brief.catalog_attributes);
    const garmentSlot = tryOnSlotFromClues(attrs.try_on_slot ?? brief.try_on_slot, brief.product_type, obj(brief.identity_fingerprint).product_form);
    if (wearable && displayIdentityDigest(JSON.stringify(brief.identity_fingerprint)) !== row.identity_sha256) throw tryOnError("AI_TRY_ON_SOURCE_CHANGED", 409);
    const slot = wearable ? wearableProductPlacement({ source, id, brief, garmentSlot, canSelectGarment: !!garmentSlot }) : garmentSlot;
    const record: PrivateResultRecord = { ...validatePrivateResult({ generationId: id, userId, sha256: String(row.sha256), byteLength: Number(row.byte_length),
      contentType: String(row.content_type) as PrivateResultRecord["contentType"], expiresAt: iso(row.expires_at), storageIdentity: String(row.storage_identity) }), objectKey: String(row.object_key) };
    if (privateResultKey(record) !== record.objectKey) throw tryOnError("AI_TRY_ON_SOURCE_UNAVAILABLE", 404);
    value = resolved({ source, id, garmentKey: tryOnGarmentKey(`work:${id}:${record.sha256}`), productId: null, variantId: null,
      title: String(brief.title ?? "创作作品"), slot, contentPath: tryOnSourcePath(source, id), unavailableReason: null }, { kind: "private_result", record },
    { taskId: row.task_id, taskVersion: row.task_version, identitySha256: row.identity_sha256, qualityReviewId: row.quality_review_id, expiresAt: row.expires_at_exact }, brief);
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
      where ${where} and product.status='active' and product.resource_type='product'
        and product.brand_rights_current and product.ip_rights_current and store.status='active' and store.qualification_expires_at>clock_timestamp()
        ${productPolicyAuthorityPredicate} for share of product,store,relation`, [id, userId])).rows[0];
    if (!row) throw tryOnError("AI_TRY_ON_SOURCE_UNAVAILABLE", 404);
    // A favorite selects the governed product cover, not an implicit color/variant.
    // A cart item must retain its exact variant whenever that product has variants.
    if (source === "cart" && !row.variant_id && Number(row.variant_count) > 0) throw tryOnError("AI_TRY_ON_VARIANT_REQUIRED", 409);
    if (row.variant_id && !isSpecialistLibraryRead(tx)) {
      const locked = (await tx.query<{ updated_at: string }>("select updated_at::text from product_variants where id=$1::uuid and product_id=$2::uuid for share", [row.variant_id, row.product_id])).rows[0];
      if (!locked || locked.updated_at !== row.variant_updated_at) throw tryOnError("AI_TRY_ON_SOURCE_CHANGED", 409);
    }
    const attrs = obj(row.catalog_attributes), variantAttrs = obj(row.variant_attributes), metadata = obj(row.metadata);
    const explicitSlot = variantAttrs.try_on_slot ?? attrs.try_on_slot ?? metadata.try_on_slot;
    const garmentSlot = tryOnSlotFromClues(explicitSlot, attrs.product_type, row.category);
    const slot = wearable ? wearableProductPlacement({ source, id,
      attributes: { ...attrs, ...(explicitSlot === undefined ? {} : { try_on_slot: explicitSlot }) },
      category: row.category, garmentSlot, canSelectGarment: !!garmentSlot }) : garmentSlot;
    if (wearable && variantAttrs.product_type !== undefined) {
      const variantSlot = tryOnSlot(undefined, variantAttrs.product_type) ?? wearableProductPlacement({ source, id,
        attributes: { product_type: variantAttrs.product_type }, garmentSlot: null, canSelectGarment: false });
      if (!variantSlot || variantSlot !== slot) throw tryOnError("AI_TRY_ON_SLOT_UNAVAILABLE", 409);
    }
    const url = String((row.variant_id ? row.image_url : row.cover_url) ?? "");
    let parsed: URL; try { parsed = isRelativeCatalogImageAddress(url) ? new URL(url, "https://catalog-relative.invalid") : new URL(url); } catch { throw tryOnError("AI_TRY_ON_IMAGE_UNAVAILABLE", 409); }
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.hash || url.length > 8192) throw tryOnError("AI_TRY_ON_IMAGE_UNAVAILABLE", 409);
    const productId = privateResultId(row.product_id), variantId = row.variant_id ? privateResultId(row.variant_id) : null;
    value = resolved({ source, id, garmentKey: tryOnGarmentKey(`catalog:${productId}:${variantId ?? "base"}:${url}`), productId, variantId,
      title: String(row.name), slot, contentPath: tryOnSourcePath(source, id), unavailableReason: null }, { kind: "catalog", url },
    { productUpdatedAt: String(row.product_updated_at), priceVersion: row.price_version, variantUpdatedAt: row.variant_updated_at ?? null,
      variantPriceVersion: row.variant_price_version ?? null, relationCreatedAt: String(row.relation_created_at),
      ...(source === "cart" ? { relationUpdatedAt: String(row.relation_updated_at), customization: obj(row.customization) } : {}), attributes: attrs, variantAttributes: variantAttrs });
  }
  if (item.slot !== undefined && value.slot !== item.slot) throw tryOnError("AI_TRY_ON_SLOT_CHANGED", 409);
  return value;
}
/** Preserve the installed client's clothing-only contract. */
export async function resolveTryOnSource(tx: QueryExecutor, userId: string, item: Pick<TryOnItem, "source" | "id"> & { readonly slot?: TryOnItem["slot"] }): Promise<TryOnResolvedSource> {
  const value = await resolveDisplaySource(tx, userId, item, false);
  if (!(TRY_ON_SLOTS as readonly string[]).includes(value.slot)) throw tryOnError("AI_TRY_ON_SLOT_UNAVAILABLE", 409);
  return Object.freeze({ ...value, slot: value.slot as TryOnItem["slot"] });
}
/** New contract; classification is based only on the server's locked source metadata. */
export async function resolveWearableSource(tx: QueryExecutor, userId: string, item: { readonly source: TryOnSource; readonly id: string; readonly slot?: WearableSlot }): Promise<WearableSource> {
  return resolveDisplaySource(tx, userId, item, true);
}
export async function captureWearableSources(tx: QueryExecutor, userId: string, items: WearableIntent["items"]): Promise<readonly WearableSource[]> {
  const values: WearableSource[] = [];
  for (const item of [...items].sort((a, b) => `${a.source}:${a.id}`.localeCompare(`${b.source}:${b.id}`))) values.push(await resolveWearableSource(tx, userId, item));
  if (new Set(values.map(value => value.garmentKey)).size !== values.length) throw tryOnError("AI_TRY_ON_DUPLICATE_GARMENT", 409);
  return items.map(item => values.find(value => value.source === item.source && value.id === item.id)!);
}
export async function assertWearableAdmission(tx: QueryExecutor, userId: string, generationId: string): Promise<readonly WearableSource[]> {
  const rows = (await tx.query<{ source: TryOnSource; source_id: string; slot: WearableSlot; snapshot_json: string }>(
    "select source,source_id,slot,snapshot_json from ai_wearable_items where generation_id=$1::uuid and user_id=$2::uuid order by position",
    [privateResultId(generationId), privateResultId(userId)])).rows;
  if (rows.length < 1 || rows.length > 6) throw tryOnError("AI_WEARABLE_ADMISSION_REQUIRED", 409);
  const values = await captureWearableSources(tx, userId, rows.map(row => ({ source: row.source, id: row.source_id, slot: row.slot })));
  if (values.some((value, index) => value.snapshotJson !== rows[index]!.snapshot_json)) throw tryOnError("AI_TRY_ON_SOURCE_CHANGED", 409);
  return values;
}
export function createPostgresWearablePreparationSources(database: Database): WearablePreparationSources {
  return {
    admitted: (user, generation) => isAgentSchedulerDatabase(database) ? leasedWearable(database,user,generation) : database.run(tx => assertWearableAdmission(tx, user, generation)),
    resolve: (user, item) => isAgentSchedulerDatabase(database) ? leasedSelection<WearableSource>(database,user,item) : database.run(tx => resolveWearableSource(tx, user, item)),
    overall: (user, generation) => database.run(tx => readWearableOverall(tx, user, generation,isAgentSchedulerDatabase(database))),
  };
}
export async function captureTryOnSources(tx: QueryExecutor, userId: string, items: readonly TryOnItem[]): Promise<readonly TryOnResolvedSource[]> {
  const values: TryOnResolvedSource[] = [];
  // A fixed order prevents two callers selecting the same outfit in opposite orders from deadlocking.
  for (const item of [...items].sort((a, b) => `${a.source}:${a.id}`.localeCompare(`${b.source}:${b.id}`))) values.push(await resolveTryOnSource(tx, userId, item));
  if (new Set(values.map(value => value.garmentKey)).size !== values.length) throw tryOnError("AI_TRY_ON_DUPLICATE_GARMENT", 409);
  return items.map(item => values.find(value => value.source === item.source && value.id === item.id)!);
}
export async function assertTryOnAdmission(tx: QueryExecutor, userId: string, generationId: string): Promise<readonly TryOnResolvedSource[]> {
  const rows = (await tx.query<{ source: TryOnSource; source_id: string; slot: TryOnItem["slot"]; snapshot_json: string }>(
    "select source,source_id,slot,snapshot_json from ai_try_on_items where generation_id=$1::uuid and user_id=$2::uuid order by position", [generationId, userId])).rows;
  if (rows.length < 1 || rows.length > 3) throw tryOnError("AI_TRY_ON_ADMISSION_REQUIRED", 409);
  const values = await captureTryOnSources(tx, userId, rows.map(row => ({ source: row.source, id: row.source_id, slot: row.slot })));
  if (values.some((value, index) => value.snapshotJson !== rows[index]!.snapshot_json)) throw tryOnError("AI_TRY_ON_SOURCE_CHANGED", 409);
  return values;
}
export function createPostgresTryOnSourceRepository(database: Database, options: { readonly vehicleProducts?: boolean } = {}): TryOnSourceRepository {
  return {
    async displayProfile(rawUserId, rawSource, rawId) {
      const userId = privateResultId(rawUserId), source = tryOnSource(rawSource), id = privateResultId(rawId);
      return readSpecialistLibrary(database,userId,async tx => {
        await viewer(tx, userId);
        let garment: TryOnResolvedSource | undefined;
        try { garment = await resolveTryOnSource(tx, userId, { source, id }); }
        catch (error) {
          if (!error || typeof error !== "object" || !("code" in error) || typeof error.code !== "string"
            || !["AI_TRY_ON_SLOT_UNAVAILABLE", "AI_TRY_ON_VARIANT_REQUIRED", "AI_TRY_ON_IMAGE_UNAVAILABLE"].includes(error.code)) throw error;
        }
        if (source === "work") {
          const row = isSpecialistLibraryRead(tx) ? await specialistWork(tx,id) : (await tx.query<Row>(`select s.brief_json,s.identity_sha256 from ai_generation_jobs j
            join ai_agent_app_tasks a on a.generation_id=j.id and a.agent='creative'
            join ai_confirmed_design_sources s on s.generation_id=j.id and s.user_id=j.user_id
            join ${await savedWorkReadTable(tx)} r on r.generation_id=j.id and r.user_id=j.user_id
            where exists(select 1 from ai_design_confirmations c where c.generation_id=j.id and c.user_id=j.user_id)
              and j.id=$1::uuid and j.user_id=$2::uuid and j.status='completed' and r.state='active' and r.expires_at>clock_timestamp()
              and r.sha256=s.asset_sha256 and j.storage_path=r.object_key and j.image_url='/api/ai/private-results/'||j.id::text||'/content'
            for share of j,a,s,r`, [id, userId])).rows[0];
          if (!row) throw tryOnError("AI_TRY_ON_SOURCE_UNAVAILABLE", 404);
          const brief = obj(JSON.parse(String(row.brief_json)));
          if (displayIdentityDigest(JSON.stringify(brief.identity_fingerprint)) !== row.identity_sha256) throw tryOnError("AI_TRY_ON_SOURCE_CHANGED", 409);
          return displayProductProfile({ source, id, brief, garmentSlot: garment?.slot ?? null, canSelectGarment: !!garment });
        }
        const relation = source === "favorite" ? "join product_favorites relation on relation.product_id=product.id and relation.user_id=$2::uuid"
          : "join cart_items relation on relation.product_id=product.id and relation.user_id=$2::uuid";
        const variant = source === "cart" ? "left join product_variants variant on variant.id=relation.variant_id and variant.product_id=product.id" : "left join product_variants variant on false";
        const where = source === "favorite" ? "product.id=$1::uuid" : "relation.id=$1::uuid and (relation.variant_id is null or variant.id is not null)";
        const row = isSpecialistLibraryRead(tx) ? await specialistProduct(tx,source,id) : (await tx.query<Row>(`select product.category,product.catalog_attributes,variant.attributes variant_attributes from products product
          join stores store on store.id=product.store_id ${relation} ${variant}
          where ${where} and product.status='active' and product.resource_type='product' and product.brand_rights_current
            and product.ip_rights_current and store.status='active' and store.qualification_expires_at>clock_timestamp()
            ${productPolicyAuthorityPredicate} for share of product,store,relation`, [id, userId])).rows[0];
        if (!row) throw tryOnError("AI_TRY_ON_SOURCE_UNAVAILABLE", 404);
        const attrs = obj(row.catalog_attributes), variantAttrs = obj(row.variant_attributes);
        return displayProductProfile({ source, id, attributes: { ...attrs, ...(variantAttrs.try_on_slot === undefined ? {} : { try_on_slot: variantAttrs.try_on_slot }) }, category: row.category,
          garmentSlot: garment?.slot ?? null, canSelectGarment: !!garment });
      });
    },
    inspect: (userId, source, id) => isAgentSchedulerDatabase(database) ? leasedSelection<TryOnResolvedSource>(database,userId,{source,id}) : readSpecialistLibrary(database,userId,tx => resolveTryOnSource(tx, privateResultId(userId), { source, id })),
    resolve: (userId, item) => isAgentSchedulerDatabase(database) ? leasedSelection<TryOnResolvedSource>(database,userId,item) : readSpecialistLibrary(database,userId,tx => resolveTryOnSource(tx, privateResultId(userId), item)),
    admitted: (userId, id) => isAgentSchedulerDatabase(database) ? leasedOutfit(database,userId,id) : database.run(tx => assertTryOnAdmission(tx, privateResultId(userId), privateResultId(id))),
    async list(userId, rawSource, after) {
      const source = tryOnSource(rawSource); privateResultId(userId); if (after) privateResultId(after);
      return readSpecialistLibrary(database,userId,async tx => {
        await viewer(tx, userId);
        // Reviewed source metadata is created by generation. Library membership requires
        // an explicit user confirmation; EXISTS prevents duplicate save receipts duplicating works.
        const query = isSpecialistLibraryRead(tx) ? specialistListing(source) : source === "work" ? `select j.id,j.completed_at sort_time from ai_generation_jobs j
          join ai_agent_app_tasks a on a.generation_id=j.id and a.agent='creative'
          where j.user_id=$1::uuid and j.status='completed'
            and exists(select 1 from ai_design_confirmations c where c.generation_id=j.id and c.user_id=j.user_id)`
          : source === "favorite" ? "select product_id id from product_favorites where user_id=$1::uuid" : "select id from cart_items where user_id=$1::uuid";
        if (after && !(await tx.query(`select id from (${query}) q where id=$2::uuid`, [userId, after])).rows.length) throw tryOnError("AI_TRY_ON_CURSOR_UNAVAILABLE", 404);
        // Recent completed works come first. Keep the timestamp comparison in PostgreSQL
        // so equal/microsecond completion times and revoked cursor rows paginate exactly.
        const page = source === "work"
          ? `select id from (${query}) q where ($2::uuid is null or (sort_time,id)<(
              select sort_time,id from (${query}) cursor where id=$2::uuid)) order by sort_time desc,id desc limit 51`
          : `select id from (${query}) q where ($2::uuid is null or id>$2::uuid) order by id limit 51`;
        const rows = (await tx.query<{ id: string }>(page, [userId, after ?? null])).rows;
        const items: TryOnSourceView[] = [];
        for (const row of rows.slice(0, 50)) {
          try {
            const value = await resolveTryOnSource(tx, userId, { source, id: row.id });
            items.push({ source: value.source, id: value.id, garmentKey: value.garmentKey, productId: value.productId, variantId: value.variantId,
              title: value.title, slot: value.slot, contentPath: value.contentPath, unavailableReason: value.unavailableReason });
          } catch (error) {
            if (!error || typeof error !== "object" || !("code" in error) || typeof error.code !== "string" || !/^AI_TRY_ON_(SOURCE_UNAVAILABLE|SLOT_UNAVAILABLE|VARIANT_REQUIRED|IMAGE_UNAVAILABLE)$/u.test(error.code)) throw error;
            // Removed/expired private works are no longer library entries.
            // Keep the cursor based on scanned jobs, so an all-expired page
            // still allows reaching later valid works. Direct reads stay denied.
            if (source === "work" && error.code === "AI_TRY_ON_SOURCE_UNAVAILABLE") continue;
            if (options.vehicleProducts && source !== "work" && error.code === "AI_TRY_ON_SLOT_UNAVAILABLE") {
              try {
                const product = await resolveVehicleDisplaySource(tx, userId, { source, id: row.id });
                items.push({ source, id: row.id, garmentKey: product.productKey, productId: product.productId, variantId: product.variantId,
                  title: product.title, slot: null, contentPath: null, unavailableReason: "AI_VEHICLE_PRODUCT_READY" });
                continue;
              } catch (vehicleError) {
                if (!vehicleError || typeof vehicleError !== "object" || !("code" in vehicleError) || typeof vehicleError.code !== "string"
                  || !/^(AI_VEHICLE_SOURCE_UNSUPPORTED|AI_TRY_ON_(SOURCE_UNAVAILABLE|VARIANT_REQUIRED|IMAGE_UNAVAILABLE))$/u.test(vehicleError.code)) throw vehicleError;
              }
            }
            const metadata = error.code === "AI_TRY_ON_SOURCE_UNAVAILABLE" ? null : await readDisplayCatalogMetadata(tx, userId, source, row.id);
            items.push({ source, id: row.id, garmentKey: tryOnGarmentKey(`${source}:${row.id}`), productId: metadata?.productId ?? null,
              variantId: metadata?.variantId ?? null, title: metadata?.title ?? "暂不可用于试穿", slot: null, contentPath: null, unavailableReason: error.code });
          }
        }
        return { items, nextAfter: rows.length > 50 ? rows[49]!.id : null };
      });
    },
  };
}
