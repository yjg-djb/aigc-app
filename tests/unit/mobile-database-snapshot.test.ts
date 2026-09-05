// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { Database, QueryExecutor } from "../../server/core/database.ts";
import { DATABASE_SNAPSHOT_LIMITS as LIMITS, DatabaseSnapshotError, readDatabaseSnapshot } from "../../scripts/rehearsal/database-snapshot.ts";

// SQL-response fixtures only: no PostgreSQL, Docker, network or external files are used here.
type Table = { name: string; kind: string; rows: string[] };
type Catalog = { kind: string; name: string; payload: string };
type Sequence = { name: string; value: string; called: boolean };
type Scenario = { tables: Table[]; catalog: Catalog[]; sequences: Sequence[] };
type Override = (kind: string, statement: string) => readonly object[] | undefined;
function scenario(): Scenario {
  return {
    tables: [{ name: "alpha", kind: "r", rows: ['{"id":2,"amount":12.3400}', '{"id":1,"note":"private synthetic fixture"}'] },
      { name: "empty", kind: "r", rows: [] }],
    catalog: [{ kind: "relation", name: "public.alpha", payload: '{"rls":true,"kind":"r"}' },
      { kind: "column", name: "public.alpha.id", payload: '{"notNull":true,"type":"bigint"}' }],
    sequences: [{ name: "alpha_id_seq", value: "9007199254740993", called: true }],
  };
}
function measurements(rows: readonly string[]) {
  const bytes = rows.map(row => Buffer.byteLength(row));
  return [{ entry_count: String(rows.length), total_bytes: String(bytes.reduce((sum, size) => sum + size, 0)), maximum_bytes: String(Math.max(0, ...bytes)) }];
}
function fixture(data = scenario(), override?: Override) {
  const statements: string[] = [], parameters: (readonly unknown[])[] = [];
  let transactions = 0;
  const database: Database = {
    async query<Row extends object>(statement: string, values: readonly unknown[] = []) {
      statements.push(statement); parameters.push(values);
      const kind = /\/\* snapshot:([a-z-]+) \*\//u.exec(statement)?.[1] ?? "unknown";
      const substituted = override?.(kind, statement);
      let rows: readonly object[];
      if (substituted) rows = substituted;
      else if (["transaction", "settings", "row-security", "timeout", "lock-timeout", "timezone", "date-style", "interval-style", "float-digits"].includes(kind)) rows = [];
      else if (kind === "tables") rows = data.tables.map(table => ({ table_name: table.name, relation_kind: table.kind }));
      else if (kind === "catalog-size") rows = measurements(data.catalog.map(item => item.payload));
      else if (kind === "catalog") rows = data.catalog;
      else if (kind === "sequences") rows = data.sequences.map(sequence => ({ sequence_name: sequence.name }));
      else if (kind === "sequence-state") {
        const name = /from public\."([a-z_][a-z0-9_]*)"/u.exec(statement)?.[1];
        const sequence = data.sequences.find(item => item.name === name);
        rows = sequence ? [{ last_value: sequence.value, is_called: sequence.called }] : [];
      } else {
        const name = /from ONLY public\."([a-z_][a-z0-9_]*)"/u.exec(statement)?.[1];
        const table = data.tables.find(item => item.name === name);
        if (!table) throw new Error("Unknown synthetic table");
        if (kind === "row-count") rows = [{ row_count: String(table.rows.length) }];
        else if (kind === "data-size") rows = measurements(table.rows);
        else if (kind === "data") rows = table.rows.map(row => ({ row_json: row }));
        else throw new Error("Unexpected synthetic SQL");
      }
      return { rows: rows as readonly Row[], rowCount: rows.length };
    },
    async run<Result>(operation: (transaction: QueryExecutor) => Promise<Result>) { transactions += 1; return operation(database); },
    async health() { return { configured: true, reachable: true, database: "synthetic-only", latencyMs: 0 }; },
    async close() {},
  };
  return { database, statements, parameters, transactions: () => transactions };
}

describe("bounded public database snapshot (injected SQL responses)", () => {
  it("returns hashes and counts only, within one explicitly read-only repeatable-read transaction", async () => {
    const test = fixture(), result = await readDatabaseSnapshot(test.database);
    expect(result).toEqual({ dataSha256: expect.stringMatching(/^[a-f0-9]{64}$/u), schemaSha256: expect.stringMatching(/^[a-f0-9]{64}$/u),
      sequenceSha256: expect.stringMatching(/^[a-f0-9]{64}$/u), tableCount: 2, rowCount: 2 });
    expect(test.transactions()).toBe(1);
    expect(test.statements[0]).toContain("set transaction isolation level repeatable read read only");
    expect(test.statements[1]).toContain("set local search_path = pg_catalog");
    expect(test.statements).toEqual(expect.arrayContaining([expect.stringContaining("statement_timeout = '30000ms'"), expect.stringContaining("lock_timeout = '5000ms'")]));
    expect(JSON.stringify(result)).not.toContain("private"); expect(JSON.stringify(result)).not.toContain("9007199254740993");
    expect(test.parameters[test.statements.findIndex(statement => statement.startsWith("/* snapshot:tables */"))]).toEqual([LIMITS.tables + 1]);
    expect(test.statements).toContainEqual(expect.stringContaining("set local row_security = off"));
    for (const setting of ["timezone = 'UTC'", "datestyle = 'ISO, YMD'", "intervalstyle = 'postgres'", "extra_float_digits = 3"]) {
      expect(test.statements).toContainEqual(expect.stringContaining(setting));
    }
  });
  it("refuses a policy-filtered read instead of hashing a partial visible dataset", async () => {
    const test = fixture(scenario(), kind => {
      if (kind === "data") throw new Error("query would be affected by row-level security policy, private details");
      return undefined;
    });
    await expect(readDatabaseSnapshot(test.database)).rejects.toThrow("DATABASE_SNAPSHOT_FAILED");
    expect(test.statements).toContainEqual(expect.stringContaining("set local row_security = off"));
  });
  it("ignores relation, row, catalog and object-key order without ignoring duplicate rows", async () => {
    const original = scenario(), changed = scenario();
    changed.tables.reverse(); changed.tables.find(table => table.name === "alpha")!.rows.reverse();
    changed.catalog.reverse(); changed.catalog.find(item => item.kind === "relation")!.payload = '{ "kind": "r", "rls": true }';
    const first = await readDatabaseSnapshot(fixture(original).database), second = await readDatabaseSnapshot(fixture(changed).database);
    expect(second).toEqual(first);
    changed.tables.find(table => table.name === "alpha")!.rows.push('{"id":2,"amount":12.3400}');
    expect((await readDatabaseSnapshot(fixture(changed).database)).dataSha256).not.toBe(first.dataSha256);
  });
  it("canonicalizes nested object keys and escaped strings while preserving array order", async () => {
    const one = scenario(), two = scenario();
    one.tables[0].rows = ['{"object":{"b":2,"a":1},"array":[1,2],"string":"a\\"b\\u4e2d"}'];
    two.tables[0].rows = [' { "string":"a\\"b中", "array":[1,2], "object":{"a":1,"b":2} } '];
    const first = await readDatabaseSnapshot(fixture(one).database), second = await readDatabaseSnapshot(fixture(two).database);
    expect(second.dataSha256).toBe(first.dataSha256);
    two.tables[0].rows = ['{"object":{"a":1,"b":2},"array":[2,1],"string":"a\\"b中"}'];
    expect((await readDatabaseSnapshot(fixture(two).database)).dataSha256).not.toBe(first.dataSha256);
  });
  it("never rounds bigint, arbitrary decimal or exponent JSON tokens through JavaScript Number", async () => {
    const one = scenario(), two = scenario();
    one.tables[0].rows = ['{"n":9007199254740992,"decimal":0.1234567890123456789012345,"exponent":1.02e100}'];
    two.tables[0].rows = ['{"n":9007199254740993,"decimal":0.1234567890123456789012345,"exponent":1.02e100}'];
    const first = await readDatabaseSnapshot(fixture(one).database);
    expect((await readDatabaseSnapshot(fixture(two).database)).dataSha256).not.toBe(first.dataSha256);
    two.tables[0].rows = ['{"n":9007199254740992,"decimal":0.1234567890123456789012346,"exponent":1.02e100}'];
    expect((await readDatabaseSnapshot(fixture(two).database)).dataSha256).not.toBe(first.dataSha256);
  });
  it("separates schema changes, data changes and sequence state changes", async () => {
    const initial = await readDatabaseSnapshot(fixture().database), data = scenario();
    data.tables[0].rows[0] = '{"id":2,"amount":13.3400}';
    const dataChanged = await readDatabaseSnapshot(fixture(data).database);
    expect(dataChanged.dataSha256).not.toBe(initial.dataSha256); expect(dataChanged.schemaSha256).toBe(initial.schemaSha256);
    data.catalog[0].payload = '{"rls":false,"kind":"r"}';
    const schemaChanged = await readDatabaseSnapshot(fixture(data).database);
    expect(schemaChanged.schemaSha256).not.toBe(initial.schemaSha256); expect(schemaChanged.dataSha256).toBe(dataChanged.dataSha256);
    data.sequences[0].called = false;
    const sequenceChanged = await readDatabaseSnapshot(fixture(data).database);
    expect(sequenceChanged.sequenceSha256).not.toBe(schemaChanged.sequenceSha256); expect(sequenceChanged.schemaSha256).toBe(schemaChanged.schemaSha256);
    data.sequences[0].value = "9007199254740994";
    expect((await readDatabaseSnapshot(fixture(data).database)).sequenceSha256).not.toBe(sequenceChanged.sequenceSha256);
  });
  it("has deterministic domain-separated hashes for an empty public schema", async () => {
    const result = await readDatabaseSnapshot(fixture({ tables: [], catalog: [], sequences: [] }).database);
    expect(result.tableCount).toBe(0); expect(result.rowCount).toBe(0);
    expect(new Set([result.dataSha256, result.schemaSha256, result.sequenceSha256]).size).toBe(3);
  });
  it("queries columns, constraints, indexes, trigger functions, RLS, policies and sequence ownership semantically", async () => {
    const test = fixture(); await readDatabaseSnapshot(test.database);
    const query = test.statements.find(statement => statement.startsWith("/* snapshot:catalog */"))!;
    for (const token of ["pg_get_expr", "pg_get_constraintdef", "convalidated", "condeferrable", "condeferred", "pg_get_indexdef",
      "indisvalid", "pg_get_triggerdef", "tgenabled", "pg_get_functiondef", "relrowsecurity", "relforcerowsecurity", "pg_policy",
      "pg_sequence", "seqcache", "pg_depend", "pg_get_partkeydef", "pg_get_viewdef", "pg_enum"]) expect(query).toContain(token);
    expect(query).not.toMatch(/relfilenode|relpages|reltuples|relacl|proacl|pg_authid|pg_stat/u);
    expect(query).toContain("'position',row_number() over(partition by a.attrelid order by a.attnum)");
    expect(query).not.toContain("'position',a.attnum");
    expect(test.statements.filter(statement => statement.startsWith("/* snapshot:data */")).every(statement => statement.includes("from ONLY public."))).toBe(true);
  });
  it("rejects foreign tables rather than reading remote data and rejects unsafe identifiers", async () => {
    for (const change of [{ name: "remote", kind: "f" }, { name: 'bad";drop', kind: "r" }, { name: "UpperCase", kind: "r" }]) {
      const data = scenario(); Object.assign(data.tables[0], change);
      const test = fixture(data);
      await expect(readDatabaseSnapshot(test.database)).rejects.toBeInstanceOf(DatabaseSnapshotError);
      expect(test.statements.some(statement => statement.startsWith("/* snapshot:data */"))).toBe(false);
    }
  });
  it("rejects too many tables before reading any table", async () => {
    const test = fixture(scenario(), kind => kind === "tables" ? Array.from({ length: LIMITS.tables + 1 }, (_, index) => ({ table_name: `table_${index}`, relation_kind: "r" })) : undefined);
    await expect(readDatabaseSnapshot(test.database)).rejects.toMatchObject({ code: "SNAPSHOT_LIMIT_EXCEEDED" });
    expect(test.statements.some(statement => statement.includes("snapshot:row-count"))).toBe(false);
  });
  it.each([LIMITS.rowsPerTable + 1, LIMITS.totalRows + 1])("rejects excessive row count %i before serializing rows", async amount => {
    const test = fixture(scenario(), kind => kind === "row-count" ? [{ row_count: String(amount) }] : undefined);
    await expect(readDatabaseSnapshot(test.database)).rejects.toMatchObject({ code: "SNAPSHOT_LIMIT_EXCEEDED" });
    expect(test.statements.some(statement => statement.startsWith("/* snapshot:data */"))).toBe(false);
  });
  it("enforces aggregate row count across individually bounded tables", async () => {
    const data = scenario(); data.tables = Array.from({ length: 6 }, (_, index) => ({ name: `table_${index}`, kind: "r", rows: [] }));
    const row = '{"id":1}', rows = Array.from({ length: LIMITS.rowsPerTable }, () => ({ row_json: row }));
    const test = fixture(data, kind => kind === "row-count" ? [{ row_count: "10000" }]
      : kind === "data-size" ? [{ entry_count: "10000", total_bytes: String(Buffer.byteLength(row) * 10000), maximum_bytes: String(Buffer.byteLength(row)) }]
        : kind === "data" ? rows : undefined);
    await expect(readDatabaseSnapshot(test.database)).rejects.toMatchObject({ code: "SNAPSHOT_LIMIT_EXCEEDED" });
    expect(test.statements.filter(statement => statement.startsWith("/* snapshot:data */"))).toHaveLength(5);
  });
  it.each(["row", "total", "catalog-bytes", "catalog-count"])("fails %s byte/count preflight without truncation", async failure => {
    const test = fixture(scenario(), kind => {
      if (kind === "data-size" && ["row", "total"].includes(failure)) return [{ entry_count: "2",
        total_bytes: String(failure === "total" ? LIMITS.dataBytes + 1 : LIMITS.rowBytes + 1), maximum_bytes: String(failure === "row" ? LIMITS.rowBytes + 1 : 30) }];
      if (kind === "catalog-size" && failure.startsWith("catalog")) return [{ entry_count: String(failure === "catalog-count" ? LIMITS.catalogEntries + 1 : 2),
        total_bytes: String(failure === "catalog-bytes" ? LIMITS.catalogBytes + 1 : 30), maximum_bytes: "20" }];
      return undefined;
    });
    await expect(readDatabaseSnapshot(test.database)).rejects.toMatchObject({ code: "SNAPSHOT_LIMIT_EXCEEDED" });
    expect(test.statements.some(statement => statement.startsWith(failure.startsWith("catalog") ? "/* snapshot:catalog */" : "/* snapshot:data */"))).toBe(false);
  });
  it.each(["truncated-data", "unexpected-data", "wrong-byte-count", "catalog-truncated", "duplicate-table", "duplicate-catalog"])("rejects inconsistent SQL response %s", async failure => {
    const test = fixture(scenario(), kind => {
      if (kind === "data" && failure === "truncated-data") return [];
      if (kind === "data" && failure === "unexpected-data") return [{ row_json: "{}" }, { row_json: "{}" }, { row_json: "{}" }];
      if (kind === "data-size" && failure === "wrong-byte-count") return [{ entry_count: "2", total_bytes: "1", maximum_bytes: "1" }];
      if (kind === "catalog" && failure === "catalog-truncated") return [];
      if (kind === "tables" && failure === "duplicate-table") return [{ table_name: "alpha", relation_kind: "r" }, { table_name: "alpha", relation_kind: "r" }];
      if (kind === "catalog" && failure === "duplicate-catalog") return [scenario().catalog[0], scenario().catalog[0]];
      return undefined;
    });
    await expect(readDatabaseSnapshot(test.database)).rejects.toMatchObject({ code: "SNAPSHOT_RESULT_INVALID" });
  });
  it.each(['{"value":1,}', '{"value":NaN}', '{"value":1,"value":2}', '{"value":01}', '{"value":"bad\\x"}', "null trailing"])("rejects malformed JSON without echoing input", async row => {
    const data = scenario(); data.tables[0].rows = [row];
    await expect(readDatabaseSnapshot(fixture(data).database)).rejects.toMatchObject({ code: "SNAPSHOT_RESULT_INVALID", message: "SNAPSHOT_RESULT_INVALID" });
  });
  it("rejects JSON nesting beyond its explicit bound", async () => {
    const data = scenario(); data.tables[0].rows = ["[".repeat(LIMITS.jsonDepth + 2) + "0" + "]".repeat(LIMITS.jsonDepth + 2)];
    await expect(readDatabaseSnapshot(fixture(data).database)).rejects.toMatchObject({ code: "SNAPSHOT_JSON_LIMIT_EXCEEDED" });
  });
  it("refuses unsupported public routine kinds rather than omitting their definitions", async () => {
    const data = scenario(); data.catalog.push({ kind: "unsupported-routine", name: "public.aggregate()", payload: "{}" });
    await expect(readDatabaseSnapshot(fixture(data).database)).rejects.toMatchObject({ code: "SNAPSHOT_CATALOG_OBJECT_UNSUPPORTED" });
  });
  it.each(["count", "name", "state", "duplicate"])("rejects invalid sequence %s", async failure => {
    const data = scenario();
    if (failure === "count") data.sequences = Array.from({ length: LIMITS.sequences + 1 }, (_, index) => ({ name: `sequence_${index}`, value: "1", called: true }));
    if (failure === "name") data.sequences[0].name = "sequence;select";
    if (failure === "state") data.sequences[0].value = "private-invalid-value";
    if (failure === "duplicate") data.sequences.push({ ...data.sequences[0] });
    await expect(readDatabaseSnapshot(fixture(data).database)).rejects.toBeInstanceOf(DatabaseSnapshotError);
  });
  it("contains SQL/connection failures without returning private error content", async () => {
    const test = fixture(scenario(), kind => { if (kind === "catalog-size") throw new Error("postgresql://private:secret@target private row"); return undefined; });
    await expect(readDatabaseSnapshot(test.database)).rejects.toMatchObject({ code: "DATABASE_SNAPSHOT_FAILED", message: "DATABASE_SNAPSHOT_FAILED" });
    const connection = fixture(); connection.database.run = async () => { throw new Error("private connection failure"); };
    await expect(readDatabaseSnapshot(connection.database)).rejects.toMatchObject({ code: "DATABASE_SNAPSHOT_FAILED" });
  });
});
