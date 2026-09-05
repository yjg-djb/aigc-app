import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../server/core/database.ts";

export const DATABASE_SNAPSHOT_LIMITS = Object.freeze({
  tables: 256, rowsPerTable: 10_000, totalRows: 50_000, rowBytes: 1_048_576,
  dataBytes: 33_554_432, catalogEntries: 20_000, catalogBytes: 16_777_216,
  sequences: 256, jsonDepth: 128, jsonNodesPerValue: 100_000,
});

export type DatabaseSnapshot = {
  dataSha256: string; schemaSha256: string; sequenceSha256: string; tableCount: number; rowCount: number;
};
export class DatabaseSnapshotError extends Error {
  readonly code: string;
  constructor(code: string) { super(code); this.name = "DatabaseSnapshotError"; this.code = code; }
}
const fail = (code: string): never => { throw new DatabaseSnapshotError(code); };
const IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/u;
const CATALOG_KINDS = new Set(["relation", "column", "constraint", "index", "trigger", "function", "policy", "sequence", "enum", "domain", "extension"]);

// Names replace OIDs everywhere. Owners, ACL/default ACL, statistics and physical storage layout
// are deliberately excluded: no-owner/no-acl restoration requires separate privilege acceptance.
const CATALOG_SQL = `
with relations as (
 select c.*,n.nspname from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind in ('r','p','m','v')
)
select 'relation' as kind,format('%I.%I',r.nspname,r.relname) as name,
 jsonb_build_object('kind',r.relkind,'persistence',r.relpersistence,'rls',r.relrowsecurity,'forceRls',r.relforcerowsecurity,
 'replicaIdentity',r.relreplident,'partitionKey',case when r.relkind='p' then pg_catalog.pg_get_partkeydef(r.oid) end,
 'partitionBound',pg_catalog.pg_get_expr(r.relpartbound,r.oid,true),
 'parents',(select coalesce(jsonb_agg(format('%I.%I',pn.nspname,p.relname) order by pn.nspname,p.relname),'[]'::jsonb)
 from pg_catalog.pg_inherits i join pg_catalog.pg_class p on p.oid=i.inhparent join pg_catalog.pg_namespace pn on pn.oid=p.relnamespace where i.inhrelid=r.oid),
 'viewDefinition',case when r.relkind in ('v','m') then pg_catalog.pg_get_viewdef(r.oid,true) end)::text as payload from relations r
union all
select 'column',format('%I.%I.%I',r.nspname,r.relname,a.attname),jsonb_build_object(
 'position',row_number() over(partition by a.attrelid order by a.attnum),'type',pg_catalog.format_type(a.atttypid,a.atttypmod),'notNull',a.attnotnull,
 'identity',a.attidentity,'generated',a.attgenerated,'default',pg_catalog.pg_get_expr(d.adbin,d.adrelid,true),
 'collation',case when a.attcollation<>0 then format('%I.%I',cn.nspname,col.collname) end)::text
from relations r join pg_catalog.pg_attribute a on a.attrelid=r.oid and a.attnum>0 and not a.attisdropped
left join pg_catalog.pg_attrdef d on d.adrelid=r.oid and d.adnum=a.attnum
left join pg_catalog.pg_collation col on col.oid=a.attcollation left join pg_catalog.pg_namespace cn on cn.oid=col.collnamespace
union all
select 'constraint',format('%I.%I.%I',n.nspname,coalesce(c.relname,t.typname),con.conname),jsonb_build_object(
 'type',con.contype,'definition',pg_catalog.pg_get_constraintdef(con.oid,true),'validated',con.convalidated,
 'deferrable',con.condeferrable,'deferred',con.condeferred,'noInherit',con.connoinherit)::text
from pg_catalog.pg_constraint con join pg_catalog.pg_namespace n on n.oid=con.connamespace
left join pg_catalog.pg_class c on c.oid=con.conrelid left join pg_catalog.pg_type t on t.oid=con.contypid where n.nspname='public'
union all
select 'index',format('%I.%I',n.nspname,c.relname),jsonb_build_object('definition',pg_catalog.pg_get_indexdef(i.indexrelid),
 'valid',i.indisvalid,'ready',i.indisready,'unique',i.indisunique,'primary',i.indisprimary,'replicaIdentity',i.indisreplident)::text
from pg_catalog.pg_index i join pg_catalog.pg_class c on c.oid=i.indexrelid join pg_catalog.pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
union all
select 'trigger',format('%I.%I.%I',r.nspname,r.relname,t.tgname),jsonb_build_object(
 'definition',pg_catalog.pg_get_triggerdef(t.oid,true),'enabled',t.tgenabled)::text
from relations r join pg_catalog.pg_trigger t on t.tgrelid=r.oid where not t.tgisinternal
union all
select case when p.prokind in ('f','p') then 'function' else 'unsupported-routine' end,
 format('%I.%I(%s)',n.nspname,p.proname,pg_catalog.pg_get_function_identity_arguments(p.oid)),
 jsonb_build_object('kind',p.prokind,'definition',case when p.prokind in ('f','p') then pg_catalog.pg_get_functiondef(p.oid) end)::text
from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
union all
select 'policy',format('%I.%I.%I',r.nspname,r.relname,p.polname),jsonb_build_object(
 'command',p.polcmd,'permissive',p.polpermissive,'using',pg_catalog.pg_get_expr(p.polqual,p.polrelid,true),
 'check',pg_catalog.pg_get_expr(p.polwithcheck,p.polrelid,true),
 'roles',(select jsonb_agg(case when role_id=0 then 'PUBLIC' else role.rolname end order by case when role_id=0 then 'PUBLIC' else role.rolname end)
 from unnest(p.polroles) role_id left join pg_catalog.pg_roles role on role.oid=role_id))::text
from relations r join pg_catalog.pg_policy p on p.polrelid=r.oid
union all
select 'sequence',format('%I.%I',n.nspname,c.relname),jsonb_build_object(
 'type',pg_catalog.format_type(s.seqtypid,null),'start',s.seqstart::text,'increment',s.seqincrement::text,
 'minimum',s.seqmin::text,'maximum',s.seqmax::text,'cache',s.seqcache::text,'cycle',s.seqcycle,
 'ownership',(select coalesce(jsonb_agg(jsonb_build_object('table',format('%I.%I',rn.nspname,rc.relname),'column',a.attname,'dependency',d.deptype)
 order by rn.nspname,rc.relname,a.attname,d.deptype),'[]'::jsonb)
 from pg_catalog.pg_depend d join pg_catalog.pg_class rc on rc.oid=d.refobjid join pg_catalog.pg_namespace rn on rn.oid=rc.relnamespace
 join pg_catalog.pg_attribute a on a.attrelid=rc.oid and a.attnum=d.refobjsubid
 where d.classid='pg_catalog.pg_class'::regclass and d.objid=c.oid and d.refclassid='pg_catalog.pg_class'::regclass and d.deptype in ('a','i')))::text
from pg_catalog.pg_sequence s join pg_catalog.pg_class c on c.oid=s.seqrelid join pg_catalog.pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
union all
select 'enum',format('%I.%I',n.nspname,t.typname),jsonb_build_object('labels',jsonb_agg(e.enumlabel order by e.enumsortorder))::text
from pg_catalog.pg_type t join pg_catalog.pg_namespace n on n.oid=t.typnamespace join pg_catalog.pg_enum e on e.enumtypid=t.oid
where n.nspname='public' group by n.nspname,t.typname
union all
select 'domain',format('%I.%I',n.nspname,t.typname),jsonb_build_object('baseType',pg_catalog.format_type(t.typbasetype,t.typtypmod),
 'notNull',t.typnotnull,'default',t.typdefault)::text from pg_catalog.pg_type t join pg_catalog.pg_namespace n on n.oid=t.typnamespace where n.nspname='public' and t.typtype='d'
union all
select 'extension',e.extname,jsonb_build_object('version',e.extversion,'schema',n.nspname)::text
from pg_catalog.pg_extension e join pg_catalog.pg_namespace n on n.oid=e.extnamespace where n.nspname='public'
`;

function count(value: unknown): number {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]{0,15})$/u.test(value)) return fail("SNAPSHOT_RESULT_INVALID");
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : fail("SNAPSHOT_RESULT_INVALID");
}
function identifier(value: unknown): string {
  return typeof value === "string" && IDENTIFIER.test(value) ? value : fail("SNAPSHOT_IDENTIFIER_UNSUPPORTED");
}
function canonicalJson(value: string): string {
  // Tokenize numeric literals without Number/JSON.parse so bigint and decimal facts stay exact.
  let position = 0, nodes = 0;
  const numeric = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/uy;
  const whitespace = () => { while (/[ \t\r\n]/u.test(value[position] ?? "") && position < value.length) position += 1; };
  const string = (): string => {
    if (value[position] !== '"') return fail("SNAPSHOT_RESULT_INVALID");
    const start = position++;
    while (position < value.length) {
      if (value[position] === "\\") { position += 2; continue; }
      if (value[position++] === '"') {
        try { return JSON.parse(value.slice(start, position)) as string; } catch { return fail("SNAPSHOT_RESULT_INVALID"); }
      }
    }
    return fail("SNAPSHOT_RESULT_INVALID");
  };
  const canonical = (depth: number): string => {
    if (++nodes > DATABASE_SNAPSHOT_LIMITS.jsonNodesPerValue || depth > DATABASE_SNAPSHOT_LIMITS.jsonDepth) return fail("SNAPSHOT_JSON_LIMIT_EXCEEDED");
    whitespace();
    if (value[position] === '"') return JSON.stringify(string());
    if (value[position] === "{") {
      position += 1; whitespace();
      const entries = new Map<string, string>();
      if (value[position] !== "}") while (true) {
        whitespace(); const key = string(); whitespace();
        if (entries.has(key) || value[position++] !== ":") return fail("SNAPSHOT_RESULT_INVALID");
        entries.set(key, canonical(depth + 1)); whitespace();
        if (value[position] !== ",") break;
        position += 1;
      }
      if (value[position++] !== "}") return fail("SNAPSHOT_RESULT_INVALID");
      return `{${[...entries].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
        .map(([key, child]) => `${JSON.stringify(key)}:${child}`).join(",")}}`;
    }
    if (value[position] === "[") {
      position += 1; whitespace(); const entries: string[] = [];
      if (value[position] !== "]") while (true) {
        entries.push(canonical(depth + 1)); whitespace();
        if (value[position] !== ",") break;
        position += 1;
      }
      if (value[position++] !== "]") return fail("SNAPSHOT_RESULT_INVALID");
      return `[${entries.join(",")}]`;
    }
    for (const literal of ["true", "false", "null"]) if (value.startsWith(literal, position)) { position += literal.length; return literal; }
    numeric.lastIndex = position; const matched = numeric.exec(value);
    if (!matched) return fail("SNAPSHOT_RESULT_INVALID");
    position = numeric.lastIndex; return matched[0];
  };
  const result = canonical(0); whitespace();
  return position === value.length ? result : fail("SNAPSHOT_RESULT_INVALID");
}
function digest(domain: string, values: readonly string[]): string {
  const hash = createHash("sha256").update(domain).update("\0");
  for (const value of values) hash.update(String(Buffer.byteLength(value, "utf8"))).update(":").update(value);
  return hash.digest("hex");
}
type SizeRow = { entry_count: string; total_bytes: string; maximum_bytes: string };
function sizes(row: SizeRow | undefined, maximumEntries: number, maximumBytes: number) {
  if (!row) return fail("SNAPSHOT_RESULT_INVALID");
  const entries = count(row.entry_count), bytes = count(row.total_bytes), maximum = count(row.maximum_bytes);
  if (entries > maximumEntries || bytes > maximumBytes || maximum > DATABASE_SNAPSHOT_LIMITS.rowBytes) return fail("SNAPSHOT_LIMIT_EXCEEDED");
  return { entries, bytes };
}

async function snapshot(transaction: QueryExecutor): Promise<DatabaseSnapshot> {
  await transaction.query("/* snapshot:transaction */ set transaction isolation level repeatable read read only");
  await transaction.query("/* snapshot:settings */ set local search_path = pg_catalog");
  // This refuses RLS-filtered reads; it does not bypass policies or grant privileges.
  await transaction.query("/* snapshot:row-security */ set local row_security = off");
  await transaction.query("/* snapshot:timeout */ set local statement_timeout = '30000ms'");
  await transaction.query("/* snapshot:lock-timeout */ set local lock_timeout = '5000ms'");
  await transaction.query("/* snapshot:timezone */ set local timezone = 'UTC'");
  await transaction.query("/* snapshot:date-style */ set local datestyle = 'ISO, YMD'");
  await transaction.query("/* snapshot:interval-style */ set local intervalstyle = 'postgres'");
  await transaction.query("/* snapshot:float-digits */ set local extra_float_digits = 3");
  const tables = (await transaction.query<{ table_name: string; relation_kind: string }>(
    "/* snapshot:tables */ select c.relname as table_name,c.relkind as relation_kind from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p','m','f') limit $1",
    [DATABASE_SNAPSHOT_LIMITS.tables + 1])).rows;
  if (tables.length > DATABASE_SNAPSHOT_LIMITS.tables) return fail("SNAPSHOT_LIMIT_EXCEEDED");
  if (tables.some(table => !["r", "p", "m"].includes(table.relation_kind))) return fail("SNAPSHOT_RELATION_UNSUPPORTED");
  const names = tables.map(table => identifier(table.table_name)).sort();
  if (new Set(names).size !== names.length) return fail("SNAPSHOT_RESULT_INVALID");
  const data: string[] = [];
  let rowCount = 0, byteCount = 0;
  for (const name of names) {
    const relation = `ONLY public."${name}"`;
    const counted = (await transaction.query<{ row_count: string }>(`/* snapshot:row-count */ select count(*)::text as row_count from ${relation}`)).rows;
    if (counted.length !== 1) return fail("SNAPSHOT_RESULT_INVALID");
    const tableRows = count(counted[0]?.row_count);
    if (tableRows > DATABASE_SNAPSHOT_LIMITS.rowsPerTable || rowCount + tableRows > DATABASE_SNAPSHOT_LIMITS.totalRows) return fail("SNAPSHOT_LIMIT_EXCEEDED");
    const measured = (await transaction.query<SizeRow>(`/* snapshot:data-size */ select count(*)::text as entry_count,coalesce(sum(octet_length(to_jsonb(snapshot_row)::text)),0)::text as total_bytes,coalesce(max(octet_length(to_jsonb(snapshot_row)::text)),0)::text as maximum_bytes from ${relation} as snapshot_row`)).rows;
    if (measured.length !== 1) return fail("SNAPSHOT_RESULT_INVALID");
    const measuredSize = sizes(measured[0], DATABASE_SNAPSHOT_LIMITS.rowsPerTable, DATABASE_SNAPSHOT_LIMITS.dataBytes - byteCount);
    if (measuredSize.entries !== tableRows) return fail("SNAPSHOT_RESULT_INVALID");
    const rows = (await transaction.query<{ row_json: string }>(`/* snapshot:data */ select to_jsonb(snapshot_row)::text as row_json from ${relation} as snapshot_row limit $1`, [DATABASE_SNAPSHOT_LIMITS.rowsPerTable + 1])).rows;
    if (rows.length !== tableRows) return fail("SNAPSHOT_RESULT_INVALID");
    let actualBytes = 0;
    const canonicalRows = rows.map(row => {
      if (typeof row.row_json !== "string" || Buffer.byteLength(row.row_json) > DATABASE_SNAPSHOT_LIMITS.rowBytes) return fail("SNAPSHOT_LIMIT_EXCEEDED");
      actualBytes += Buffer.byteLength(row.row_json); return canonicalJson(row.row_json);
    }).sort();
    if (actualBytes !== measuredSize.bytes) return fail("SNAPSHOT_RESULT_INVALID");
    data.push(JSON.stringify({ table: name, rows: canonicalRows })); rowCount += tableRows; byteCount += actualBytes;
  }
  const catalogSize = (await transaction.query<SizeRow>(`/* snapshot:catalog-size */ select count(*)::text as entry_count,coalesce(sum(octet_length(payload)),0)::text as total_bytes,coalesce(max(octet_length(payload)),0)::text as maximum_bytes from (${CATALOG_SQL}) snapshot_catalog`)).rows;
  if (catalogSize.length !== 1) return fail("SNAPSHOT_RESULT_INVALID");
  const measuredCatalog = sizes(catalogSize[0], DATABASE_SNAPSHOT_LIMITS.catalogEntries, DATABASE_SNAPSHOT_LIMITS.catalogBytes);
  const catalog = (await transaction.query<{ kind: string; name: string; payload: string }>(`/* snapshot:catalog */ select kind,name,payload from (${CATALOG_SQL}) snapshot_catalog limit $1`, [DATABASE_SNAPSHOT_LIMITS.catalogEntries + 1])).rows;
  if (catalog.length !== measuredCatalog.entries) return fail("SNAPSHOT_RESULT_INVALID");
  let catalogBytes = 0;
  const catalogKeys = new Set<string>();
  const schema = catalog.map(item => {
    if (!CATALOG_KINDS.has(item.kind)) return fail("SNAPSHOT_CATALOG_OBJECT_UNSUPPORTED");
    if (typeof item.name !== "string" || item.name.length > 1024 || typeof item.payload !== "string") return fail("SNAPSHOT_RESULT_INVALID");
    if (Buffer.byteLength(item.payload) > DATABASE_SNAPSHOT_LIMITS.rowBytes) return fail("SNAPSHOT_LIMIT_EXCEEDED");
    const key = JSON.stringify([item.kind, item.name]);
    if (catalogKeys.has(key)) return fail("SNAPSHOT_RESULT_INVALID");
    catalogKeys.add(key); catalogBytes += Buffer.byteLength(item.payload);
    return JSON.stringify([item.kind, item.name, canonicalJson(item.payload)]);
  }).sort();
  if (catalogBytes !== measuredCatalog.bytes) return fail("SNAPSHOT_RESULT_INVALID");
  const sequences = (await transaction.query<{ sequence_name: string }>("/* snapshot:sequences */ select c.relname as sequence_name from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='S' limit $1", [DATABASE_SNAPSHOT_LIMITS.sequences + 1])).rows;
  if (sequences.length > DATABASE_SNAPSHOT_LIMITS.sequences) return fail("SNAPSHOT_LIMIT_EXCEEDED");
  const sequenceNames = sequences.map(item => identifier(item.sequence_name)).sort();
  if (new Set(sequenceNames).size !== sequenceNames.length) return fail("SNAPSHOT_RESULT_INVALID");
  const sequenceData: string[] = [];
  for (const name of sequenceNames) {
    const rows = (await transaction.query<{ last_value: string; is_called: boolean }>(`/* snapshot:sequence-state */ select last_value::text as last_value,is_called from public."${name}"`)).rows;
    const state = rows[0];
    if (rows.length !== 1 || !state || typeof state.last_value !== "string" || !/^-?[0-9]{1,19}$/u.test(state.last_value) || typeof state.is_called !== "boolean") return fail("SNAPSHOT_RESULT_INVALID");
    sequenceData.push(JSON.stringify([name, state.last_value, state.is_called]));
  }
  return { dataSha256: digest("ido-public-data-v1", data), schemaSha256: digest("ido-public-schema-v1", schema),
    sequenceSha256: digest("ido-public-sequence-state-v1", sequenceData), tableCount: names.length, rowCount };
}

/** Local rehearsal only. Sequences are non-MVCC: callers must stop concurrent writers/nextval.
 * Includes all supported public table rows, not roles, grants, other schemas or external objects.
 * Never logs or returns raw rows/catalog/connection errors. No truncation is accepted.
 */
export async function readDatabaseSnapshot(database: Database): Promise<DatabaseSnapshot> {
  try { return await database.run(snapshot); }
  catch (cause) { throw cause instanceof DatabaseSnapshotError ? cause : new DatabaseSnapshotError("DATABASE_SNAPSHOT_FAILED"); }
}
