import { buyerQuoteRules } from "../context/designer-purchase-price.ts";
import { readConsumerPurchaseCatalog } from "../storage/postgres/designer-consumer-purchase.ts";
import type { IdentityPrincipal } from "../context/account.ts";
import type { Database, QueryExecutor } from "../core/database.ts";
import { privateResultId } from "../context/ai-private-result.ts";
import { designerError } from "../context/designer-session.ts";
import { createDesignerPurchaseVersionRepository } from "../storage/postgres/designer-purchase-version-repository.ts";
import { createDesignerPurchaseQuoteRepository } from "../storage/postgres/designer-purchase-quote.ts";
import { readDesignerPurchaseSummary } from "../storage/postgres/designer-purchase-summary.ts";
import { createDesignerCartService } from "./designer-cart-service.ts";

function fields(body: unknown, keys: readonly string[]) {
  if (!body || typeof body !== "object" || Array.isArray(body) ||
    Object.keys(body).length !== keys.length || keys.some(key => !Object.hasOwn(body, key)))
    throw designerError("PURCHASE_INPUT_INVALID", 400);
  return body as Record<string, unknown>;
}

/** Authenticated preparation only. Context options are observations; quote and
 * order submission independently revalidate catalog, source and inventory. */
export function createDesignerPurchaseService(database: Database) {
  const scoped = (tx: QueryExecutor): Database => ({ query: (sql, params) => tx.query(sql, params),
    run: work => work(tx), health: () => database.health(), close: async () => { throw Error("CALLER_OWNS_TRANSACTION"); } });
  async function run<T>(principal: IdentityPrincipal, signal: AbortSignal, work: (db: Database, user: string) => Promise<T>) {
    if (principal.accountDomain !== "consumer") throw designerError("ORDER_CONSUMER_REQUIRED", 403);
    const user = privateResultId(principal.accountId);
    return database.run(async tx => {
      signal.throwIfAborted();
      await tx.query("select set_config('app.account_id',$1,true)", [user]);
      await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`designer-purchase:${user}`]);
      if (!(await tx.query((process.env.WEB_CONSUMER_IDENTITY_SYNC === "restricted-v1" ? "select 1 where ido_designer_web.actor()=$1::uuid" : "select id from profiles where id=$1 and account_domain='consumer' and account_status='active'"), [user])).rows.length)
        throw designerError("ORDER_OWNER_UNAVAILABLE", 403);
      const result = await work(scoped(tx), user);
      signal.throwIfAborted();
      return result;
    });
  }
  const service = {
    context(principal: IdentityPrincipal, body: unknown, signal: AbortSignal) {
      const input = fields(body, ["confirmationId", "generationId", "taskId", "taskVersion", "identitySha256"]);
      const selection = { confirmationId: privateResultId(input.confirmationId), generationId: privateResultId(input.generationId),
        taskId: privateResultId(input.taskId), taskVersion: input.taskVersion, identitySha256: input.identitySha256 };
      if (typeof selection.taskVersion !== "number" || !Number.isSafeInteger(selection.taskVersion) || selection.taskVersion < 1 ||
        typeof selection.identitySha256 !== "string" || !/^[a-f0-9]{64}$/u.test(selection.identitySha256)) throw designerError("PURCHASE_INPUT_INVALID", 400);
      const captured = { ...selection, taskVersion: selection.taskVersion, identitySha256: selection.identitySha256 };
      return run(principal, signal, async (db, user) => {
        const versions = createDesignerPurchaseVersionRepository(db), version = await versions.capture(user, captured);
        const { source } = await versions.resolve(user, version.designVersionId);
        let variants: Array<{ id: string; name: string }>;
        let hasAnyVariants: boolean;
        let selectedVariantId: string | null;
        let unavailableSelectedVariantId: string | null = null;
        let unavailableSelectedVariantName: string | null = null;
        if (process.env.WEB_CONSUMER_IDENTITY_SYNC === "restricted-v1") {
          const catalog = await readConsumerPurchaseCatalog(db, version.designVersionId);
          hasAnyVariants = catalog.variants.length > 0;
          const activeVariants = catalog.variants.filter(item => item.sale_paused !== true && item.stock > 0);
          variants = activeVariants.map(item => ({ id: item.id, name: item.name }));
          const lockedId = catalog.selectedVariantId ?? null;
          const lockedVariant = lockedId ? catalog.variants.find(item => item.id === lockedId) ?? null : null;
          if (lockedId && lockedVariant && lockedVariant.sale_paused !== true && lockedVariant.stock > 0) {
            selectedVariantId = lockedId;
          } else {
            selectedVariantId = null;
            if (lockedId) {
              unavailableSelectedVariantId = lockedId;
              unavailableSelectedVariantName = lockedVariant?.name ?? null;
            }
          }
        } else {
          const rawVariants = (await db.query<{ id: string; name: string; stock: number; sale_paused: boolean }>(
            "select id,name,stock,coalesce(manufacturing_spec->>'sale_paused','false')='true' as sale_paused from product_variants where product_id=$1 order by id",
            [source.productId],
          )).rows;
          hasAnyVariants = rawVariants.length > 0;
          const activeVariants = rawVariants.filter(item => !item.sale_paused && item.stock > 0);
          variants = activeVariants.map(item => ({ id: item.id, name: item.name }));
          const genRow = (await db.query<{ variant_id: string | null }>(
            "select nullif(snapshot#>>'{referenceCatalog,variantId}','') as variant_id from ai_designer_generations where id=$1::uuid and user_id=$2::uuid",
            [source.generationId, user],
          )).rows[0];
          const lockedId = genRow?.variant_id ?? null;
          const lockedVariant = lockedId ? rawVariants.find(item => item.id === lockedId) ?? null : null;
          if (lockedId && lockedVariant && !lockedVariant.sale_paused && lockedVariant.stock > 0) {
            selectedVariantId = lockedId;
          } else {
            selectedVariantId = null;
            if (lockedId) {
              unavailableSelectedVariantId = lockedId;
              unavailableSelectedVariantName = lockedVariant?.name ?? null;
            }
          }
        }
        return { designVersionId: version.designVersionId, confirmationId: version.confirmationId,
          productId: source.productId, storeId: source.storeId, variants,
          variantRequired: variants.length > 0 || hasAnyVariants || Boolean(unavailableSelectedVariantId),
          ...(selectedVariantId ? { selectedVariantId } : {}),
          ...(unavailableSelectedVariantId ? {
            unavailableSelectedVariantId,
            ...(unavailableSelectedVariantName ? { unavailableSelectedVariantName } : {}),
          } : {}),
          validity: "quote_required" as const };
      });
    },
    summary(principal: IdentityPrincipal, body: unknown, signal: AbortSignal) {
      const input = fields(body, ["designVersionId"]), designVersionId = privateResultId(input.designVersionId);
      return run(principal, signal, (db, user) => readDesignerPurchaseSummary(db, user, designVersionId));
    },
    quote(principal: IdentityPrincipal, body: unknown, signal: AbortSignal) {
      const input = fields(body, ["designVersionId", "variantId", "quantity"]);
      const designVersionId = privateResultId(input.designVersionId), variantId = input.variantId === null ? null : privateResultId(input.variantId);
      if (typeof input.quantity !== "number" || !Number.isSafeInteger(input.quantity) || input.quantity < 1 || input.quantity > 99)
        throw designerError("PURCHASE_QUANTITY_INVALID", 400);
      const quantity = input.quantity;
      return run(principal, signal, async (db, user) => {
        const quote = await createDesignerPurchaseQuoteRepository(db).quote(user, { designVersionId, variantId, quantity });
        return { designVersionId, variantId, quantity, quoteVersion: quote.quoteVersion, currency: quote.currency,
          amountUnit: quote.amountUnit, rules: buyerQuoteRules(quote), basePriceMinor: quote.basePriceMinor,
          customizationFeeMinor: quote.customizationFeeMinor, unitPriceMinor: quote.unitPriceMinor,
          subtotalMinor: quote.subtotalMinor, shippingFeeMinor: quote.shippingFeeMinor, totalMinor: quote.totalMinor,
          delivery: quote.delivery, validity: quote.validity };
      });
    },
  };
  return { ...service, cart: createDesignerCartService(database),
    async product(principal: IdentityPrincipal, body: unknown, signal: AbortSignal) {
      const context = await service.context(principal, body, signal);
      const row = (process.env.WEB_CONSUMER_IDENTITY_SYNC === "restricted-v1" ? await run(principal,signal, async db => {const p=await readConsumerPurchaseCatalog(db,context.designVersionId);return {name:p.name, description:p.description, store_name:p.storeName};}) : (await database.query("select p.name,p.description,s.name store_name from products p join stores s on s.id=p.store_id where p.id=$1 and s.id=$2", [context.productId, context.storeId])).rows[0]);
      signal.throwIfAborted();
      if (!row) throw designerError("PURCHASE_PRODUCT_UNAVAILABLE", 404);
      return { context, product: { name: String(row.name), description: String(row.description ?? ""), storeName: String(row.store_name) } };
    },
  };
}
