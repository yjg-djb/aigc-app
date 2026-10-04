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
const cartColumns = [
  ["items", "id", "uuid", true, null], ["items", "user_id", "uuid", true, null],
  ["items", "design_version_id", "uuid", true, null], ["items", "variant_id", "uuid", false, null],
  ["items", "quantity", "integer", true, null], ["items", "revision", "uuid", true, null],
  ["items", "created_at", "timestamp with time zone", true, "clock_timestamp()"],
  ["receipts", "user_id", "uuid", true, null], ["receipts", "idempotency_key", "uuid", true, null],
  ["receipts", "fingerprint", "text", true, null], ["receipts", "result", "jsonb", true, null],
  ["schema_version", "version", "integer", true, null], ["schema_version", "checksum", "text", true, null],
];
const cartConstraints: Readonly<Record<string, string>> = {
  "items.items_pkey": "PRIMARY KEY (id)",
  "items.items_user_id_fkey": "FOREIGN KEY (user_id) REFERENCES profiles(id)",
  "items.items_design_version_id_fkey": "FOREIGN KEY (design_version_id) REFERENCES designer_purchase_versions(id)",
  "items.items_variant_id_fkey": "FOREIGN KEY (variant_id) REFERENCES product_variants(id)",
  "items.items_quantity_check": "CHECK (((quantity >= 1) AND (quantity <= 99)))",
  "receipts.receipts_pkey": "PRIMARY KEY (user_id, idempotency_key)",
  "receipts.receipts_user_id_fkey": "FOREIGN KEY (user_id) REFERENCES profiles(id)",
  "receipts.receipts_fingerprint_check": "CHECK ((fingerprint ~ '^[a-f0-9]{64}$'::text))",
  "schema_version.schema_version_pkey": "PRIMARY KEY (version)",
  "schema_version.schema_version_version_check": "CHECK ((version = 1))",
};
/** Maintenance-only structural check. The ordinary cart request retains its lightweight version check. */
export async function verifyDesignerCartSchema(tx: QueryExecutor): Promise<void> {
  try {
    await verifyDesignerCart(tx);
    const fields = (await tx.query<{ table_name: string; name: string; type: string; required: boolean; initial: string | null }>(`
      select c.relname table_name,a.attname name,format_type(a.atttypid,a.atttypmod) type,a.attnotnull required,
        pg_get_expr(d.adbin,d.adrelid) initial from pg_attribute a join pg_class c on c.oid=a.attrelid
        join pg_namespace n on n.oid=c.relnamespace left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
      where n.nspname='designer_cart' and c.relname in ('items','receipts','schema_version') and a.attnum>0 and not a.attisdropped
      order by c.relname,a.attnum`)).rows;
    if (JSON.stringify(fields.map(row => [row.table_name, row.name, row.type, row.required, row.initial])) !== JSON.stringify(cartColumns))
      throw designerError("CART_SCHEMA_REQUIRED", 503);
    const constraints = (await tx.query<{ name: string; definition: string; validated: boolean }>(`
      select c.relname||'.'||con.conname name,pg_get_constraintdef(con.oid) definition,con.convalidated validated
      from pg_constraint con join pg_class c on c.oid=con.conrelid join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='designer_cart' and c.relname in ('items','receipts','schema_version')`)).rows;
    if (constraints.length !== Object.keys(cartConstraints).length || constraints.some(row => !row.validated || cartConstraints[row.name] !== row.definition))
      throw designerError("CART_SCHEMA_REQUIRED", 503);
    const proof = (await tx.query<Record<string, boolean>>(`select
      (select count(*)=3 and bool_and(c.relkind='r' and not c.relispartition and not c.relforcerowsecurity
          and c.relrowsecurity=(c.relname<>'schema_version'))
        from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='designer_cart' and c.relname in ('items','receipts','schema_version')) tables,
      (select count(*)=2 and bool_and(p.polcmd='*' and p.polpermissive and p.polroles=array[0::oid] and p.polwithcheck is null
          and (c.relname='items' and p.polname='designer_cart_owner' or c.relname='receipts' and p.polname='designer_cart_receipt_owner')
          and pg_get_expr(p.polqual,p.polrelid)='(user_id = (NULLIF(current_setting(''app.account_id''::text, true), ''''::text))::uuid)')
        from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='designer_cart') policies,
      (select count(*)=4 and bool_and(i.indisvalid and i.indisready and i.indislive and i.indisunique and i.indpred is null)
        from pg_index i join pg_class c on c.oid=i.indexrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='designer_cart') indexes,
      (select count(*)=1 and bool_and(pg_get_indexdef(c.oid)='CREATE UNIQUE INDEX designer_cart_selection ON designer_cart.items USING btree (user_id, design_version_id, COALESCE(variant_id, ''00000000-0000-0000-0000-000000000000''::uuid))')
        from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='designer_cart' and c.relname='designer_cart_selection') selection,
      not exists(select 1 from pg_namespace n cross join lateral aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a
        where n.nspname='designer_cart' and a.grantee=0) schema_private,
      not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
        cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
        where n.nspname='designer_cart' and c.relkind in ('r','v','m','p','f') and a.grantee=0) tables_private,
      not exists(select 1 from pg_attribute f join pg_class c on c.oid=f.attrelid join pg_namespace n on n.oid=c.relnamespace
        cross join lateral aclexplode(f.attacl) a where n.nspname='designer_cart' and a.grantee=0) columns_private,
      not exists(select 1 from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
        where n.nspname='designer_cart' and not t.tgisinternal) triggers
    `)).rows[0];
    if (!proof || Object.values(proof).some(value => value !== true)) throw designerError("CART_SCHEMA_REQUIRED", 503);
  } catch {
    throw designerError("CART_SCHEMA_REQUIRED", 503);
  }
}
export async function installDesignerCart(database: Database) {
  return database.run(async tx => {
    await tx.query("set local search_path=public,pg_catalog");
    await tx.query("select pg_advisory_xact_lock($1)", [1_908_202_608]);
    if (!(await readPostgresSchemaGate(tx, designerOrderIntentsMigrations, "0138_designer_order_intents")).compatible) throw Error("DESIGNER_CART_BASELINE_REQUIRED");
    const exists = (await tx.query("select to_regnamespace('designer_cart') is not null present")).rows[0]?.present;
    if (exists === true) return verifyDesignerCartSchema(tx);
    if (exists !== false) throw Error("DESIGNER_CART_SCHEMA_REQUIRED");
    await tx.query(sql);
    await tx.query("insert into designer_cart.schema_version values(1,$1)", [designerCartChecksum]);
    await verifyDesignerCartSchema(tx);
  });
}
