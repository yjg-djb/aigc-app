import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { designerError } from "../../context/designer-session.ts";
import { designerOrderIntentsMigrations } from "../../candidates/designer-order-intents-migrations.ts";
import { readPostgresSchemaGate } from "./runtime-schema-gate.ts";

export const designerOrderInvalidationCodes = Object.freeze([
  "AI_DESIGNER_PURCHASE_QUOTE_CHANGED", "AI_DESIGNER_PURCHASE_STOCK_SHORTAGE",
  "AI_DESIGNER_PURCHASE_PRODUCT_UNAVAILABLE", "AI_DESIGNER_PURCHASE_VARIANT_UNAVAILABLE",
  "AI_DESIGNER_PURCHASE_VARIANT_REQUIRED", "AI_DESIGNER_ORDER_INTENT_ADDRESS_UNAVAILABLE", "ADDRESS_INPUT_INVALID",
]);
export function designerOrderInvalidationCode(error: unknown): string | null {
  if (!error || typeof error !== "object" || !("code" in error) || !("statusCode" in error)
    || typeof error.code !== "string" || !designerOrderInvalidationCodes.includes(error.code)) return null;
  return error.statusCode === (error.code === "ADDRESS_INPUT_INVALID" ? 400 : 409) ? error.code : null;
}
const unavailable = () => designerError("ORDER_INVALIDATION_SCHEMA_REQUIRED", 503);
const originalSql = readFileSync(new URL("./designer-order-intents.sql", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const originalBody = originalSql.match(/create function guard_designer_order_intent\(\) returns trigger language plpgsql as \$\$([\s\S]*?)\$\$;/u)?.[1];
if (!originalBody) throw Error("DESIGNER_ORDER_INTENT_BASELINE_INVALID");
const guardBody = `
begin
 if tg_op='DELETE' then raise exception 'DESIGNER_INTENT_IMMUTABLE' using errcode='23514'; end if;
 if tg_op='INSERT' then
  if new.state<>'prepared' or new.invalidation_code is not null or new.invalidated_at is not null then
   raise exception 'DESIGNER_INTENT_STATE_INVALID' using errcode='23514'; end if;
  new.created_at:=designer_order_intent_now(); new.expires_at:=new.created_at+interval '30 minutes';
 else
  if (new.user_id,new.idempotency_key,new.request_fingerprint,new.created_at,new.expires_at)
    is distinct from (old.user_id,old.idempotency_key,old.request_fingerprint,old.created_at,old.expires_at)
    or (new.payload is not null and new.payload is distinct from old.payload)
    or (old.state='resolved' and (new.state,new.order_id) is distinct from (old.state,old.order_id))
    or (old.state='expired' and new.state='prepared')
    or (old.state='invalidated' and (new.state,new.order_id,new.payload,new.invalidation_code,new.invalidated_at)
      is distinct from (old.state,old.order_id,old.payload,old.invalidation_code,old.invalidated_at)) then
   raise exception 'DESIGNER_INTENT_IMMUTABLE' using errcode='23514'; end if;
  if new.state='invalidated' and old.state<>'invalidated' then
   if current_setting('transaction_isolation')<>'read committed' then
    raise exception 'DESIGNER_INTENT_ISOLATION_REQUIRED' using errcode='23514'; end if;
   perform pg_advisory_xact_lock(hashtextextended('order:'||new.user_id::text||':'||new.idempotency_key::text,0));
   if old.state<>'prepared' or exists(select 1 from public.orders where user_id=new.user_id and idempotency_key=new.idempotency_key) then
    raise exception 'DESIGNER_INTENT_INVALIDATION_CONFLICT' using errcode='23514'; end if;
   new.invalidated_at:=clock_timestamp();
  elsif (new.invalidation_code,new.invalidated_at) is distinct from (old.invalidation_code,old.invalidated_at) then
   raise exception 'DESIGNER_INTENT_IMMUTABLE' using errcode='23514';
  end if;
  if new.state='expired' and new.expires_at>designer_order_intent_now() then raise exception 'DESIGNER_INTENT_NOT_EXPIRED' using errcode='23514'; end if;
 end if;
 if new.state='resolved' and not exists(select 1 from orders where id=new.order_id and user_id=new.user_id
   and idempotency_key=new.idempotency_key and checkout_request_fingerprint=new.request_fingerprint
   and metadata->'designer_assembly_version'='1'::jsonb) then
  raise exception 'DESIGNER_INTENT_ORDER_MISMATCH' using errcode='23514'; end if;
 return new;
end `;
const orderGuardBody = `
declare intent_state text;
begin
 if new.idempotency_key is null then return new; end if;
 if tg_op='UPDATE' and (new.user_id,new.idempotency_key) is not distinct from (old.user_id,old.idempotency_key) then return new; end if;
 if current_setting('transaction_isolation')<>'read committed' then
  raise exception 'DESIGNER_INTENT_ISOLATION_REQUIRED' using errcode='23514'; end if;
 perform pg_advisory_xact_lock(hashtextextended('order:'||new.user_id::text||':'||new.idempotency_key::text,0));
 -- A locking read also rejects an obsolete REPEATABLE READ snapshot after a
 -- concurrent invalidation; a plain EXISTS could observe its old prepared row.
 select state into intent_state from public.designer_order_intents
  where user_id=new.user_id and idempotency_key=new.idempotency_key for update;
 if intent_state='invalidated' then raise exception 'DESIGNER_INTENT_INVALIDATED' using errcode='23514'; end if;
 return new;
end `;
const reasonList = designerOrderInvalidationCodes.map(code => `'${code}'`).join(",");
const stateCheck = "CHECK ((state = ANY (ARRAY['prepared'::text, 'resolved'::text, 'expired'::text, 'invalidated'::text])))";
const shapeCheck = "CHECK ((((state = 'prepared'::text) AND (payload IS NOT NULL) AND (order_id IS NULL)) OR ((state = 'resolved'::text) AND (payload IS NULL) AND (order_id IS NOT NULL)) OR ((state = ANY (ARRAY['expired'::text, 'invalidated'::text])) AND (payload IS NULL) AND (order_id IS NULL))))";
const reasonCheck = `CHECK (((invalidation_code IS NULL) OR (invalidation_code = ANY (ARRAY[${designerOrderInvalidationCodes.map(code => `'${code}'::text`).join(", ")}]))))`;
const evidenceCheck = "CHECK ((((state = 'invalidated'::text) AND (invalidation_code IS NOT NULL) AND (invalidated_at IS NOT NULL)) OR ((state <> 'invalidated'::text) AND (invalidation_code IS NULL) AND (invalidated_at IS NULL))))";
export const designerOrderInvalidationSql = `
create schema designer_order_invalidation;
create table designer_order_invalidation.schema_version(version integer primary key check(version=1),checksum text not null);
alter table public.designer_order_intents add column invalidation_code text, add column invalidated_at timestamptz;
alter table public.designer_order_intents drop constraint designer_order_intents_state_check, drop constraint designer_order_intents_check;
alter table public.designer_order_intents add constraint designer_order_intents_state_check check(state in('prepared','resolved','expired','invalidated'));
alter table public.designer_order_intents add constraint designer_order_intents_check check(
 (state='prepared' and payload is not null and order_id is null)
 or (state='resolved' and payload is null and order_id is not null)
 or (state in('expired','invalidated') and payload is null and order_id is null));
alter table public.designer_order_intents add constraint designer_order_invalidation_code_check check(invalidation_code is null or invalidation_code in(${reasonList}));
alter table public.designer_order_intents add constraint designer_order_invalidation_evidence_check check(
 (state='invalidated' and invalidation_code is not null and invalidated_at is not null)
 or (state<>'invalidated' and invalidation_code is null and invalidated_at is null));
create or replace function public.guard_designer_order_intent() returns trigger language plpgsql as $$${guardBody}$$;
create function designer_order_invalidation.guard_order() returns trigger language plpgsql as $$${orderGuardBody}$$;
create trigger designer_order_invalidation_guard before insert or update of user_id,idempotency_key on public.orders
 for each row execute function designer_order_invalidation.guard_order();
revoke all on schema designer_order_invalidation from public;
revoke all on all tables in schema designer_order_invalidation from public;
revoke all on all functions in schema designer_order_invalidation from public;
`;
export const designerOrderInvalidationChecksum = createHash("sha256").update(designerOrderInvalidationSql).digest("hex");
const baselineConstraints: Readonly<Record<string, string>> = {
  designer_order_intents_check: "CHECK ((((state = 'prepared'::text) AND (payload IS NOT NULL) AND (order_id IS NULL)) OR ((state = 'resolved'::text) AND (payload IS NULL) AND (order_id IS NOT NULL)) OR ((state = 'expired'::text) AND (payload IS NULL) AND (order_id IS NULL))))",
  designer_order_intents_order_id_user_id_fkey: "FOREIGN KEY (order_id, user_id) REFERENCES orders(id, user_id) ON DELETE RESTRICT",
  designer_order_intents_payload_check: "CHECK (((payload IS NULL) OR ((jsonb_typeof(payload) = 'object'::text) AND (octet_length((payload)::text) <= 65536))))",
  designer_order_intents_pkey: "PRIMARY KEY (user_id, idempotency_key)",
  designer_order_intents_request_fingerprint_check: "CHECK ((request_fingerprint ~ '^[a-f0-9]{64}$'::text))",
  designer_order_intents_state_check: "CHECK ((state = ANY (ARRAY['prepared'::text, 'resolved'::text, 'expired'::text])))",
  designer_order_intents_user_id_fkey: "FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE RESTRICT",
};
const columns = [
  ["user_id", "uuid", true, null], ["idempotency_key", "uuid", true, null], ["request_fingerprint", "text", true, null],
  ["payload", "jsonb", false, null], ["state", "text", true, "'prepared'::text"], ["order_id", "uuid", false, null],
  ["created_at", "timestamp with time zone", true, "clock_timestamp()"],
  ["expires_at", "timestamp with time zone", true, "(clock_timestamp() + '00:30:00'::interval)"],
];
async function verifyStructure(tx: QueryExecutor, installed: boolean) {
  const constraints = (await tx.query<{ name: string; definition: string; validated: boolean }>(
    "select conname name,pg_get_constraintdef(oid) definition,convalidated validated from pg_constraint where conrelid='public.designer_order_intents'::regclass")).rows;
  const expected = installed ? { ...baselineConstraints, designer_order_intents_state_check: stateCheck, designer_order_intents_check: shapeCheck,
    designer_order_invalidation_code_check: reasonCheck, designer_order_invalidation_evidence_check: evidenceCheck } : baselineConstraints;
  if (constraints.length !== Object.keys(expected).length || constraints.some(row => !row.validated || expected[row.name] !== row.definition)) throw unavailable();
  const fields = (await tx.query<{ name: string; type: string; required: boolean; initial: string | null }>(`select a.attname name,format_type(a.atttypid,a.atttypmod) type,a.attnotnull required,pg_get_expr(d.adbin,d.adrelid) initial
    from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
    where a.attrelid='public.designer_order_intents'::regclass and a.attnum>0 and not a.attisdropped order by a.attnum`)).rows;
  const expectedFields = installed ? [...columns, ["invalidation_code", "text", false, null], ["invalidated_at", "timestamp with time zone", false, null]] : columns;
  if (JSON.stringify(fields.map(row => [row.name, row.type, row.required, row.initial])) !== JSON.stringify(expectedFields)) throw unavailable();
  const functions = (await tx.query<{ name: string; body: string; language: string; definer: boolean; volatility: string; config: unknown; returns: string }>(`select p.oid::regprocedure::text name,p.prosrc body,l.lanname language,p.prosecdef definer,p.provolatile volatility,p.proconfig config,p.prorettype::regtype::text returns
    from pg_proc p join pg_language l on l.oid=p.prolang where p.oid=to_regprocedure('public.guard_designer_order_intent()')
    or p.oid=to_regprocedure('designer_order_invalidation.guard_order()')`)).rows;
  if (functions.length !== (installed ? 2 : 1) || functions.some(row => row.body !== (row.name === "guard_designer_order_intent()" ? installed ? guardBody : originalBody : installed && row.name === "designer_order_invalidation.guard_order()" ? orderGuardBody : null)
    || row.language !== "plpgsql" || row.definer || row.volatility !== "v" || row.config !== null || row.returns !== "trigger")) throw unavailable();
  const guards = (await tx.query<{ name: string; enabled: string; type: number; function: string; columns: string; when: unknown }>(`select tgname name,tgenabled enabled,tgtype type,tgfoid::regprocedure::text function,tgattr::text columns,tgqual::text "when"
    from pg_trigger where not tgisinternal and (tgrelid='public.designer_order_intents'::regclass or tgname='designer_order_invalidation_guard' and tgrelid='public.orders'::regclass)`)).rows;
  if (guards.length !== (installed ? 2 : 1) || guards.some(row => row.enabled !== "O" || row.when !== null ||
    (row.name === "designer_order_intent_guard" ? row.type !== 31 || row.function !== "guard_designer_order_intent()" || row.columns !== "" :
      !installed || row.name !== "designer_order_invalidation_guard" || row.type !== 23 || row.function !== "designer_order_invalidation.guard_order()"))) throw unavailable();
  if (installed) {
    const columnsMatch = (await tx.query<{ valid: boolean }>(`select array(select unnest(t.tgattr))=array[(select attnum from pg_attribute where attrelid=t.tgrelid and attname='user_id'),
      (select attnum from pg_attribute where attrelid=t.tgrelid and attname='idempotency_key')]::smallint[] valid
      from pg_trigger t where t.tgname='designer_order_invalidation_guard' and t.tgrelid='public.orders'::regclass`)).rows[0];
    if (!columnsMatch?.valid) throw unavailable();
  }
  if ((await tx.query<{ valid: boolean }>("select relrowsecurity valid from pg_class where oid='public.designer_order_intents'::regclass")).rows[0]?.valid !== true) throw unavailable();
}
/** Read-only, fail closed. Never installs, repairs or hides schema drift. */
export async function verifyDesignerOrderInvalidationSchema(tx: QueryExecutor): Promise<void> {
  try {
    if ((await tx.query<{ present: boolean }>("select to_regnamespace('designer_order_invalidation') is not null present")).rows[0]?.present !== true) throw unavailable();
    const versions = (await tx.query<{ version: number; checksum: string }>("select version,checksum from designer_order_invalidation.schema_version")).rows;
    if (versions.length !== 1 || versions[0]?.version !== 1 || versions[0].checksum !== designerOrderInvalidationChecksum) throw unavailable();
    await verifyStructure(tx, true);
  } catch { throw unavailable(); }
}
/** Explicit additive operator. Keeps the original 0138 ledger/checksum/deadline. */
export async function installDesignerOrderInvalidationSchema(database: Database): Promise<void> {
  await database.run(async tx => {
    await tx.query("set local lock_timeout='5s'; set local statement_timeout='30s'; set local search_path=public,pg_catalog");
    await tx.query("select pg_advisory_xact_lock($1)", [1_908_202_608]);
    if (!(await readPostgresSchemaGate(tx, designerOrderIntentsMigrations, "0138_designer_order_intents")).compatible) throw unavailable();
    if ((await tx.query<{ present: boolean }>("select to_regnamespace('designer_order_invalidation') is not null present")).rows[0]?.present === true) {
      await verifyDesignerOrderInvalidationSchema(tx); return;
    }
    await tx.query("lock table public.orders,public.designer_order_intents in access exclusive mode");
    await verifyStructure(tx, false);
    await tx.query(designerOrderInvalidationSql);
    await tx.query("insert into designer_order_invalidation.schema_version values(1,$1)", [designerOrderInvalidationChecksum]);
    await verifyDesignerOrderInvalidationSchema(tx);
  });
}
