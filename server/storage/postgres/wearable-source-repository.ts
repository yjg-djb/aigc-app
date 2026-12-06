import {isAgentSchedulerDatabase} from "../../candidates/agent-scheduler-binding.ts";
import {leasedSelection} from "./agent-specialist-inputs.ts";
import {isSpecialistLibraryRead,readSpecialistLibrary,specialistListing} from "./agent-specialist-read.ts";
import { readDisplayCatalogMetadata } from "./display-catalog-metadata.ts";
import type { Database } from "../../core/database.ts";
import { privateResultId } from "../../context/ai-private-result.ts";
import { tryOnError, tryOnGarmentKey, tryOnSource, type TryOnSource } from "../../context/display-try-on.ts";
import { resolveWearableSource } from "./display-try-on-repository.ts";
import type { WearableResolvedSource } from "../../context/wearable-preparation.ts";
import type { WearableSourceView } from "../../context/wearable-display.ts";
import { resolveVehicleDisplaySource } from "./vehicle-display-source.ts";

export const wearableSourcePath = (source: TryOnSource, id: string) => `/api/ai/wearable/sources/${tryOnSource(source)}/${privateResultId(id)}/content`;
const view = (value: WearableResolvedSource): WearableSourceView => Object.freeze({ source: value.source, id: value.id,
  productKey: value.garmentKey, productId: value.productId, variantId: value.variantId, title: value.title, slot: value.slot,
  contentPath: wearableSourcePath(value.source, value.id), unavailableReason: null });
export function createPostgresWearableSourceRepository(database: Database, options: { readonly vehicleProducts?: boolean } = {}) {
  return {
    async inspect(user: string, sourceValue: TryOnSource, rawId: string) {
      const source = tryOnSource(sourceValue), id = privateResultId(rawId), userId = privateResultId(user);
      if(isAgentSchedulerDatabase(database))return leasedSelection<WearableResolvedSource>(database,userId,{source,id});
      return readSpecialistLibrary(database,userId,tx => resolveWearableSource(tx, userId, { source, id }));
    },
    async inspectView(user: string, sourceValue: TryOnSource, rawId: string) {
      const source = tryOnSource(sourceValue), id = privateResultId(rawId), userId = privateResultId(user);
      return readSpecialistLibrary(database,userId,async tx => view(await resolveWearableSource(tx, userId, { source, id })));
    },
    async list(user: string, sourceValue: TryOnSource, after?: string) {
      const userId = privateResultId(user), source = tryOnSource(sourceValue); if (after) privateResultId(after);
      return readSpecialistLibrary(database,userId,async tx => {
        if (!isSpecialistLibraryRead(tx) && !(await tx.query("select id from profiles where id=$1::uuid and account_status='active' for share", [userId])).rows.length)
          throw tryOnError("AI_TRY_ON_SOURCE_UNAVAILABLE", 404);
        const query = isSpecialistLibraryRead(tx) ? specialistListing(source) : source === "work" ? `select j.id,j.completed_at sort_time from ai_generation_jobs j
          join ai_agent_app_tasks a on a.generation_id=j.id and a.agent='creative'
          where j.user_id=$1::uuid and j.status='completed'
            and exists(select 1 from ai_design_confirmations c where c.generation_id=j.id and c.user_id=j.user_id)`
          : source === "favorite" ? "select product_id id from product_favorites where user_id=$1::uuid" : "select id from cart_items where user_id=$1::uuid";
        if (after && !(await tx.query(`select id from (${query}) q where id=$2::uuid`, [userId, after])).rows.length)
          throw tryOnError("AI_TRY_ON_CURSOR_UNAVAILABLE", 404);
        const page = source === "work" ? `select id from (${query}) q where ($2::uuid is null or (sort_time,id)<(
          select sort_time,id from (${query}) cursor where id=$2::uuid)) order by sort_time desc,id desc limit 51`
          : `select id from (${query}) q where ($2::uuid is null or id>$2::uuid) order by id limit 51`;
        const rows = (await tx.query<{ id: string }>(page, [userId, after ?? null])).rows, items: WearableSourceView[] = [];
        for (const row of rows.slice(0, 50)) {
          try { items.push(view(await resolveWearableSource(tx, userId, { source, id: row.id }))); }
          catch (error) {
            if (!error || typeof error !== "object" || !("code" in error) || typeof error.code !== "string"
              || !/^AI_TRY_ON_(SOURCE_UNAVAILABLE|SLOT_UNAVAILABLE|VARIANT_REQUIRED|IMAGE_UNAVAILABLE)$/u.test(error.code)) throw error;
            if (source === "work" && error.code === "AI_TRY_ON_SOURCE_UNAVAILABLE") continue;
            if (options.vehicleProducts && source !== "work" && error.code === "AI_TRY_ON_SLOT_UNAVAILABLE") {
              try {
                const product = await resolveVehicleDisplaySource(tx, userId, { source, id: row.id });
                items.push(Object.freeze({ source, id: row.id, productKey: product.productKey, productId: product.productId,
                  variantId: product.variantId, title: product.title, slot: null, contentPath: null, unavailableReason: "AI_VEHICLE_PRODUCT_READY" }));
                continue;
              } catch (vehicleError) {
                if (!vehicleError || typeof vehicleError !== "object" || !("code" in vehicleError) || typeof vehicleError.code !== "string"
                  || !/^(AI_VEHICLE_SOURCE_UNSUPPORTED|AI_TRY_ON_(SOURCE_UNAVAILABLE|VARIANT_REQUIRED|IMAGE_UNAVAILABLE))$/u.test(vehicleError.code)) throw vehicleError;
              }
            }
            const metadata = error.code === "AI_TRY_ON_SOURCE_UNAVAILABLE" ? null : await readDisplayCatalogMetadata(tx, userId, source, row.id);
            items.push(Object.freeze({ source, id: row.id, productKey: tryOnGarmentKey(`${source}:${row.id}`),
              productId: metadata?.productId ?? null, variantId: metadata?.variantId ?? null, title: metadata?.title ?? "商品暂不可用",
              slot: null, contentPath: null, unavailableReason: error.code }));
          }
        }
        return Object.freeze({ items: Object.freeze(items), nextAfter: rows.length > 50 ? rows[49]!.id : null });
      });
    },
  };
}
