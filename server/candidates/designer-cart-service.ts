import { randomUUID } from "node:crypto";
import type { IdentityPrincipal } from "../context/account.ts";
import type { Database } from "../core/database.ts";
import { privateResultId } from "../context/ai-private-result.ts";
import { designerError, designerFingerprint } from "../context/designer-session.ts";
import { verifyDesignerCart } from "../storage/postgres/designer-cart-schema.ts";
import { createDesignerPurchaseQuoteRepository } from "../storage/postgres/designer-purchase-quote.ts";

function fields(body: unknown, keys: readonly string[]) {
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== keys.length || keys.some(key => !Object.hasOwn(body, key))) throw designerError("CART_INPUT_INVALID", 400);
  return body as Record<string, unknown>;
}
/** Cart stores an owned immutable design version. It cannot create an order,
 * reserve inventory, publish a work, or supply authority to ordinary checkout. */
export function createDesignerCartService(database: Database) {
  return async (principal: IdentityPrincipal, body: unknown, signal: AbortSignal) => {
    if (principal.accountDomain !== "consumer") throw designerError("ORDER_CONSUMER_REQUIRED", 403);
    const user = privateResultId(principal.accountId);
    const operation = body && typeof body === "object" && "operation" in body ? body.operation : null;
    const input = fields(body, operation === "list" ? ["operation"] : operation === "add"
      ? ["operation", "designVersionId", "variantId", "quantity", "expectedQuoteVersion", "idempotencyKey"]
      : operation === "remove" ? ["operation", "id", "revision", "idempotencyKey"] : []);
    if (!["list", "add", "remove"].includes(String(operation))) throw designerError("CART_INPUT_INVALID", 400);
    return database.run(async tx => {
      signal.throwIfAborted(); await verifyDesignerCart(tx);
      await tx.query("select set_config('app.account_id',$1,true)", [user]);
      await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`designer-cart:${user}`]);
      if (!(await tx.query("select id from profiles where id=$1 and account_domain='consumer' and account_status='active'", [user])).rows.length) throw designerError("ORDER_OWNER_UNAVAILABLE", 403);
      if (operation === "list") {
        const rows = (await tx.query(`select c.id,c.revision,c.design_version_id,c.variant_id,c.quantity,v.generation_id,p.name product_name,pv.name variant_name
          from designer_cart.items c join designer_purchase_versions v on v.id=c.design_version_id and v.user_id=c.user_id
          join products p on p.id=(v.source_json::jsonb->>'productId')::uuid
          left join product_variants pv on pv.id=c.variant_id
          where c.user_id=$1 order by c.created_at desc,c.id desc limit 51`, [user])).rows;
        if (rows.length > 50) throw designerError("CART_INTEGRITY_INVALID", 500);
        signal.throwIfAborted();
        return { items: rows.map(row => ({ id: row.id, revision: row.revision, designVersionId: row.design_version_id,
          generationId: row.generation_id, variantId: row.variant_id, quantity: row.quantity, productName: row.product_name, variantName: row.variant_name })) };
      }
      const key = privateResultId(input.idempotencyKey), fingerprint = designerFingerprint(input);
      const prior = (await tx.query("select fingerprint,result from designer_cart.receipts where user_id=$1 and idempotency_key=$2", [user, key])).rows[0];
      if (prior) {
        if (prior.fingerprint !== fingerprint) throw designerError("CART_IDEMPOTENCY_CONFLICT");
        signal.throwIfAborted(); return prior.result;
      }
      let result: { id: string; revision: string } | { removed: true };
      if (operation === "add") {
        const designVersionId = privateResultId(input.designVersionId), variantId = input.variantId === null ? null : privateResultId(input.variantId);
        if (!Number.isSafeInteger(input.quantity) || Number(input.quantity) < 1 || Number(input.quantity) > 99 || typeof input.expectedQuoteVersion !== "string" || !/^[a-f0-9]{64}$/u.test(input.expectedQuoteVersion)) throw designerError("CART_INPUT_INVALID", 400);
        const quantity = Number(input.quantity);
        const bound: Database = { query: (sql, params) => tx.query(sql, params), run: work => work(tx), health: () => database.health(), close: async () => { throw Error("CALLER_OWNS_TRANSACTION"); } };
        const quote = await createDesignerPurchaseQuoteRepository(bound).quote(user, { designVersionId, variantId, quantity });
        if (quote.quoteVersion !== input.expectedQuoteVersion) throw designerError("CART_QUOTE_CHANGED");
        const existing = (await tx.query("select id,revision,quantity from designer_cart.items where user_id=$1 and design_version_id=$2 and variant_id is not distinct from $3::uuid", [user, designVersionId, variantId])).rows[0];
        if (existing) {
          if (existing.quantity !== quantity) throw designerError("CART_SELECTION_EXISTS");
          result = { id: String(existing.id), revision: String(existing.revision) };
        } else {
          if (Number((await tx.query("select count(*) from designer_cart.items where user_id=$1", [user])).rows[0]?.count) >= 50) throw designerError("CART_LIMIT_REACHED");
          result = { id: randomUUID(), revision: randomUUID() };
          await tx.query("insert into designer_cart.items(id,user_id,design_version_id,variant_id,quantity,revision) values($1,$2,$3,$4,$5,$6)", [result.id, user, designVersionId, variantId, quantity, result.revision]);
        }
      } else {
        const id = privateResultId(input.id), revision = privateResultId(input.revision);
        const row = (await tx.query("select revision from designer_cart.items where id=$1 and user_id=$2", [id, user])).rows[0];
        if (row && row.revision !== revision) throw designerError("CART_VERSION_CONFLICT");
        await tx.query("delete from designer_cart.items where id=$1 and user_id=$2 and revision=$3", [id, user, revision]);
        result = { removed: true };
      }
      await tx.query("insert into designer_cart.receipts(user_id,idempotency_key,fingerprint,result) values($1,$2,$3,$4::jsonb)", [user, key, fingerprint, JSON.stringify(result)]);
      signal.throwIfAborted(); return result;
    });
  };
}
