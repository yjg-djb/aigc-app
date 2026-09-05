import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../server/core/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

/** Synthetic database-only evidence. No environment lookup, application bootstrap or provider exists here. */
export const LEGACY_REHEARSAL_HEAD = "0011_legacy_data_continuity";
export const CURRENT_REHEARSAL_HEAD = "0093_ai_generation_job_state_authority";
export const LEGACY_REHEARSAL_COUNT = 11;
export const CURRENT_REHEARSAL_COUNT = 93;
export const LATE_REHEARSAL_FAILURE = "AI_DISPLAY_ANGLE_RECEIPT_BACKFILL_VERSION_INVALID";
const timestamp = "2026-08-01T00:00:00.123456Z";
const priceVersion = "synthetic-rehearsal-v1";
const id = (value: number) => `4c610000-0000-4000-8000-${String(value).padStart(12, "0")}`;
export const LEGACY_FIXTURE_IDS = Object.freeze({ buyerA: id(1), buyerB: id(2), merchant: id(3), store: id(10),
  category: id(11), product: id(12), variant: id(13), priceVersion: id(14), publication: id(30), draft: id(31),
  comment: id(32), frontA: id(40), frontB: id(41), extraAngle: id(42), displayA: id(43), displayB: id(44) });

export function requireRehearsal(condition: unknown, code: string): asserts condition {
  if (!condition) throw new Error(code);
}
export function assertRehearsalManifest(): void {
  requireRehearsal(postgresSchemaMigrations.length === CURRENT_REHEARSAL_COUNT
    && postgresSchemaMigrations[10]?.id === LEGACY_REHEARSAL_HEAD
    && postgresSchemaMigrations[92]?.id === CURRENT_REHEARSAL_HEAD
    && postgresSchemaMigrations.every((migration, index) => migration.id.startsWith(`${String(index + 1).padStart(4, "0")}_`)),
  "REHEARSAL_MANIFEST_CHANGED");
}
export type MigrationLedgerRow = { id: string; checksum: string };
export async function readMigrationLedger(database: QueryExecutor): Promise<readonly MigrationLedgerRow[]> {
  return (await database.query<MigrationLedgerRow>("select id,checksum from app_schema_migrations order by id")).rows;
}
export function assertMigrationLedger(rows: readonly MigrationLedgerRow[], count: 11 | 93): void {
  assertRehearsalManifest();
  requireRehearsal(rows.length === count && rows.every((row, index) => row.id === postgresSchemaMigrations[index]?.id
    && row.checksum === postgresSchemaMigrations[index]?.checksum), "REHEARSAL_LEDGER_MISMATCH");
}
export async function assertEmptyRehearsalDatabase(database: QueryExecutor): Promise<void> {
  const row = (await database.query<{ count: number }>(`select count(*)::integer as count from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    where n.nspname=current_schema() and c.relkind in('r','p','S','v','m','f')`)).rows[0];
  requireRehearsal(row?.count === 0, "REHEARSAL_DATABASE_NOT_EMPTY");
}

export async function seedLegacyBaseline(database: Database, options: { displayAngle?: "front" | "side" | "back" } = {}): Promise<LegacyInvariants> {
  assertRehearsalManifest();
  const angle = options.displayAngle ?? "front", ids = LEGACY_FIXTURE_IDS;
  requireRehearsal(["front", "side", "back"].includes(angle), "REHEARSAL_ANGLE_INVALID");
  await assertEmptyRehearsalDatabase(database);
  const migration = await applyPostgresMigrations(database, postgresSchemaMigrations.slice(0, LEGACY_REHEARSAL_COUNT));
  requireRehearsal(migration.applied.length === 11, "REHEARSAL_BASELINE_NOT_FRESH");
  await database.run(async tx => {
    for (const [owner, role, label] of [[ids.buyerA, "consumer", "Synthetic Buyer A"], [ids.buyerB, "consumer", "Synthetic Buyer B"],
      [ids.merchant, "merchant", "Synthetic Merchant"]]) {
      await tx.query(`insert into profiles(id,identity_issuer,identity_subject,email,display_name,created_at,updated_at)
        values($1::uuid,'https://identity.example.invalid',$1::text,$2,$3,$4::timestamptz,$4::timestamptz)`, [owner, `${role}-${owner}@example.invalid`, label, timestamp]);
      await tx.query("insert into account_roles(user_id,role,source,assigned_at,updated_at) values($1::uuid,$2,'synthetic_rehearsal',$3::timestamptz,$3::timestamptz)", [owner, role, timestamp]);
    }
    await tx.query(`insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at,created_at,updated_at)
      values($1::uuid,$2::uuid,'Synthetic Store','synthetic-rehearsal','merchant','active','2099-01-01',$3::timestamptz,$3::timestamptz)`, [ids.store, ids.merchant, timestamp]);
    await tx.query(`insert into product_categories(id,name,slug,created_at,updated_at)
      values($1::uuid,'Synthetic Category','synthetic-rehearsal',$2::timestamptz,$2::timestamptz)`, [ids.category, timestamp]);
    await tx.query(`insert into products(id,store_id,category_id,sku,name,category,base_price,price_version,price_updated_at,status,created_at,updated_at)
      values($1::uuid,$2::uuid,$3::uuid,'SYNTHETIC-PRODUCT','Synthetic Product','Synthetic Category',19.95,$4::uuid,$5::timestamptz,'active',$5::timestamptz,$5::timestamptz)`,
    [ids.product, ids.store, ids.category, ids.priceVersion, timestamp]);
    await tx.query(`insert into product_variants(id,product_id,name,sku,price,price_version,price_updated_at,stock,created_at,updated_at)
      values($1::uuid,$2::uuid,'Synthetic SKU','SYNTHETIC-SKU',19.95,$3::uuid,$4::timestamptz,17,$4::timestamptz,$4::timestamptz)`,
    [ids.variant, ids.product, ids.priceVersion, timestamp]);
    for (const [index, owner] of [ids.buyerA, ids.buyerB].entries()) {
      const address = id(100 + index), cart = id(110 + index), order = id(120 + index), fulfillment = id(130 + index);
      const quantity = index === 0 ? 2 : 1, amount = index === 0 ? "39.90" : "19.95";
      await tx.query(`insert into addresses(id,user_id,recipient,phone,province,city,district,detail,is_default,created_at,updated_at)
        values($1::uuid,$2::uuid,'Synthetic recipient','00000000000','Synthetic','Synthetic','Synthetic','Not a deliverable address',true,$3::timestamptz,$3::timestamptz)`, [address, owner, timestamp]);
      await tx.query(`insert into cart_items(id,user_id,product_id,variant_id,quantity,created_at,updated_at)
        values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6::timestamptz,$6::timestamptz)`, [cart, owner, ids.product, ids.variant, quantity, timestamp]);
      await tx.query(`insert into orders(id,order_no,user_id,address_id,address_snapshot,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint,created_at,updated_at)
        values($1::uuid,$2,$3::uuid,$4::uuid,'{"synthetic":true}'::jsonb,'pending_payment','unpaid',$5::numeric,$5::numeric,'CNY',$6::uuid,repeat('a',64),$7::timestamptz,$7::timestamptz)`,
      [order, `SYNTHETIC-ORDER-${index}`, owner, address, amount, id(140 + index), timestamp]);
      await tx.query(`insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal,created_at,updated_at)
        values($1::uuid,$2::uuid,$3::uuid,'Synthetic Store','pending_payment',$4::numeric,$5::timestamptz,$5::timestamptz)`, [fulfillment, order, ids.store, amount, timestamp]);
      await tx.query(`insert into order_items(id,order_id,fulfillment_id,product_id,variant_id,store_id,product_name,sku,unit_price,quantity,line_total,price_version,created_at)
        values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,'Synthetic Product','SYNTHETIC-SKU',19.95,$7,$8::numeric,$9::uuid,$10::timestamptz)`,
      [id(150 + index), order, fulfillment, ids.product, ids.variant, ids.store, quantity, amount, ids.priceVersion, timestamp]);
    }
    await tx.query(`insert into creation_projects(id,user_id,title,public_title,public_body,status,publication_status,publication_version,visibility,published_at,comment_count,created_at,updated_at)
      values($1::uuid,$2::uuid,'Synthetic Published','Synthetic Published','Synthetic publication body','draft','published',1,'public',$5::timestamptz,1,$5::timestamptz,$5::timestamptz),
      ($3::uuid,$4::uuid,'Synthetic Private','','','draft','draft',0,'private',null,0,$5::timestamptz,$5::timestamptz)`, [ids.publication, ids.buyerA, ids.draft, ids.buyerB, timestamp]);
    await tx.query(`insert into content_publication_events(id,creation_id,actor_id,actor_role,action,from_status,to_status,from_version,to_version,source_event_key,request_fingerprint,created_at)
      values($1::uuid,$2::uuid,$3::uuid,'consumer','publish','draft','published',0,1,'synthetic-publication',repeat('b',64),$4::timestamptz)`, [id(33), ids.publication, ids.buyerA, timestamp]);
    await tx.query(`insert into content_comments(id,creation_id,user_id,body,source_event_key,created_at,updated_at)
      values($1::uuid,$2::uuid,$3::uuid,'Synthetic cross-owner comment','synthetic-comment',$4::timestamptz,$4::timestamptz)`, [ids.comment, ids.publication, ids.buyerB, timestamp]);
    for (const [index, owner] of [ids.buyerA, ids.buyerB].entries()) {
      const jobs = index === 0 && angle !== "front" ? [ids.frontA, ids.extraAngle] : [index === 0 ? ids.frontA : ids.frontB];
      await tx.query(`insert into ai_credit_accounts(user_id,available_credits,reserved_credits,cycle_ends_at,updated_at)
        values($1::uuid,$2,$3,'2099-01-01',$4::timestamptz)`, [owner, 100 - jobs.length * 2, jobs.length * 2, timestamp]);
      for (const [jobIndex, job] of jobs.entries()) {
        const generationInput = JSON.stringify({ synthetic: true, owner, angle: jobIndex === 0 ? "front" : angle });
        await tx.query(`insert into ai_generation_jobs(id,user_id,kind,provider,model,mode,prompt,input,input_fingerprint,billing_price_version,estimated_credits,available_at,created_at,updated_at)
          values($1::uuid,$2::uuid,'scene','synthetic-rehearsal','never-invoked','demo','Synthetic fixture only',$3::jsonb,$4,$5,2,$6::timestamptz,$6::timestamptz,$6::timestamptz)`,
        [job, owner, generationInput, createHash("sha256").update(generationInput).digest("hex"), priceVersion, timestamp]);
        await tx.query(`insert into ai_credit_reservations(id,generation_id,user_id,attempt_count,credits,price_version,status,created_at)
          values($1::uuid,$2::uuid,$3::uuid,1,2,$4,'reserved',$5::timestamptz)`, [id(200 + index * 10 + jobIndex), job, owner, priceVersion, timestamp]);
      }
      const bindings: Record<string, string> = { front: jobs[0] };
      if (jobs.length === 2) bindings[angle] = jobs[1];
      await tx.query(`insert into ai_display_sessions(id,user_id,work_key,title,product_type,subject_kind,scene_preset,generation_ids,generation_input,created_at,updated_at,expires_at)
        values($1::uuid,$2::uuid,$3,'Synthetic Display','synthetic','product','studio',$4::jsonb,'{"synthetic":true}'::jsonb,$5::timestamptz,$5::timestamptz,'2099-01-01')`,
      [index === 0 ? ids.displayA : ids.displayB, owner, `synthetic-work-${index}`, JSON.stringify(bindings), timestamp]);
      await tx.query(`insert into ai_template_usage(user_id,template_key,template_title,product_type,source_type,use_count,last_used_at)
        values($1::uuid,'synthetic-template','Synthetic Template','synthetic','recommended',3,$2::timestamptz)`, [owner, timestamp]);
    }
  });
  assertMigrationLedger(await readMigrationLedger(database), 11);
  const invariants = await readLegacyInvariants(database);
  requireRehearsal(invariants.summary.identity_count === 3 && invariants.summary.unpaid_orders === 2
    && invariants.summary.order_total_minor === "5985" && invariants.summary.stock_quantity === 17
    && invariants.summary.provider_invocations === 0 && invariants.summary.published_creations === 1
    && invariants.summary.private_drafts === 1 && invariants.summary.comments === 1, "REHEARSAL_SEED_INVARIANT_INVALID");
  return invariants;
}

// Explicit legacy columns exclude intended new-column backfills, but include ownership, money, payload and microseconds.
export const LEGACY_PROJECTIONS = Object.freeze({
  profiles: "id,identity_issuer,identity_subject,email,display_name,profile_version,account_status,created_at,updated_at",
  account_roles: "user_id,role,active,source,assigned_at,updated_at",
  stores: "id,owner_id,name,slug,store_type,status,qualification_expires_at,created_at,updated_at",
  product_categories: "id,parent_id,name,slug,allows_products,status,created_at,updated_at",
  products: "id,store_id,category_id,sku,name,base_price,currency,price_version,status,created_at,updated_at",
  product_variants: "id,product_id,sku,price,price_version,stock,created_at,updated_at",
  addresses: "id,user_id,recipient,phone,province,city,district,detail,is_default,created_at,updated_at",
  cart_items: "id,user_id,product_id,variant_id,quantity,customization,created_at,updated_at",
  orders: "id,order_no,user_id,address_id,address_snapshot,status,payment_status,subtotal,shipping_fee,discount,total,currency,idempotency_key,checkout_request_fingerprint,version,created_at,updated_at",
  order_fulfillments: "id,order_id,store_id,status,subtotal,version,created_at,updated_at",
  order_items: "id,order_id,fulfillment_id,product_id,variant_id,store_id,unit_price,quantity,line_total,price_version,created_at",
  creation_projects: "id,user_id,title,public_title,public_body,status,publication_status,publication_version,visibility,published_at,payload,comment_count,created_at,updated_at",
  content_publication_events: "id,creation_id,actor_id,actor_role,action,from_status,to_status,from_version,to_version,source_event_key,request_fingerprint,created_at",
  content_comments: "id,creation_id,user_id,parent_id,body,status,moderation_status,source_event_key,created_at,updated_at",
  ai_generation_jobs: "id,user_id,kind,status,provider,model,mode,input,input_fingerprint,billing_price_version,estimated_credits,provider_invoked,attempt_count,created_at,updated_at",
  ai_credit_accounts: "user_id,available_credits,reserved_credits,lifetime_charged_credits,updated_at",
  ai_credit_reservations: "id,generation_id,user_id,attempt_count,credits,price_version,status,provider_invoked,created_at",
  ai_display_sessions: "id,user_id,work_key,status,generation_ids,generation_input,created_at,updated_at,expires_at",
  ai_template_usage: "user_id,template_key,template_title,product_type,source_type,use_count,last_used_at",
});
export type LegacyInvariantSummary = { identity_count: number; unpaid_orders: number; order_total_minor: string;
  stock_quantity: number; provider_invocations: number; published_creations: number; private_drafts: number; comments: number };
export type LegacyInvariants = { version: 1; projections: Record<string, { rowCount: number; sha256: string }>;
  summary: LegacyInvariantSummary; sha256: string };
export async function readLegacyInvariants(database: QueryExecutor): Promise<LegacyInvariants> {
  const projections: LegacyInvariants["projections"] = {};
  for (const [table, columns] of Object.entries(LEGACY_PROJECTIONS)) {
    // Both identifiers come exclusively from the closed constant above, never from a caller or environment.
    const row = (await database.query<{ payload: string }>(`select coalesce(jsonb_agg(to_jsonb(item) order by to_jsonb(item)::text),'[]'::jsonb)::text as payload
      from (select ${columns} from ${table} order by ${columns.split(",")[0]} limit 201) item`)).rows[0];
    requireRehearsal(typeof row?.payload === "string", "REHEARSAL_PROJECTION_MISSING");
    const values: unknown = JSON.parse(row.payload);
    requireRehearsal(Array.isArray(values) && values.length <= 200, "REHEARSAL_PROJECTION_LIMIT_EXCEEDED");
    projections[table] = { rowCount: values.length, sha256: createHash("sha256").update(row.payload).digest("hex") };
  }
  const summary = (await database.query<LegacyInvariantSummary>(`select
    (select count(*)::integer from profiles) identity_count,
    (select count(*)::integer from orders where status='pending_payment' and payment_status='unpaid') unpaid_orders,
    (select coalesce(sum(total*100),0)::bigint::text from orders) order_total_minor,
    (select coalesce(sum(stock),0)::integer from product_variants) stock_quantity,
    (select count(*)::integer from ai_generation_jobs where provider_invoked) provider_invocations,
    (select count(*)::integer from creation_projects where publication_status='published' and visibility='public') published_creations,
    (select count(*)::integer from creation_projects where publication_status='draft' and visibility='private') private_drafts,
    (select count(*)::integer from content_comments) comments`)).rows[0];
  requireRehearsal(summary !== undefined, "REHEARSAL_SUMMARY_MISSING");
  return { version: 1, projections, summary, sha256: createHash("sha256").update(JSON.stringify({ projections, summary })).digest("hex") };
}
export function assertLegacyInvariantsEqual(before: LegacyInvariants, after: LegacyInvariants): void {
  requireRehearsal(before.sha256 === after.sha256 && JSON.stringify(before.projections) === JSON.stringify(after.projections)
    && JSON.stringify(before.summary) === JSON.stringify(after.summary), "REHEARSAL_LEGACY_DATA_CHANGED");
}
