import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { designerOrderIntentsMigrations } from "../../candidates/designer-order-intents-migrations.ts";
import { readPostgresSchemaGate } from "./runtime-schema-gate.ts";
import { designerError } from "../../context/designer-session.ts";

// Explicit, separately versioned extension of the existing 0138 order host.
// No startup migration and no change to its audited order ledger.
const sql = `
create schema designer_cart;
create table designer_cart.schema_version(version integer primary key check(version=1),checksum text not null);
create table designer_cart.items(
 id uuid primary key, user_id uuid not null references public.profiles(id),
 design_version_id uuid not null references public.designer_purchase_versions(id),
 variant_id uuid references public.product_variants(id), quantity integer not null check(quantity between 1 and 99),
 revision uuid not null, created_at timestamptz not null default clock_timestamp()
);
create unique index designer_cart_selection on designer_cart.items(user_id,design_version_id,coalesce(variant_id,'00000000-0000-0000-0000-000000000000'::uuid));
create table designer_cart.receipts(
 user_id uuid not null references public.profiles(id), idempotency_key uuid not null,
 fingerprint text not null check(fingerprint ~ '^[a-f0-9]{64}$'), result jsonb not null,
 primary key(user_id,idempotency_key)
);
alter table designer_cart.items enable row level security;
alter table designer_cart.receipts enable row level security;
create policy designer_cart_owner on designer_cart.items using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
create policy designer_cart_receipt_owner on designer_cart.receipts using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
revoke all on schema designer_cart from public;
revoke all on all tables in schema designer_cart from public;
`;
export const designerCartChecksum = createHash("sha256").update(sql).digest("hex");
export async function verifyDesignerCart(tx: QueryExecutor) {
  const exists = (await tx.query("select to_regnamespace('designer_cart') is not null present")).rows[0]?.present;
  if (exists !== true) throw designerError("CART_SCHEMA_REQUIRED", 503);
  const rows = (await tx.query("select version,checksum from designer_cart.schema_version")).rows;
  if (rows.length !== 1 || rows[0]?.version !== 1 || rows[0]?.checksum !== designerCartChecksum) throw designerError("CART_SCHEMA_REQUIRED", 503);
}
export async function installDesignerCart(database: Database) {
  return database.run(async tx => {
    await tx.query("set local search_path=public,pg_catalog");
    await tx.query("select pg_advisory_xact_lock($1)", [1_908_202_608]);
    if (!(await readPostgresSchemaGate(tx, designerOrderIntentsMigrations, "0138_designer_order_intents")).compatible) throw Error("DESIGNER_CART_BASELINE_REQUIRED");
    const exists = (await tx.query("select to_regnamespace('designer_cart') is not null present")).rows[0]?.present;
    if (exists === true) return verifyDesignerCart(tx);
    if (exists !== false) throw Error("DESIGNER_CART_SCHEMA_REQUIRED");
    await tx.query(sql);
    await tx.query("insert into designer_cart.schema_version values(1,$1)", [designerCartChecksum]);
    await verifyDesignerCart(tx);
  });
}
