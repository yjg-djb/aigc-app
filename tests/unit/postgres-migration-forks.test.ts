// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { Database, DatabaseQueryResult } from "../../server/core/database.ts";
import { applyPostgresMigrations, type PostgresMigration } from "../../server/storage/postgres/migrations.ts";
import { agentAppRuntimeMigrations, managementAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

type LedgerRow = { id: string; checksum: string };
function migration(id: string, checksum = "a".repeat(64)): PostgresMigration {
  return { id, checksum, up: vi.fn(async () => {}) };
}
function databaseWith(rows: readonly LedgerRow[]) {
  const ledger = rows.map(row => ({ ...row }));
  const query = vi.fn(async (statement: string, parameters?: readonly unknown[]) => {
    if (statement.startsWith("select id, checksum")) return { rows: ledger.map(row => ({ ...row })), rowCount: ledger.length };
    if (statement.startsWith("insert into app_schema_migrations")) ledger.push({ id: String(parameters![0]), checksum: String(parameters![1]) });
    return { rows: [], rowCount: 0 };
  });
  const database: Database = {
    query: async <Row extends object>(sql: string, parameters?: readonly unknown[]) => await query(sql, parameters) as unknown as DatabaseQueryResult<Row>,
    run: vi.fn(async operation => operation(database)),
    health: async () => ({ configured: true, reachable: true, database: "synthetic", latencyMs: 0 }),
    close: async () => {},
  };
  return { database, query, ledger };
}

describe("PostgreSQL migration branch protection", () => {
  it("rejects both 0124 branches in one manifest before opening a transaction", async () => {
    const cart = migration("0124_cart_design_selection"), draft = migration("0124_designer_draft_workspace");
    const db = databaseWith([]);
    await expect(applyPostgresMigrations(db.database, [cart, draft])).rejects.toThrow("PostgreSQL migration sequence conflict: 0124");
    expect(db.database.run).not.toHaveBeenCalled();
    expect(cart.up).not.toHaveBeenCalled();
    expect(draft.up).not.toHaveBeenCalled();
  });

  it.each([
    ["0124_cart_design_selection", "0124_designer_draft_workspace"],
    ["0124_designer_draft_workspace", "0124_cart_design_selection"],
    ["0094_order_shipping_snapshot", "0094_creative_agent_submission_candidate"],
  ])("rejects installed %s before applying %s", async (installed, requested) => {
    const db = databaseWith([{ id: installed, checksum: "a".repeat(64) }]);
    const earlier = migration("0001_probe"), fork = migration(requested);
    await expect(applyPostgresMigrations(db.database, [earlier, fork])).rejects.toThrow("PostgreSQL migration sequence conflict");
    expect(earlier.up).not.toHaveBeenCalled();
    expect(fork.up).not.toHaveBeenCalled();
    expect(db.ledger).toEqual([{ id: installed, checksum: "a".repeat(64) }]);
  });

  it("checks later checksum drift before invoking an earlier missing migration", async () => {
    const earlier = migration("0001_probe"), later = migration("0002_probe", "b".repeat(64));
    const db = databaseWith([{ id: later.id, checksum: "a".repeat(64) }]);
    await expect(applyPostgresMigrations(db.database, [earlier, later])).rejects.toThrow(`PostgreSQL migration checksum changed: ${later.id}`);
    expect(earlier.up).not.toHaveBeenCalled();
    expect(later.up).not.toHaveBeenCalled();
  });

  it("rejects an already mixed ledger even when the requested slice has no conflicting entry", async () => {
    const db = databaseWith([
      { id: "0124_cart_design_selection", checksum: "a".repeat(64) },
      { id: "0124_designer_draft_workspace", checksum: "b".repeat(64) },
    ]);
    const next = migration("0125_probe");
    await expect(applyPostgresMigrations(db.database, [next])).rejects.toThrow("PostgreSQL migration sequence conflict: 0124");
    expect(next.up).not.toHaveBeenCalled();
  });

  it("keeps matching history unchanged and applies a new sequence exactly once", async () => {
    const old = migration("0123_management_account_domains"), next = migration("0124_probe");
    const db = databaseWith([{ id: old.id, checksum: old.checksum }]);
    await expect(applyPostgresMigrations(db.database, [old, next])).resolves.toEqual({ applied: [next.id], current: [old.id, next.id] });
    await expect(applyPostgresMigrations(db.database, [old, next])).resolves.toEqual({ applied: [], current: [old.id, next.id] });
    expect(old.up).not.toHaveBeenCalled();
    expect(next.up).toHaveBeenCalledOnce();
    expect(db.ledger).toEqual([{ id: old.id, checksum: old.checksum }, { id: next.id, checksum: next.checksum }]);
  });

  it("preserves the generic executor's support for nonconflicting migration slices", async () => {
    const next = migration("0124_probe");
    const db = databaseWith([{ id: "0123_management_account_domains", checksum: "a".repeat(64) }]);
    await expect(applyPostgresMigrations(db.database, [next])).resolves.toMatchObject({ applied: [next.id] });
    expect(next.up).toHaveBeenCalledOnce();
  });

  it("still rejects duplicate full IDs", async () => {
    const item = migration("0124_probe"), db = databaseWith([]);
    await expect(applyPostgresMigrations(db.database, [item, item])).rejects.toThrow("Duplicate PostgreSQL migration");
    expect(db.database.run).not.toHaveBeenCalled();
  });

  it.each([
    ["standalone", postgresSchemaMigrations],
    ["Agent App", agentAppRuntimeMigrations],
    ["management App", managementAppRuntimeMigrations],
  ] as const)("accepts the unchanged current %s migration history", async (_name, manifest) => {
    const db = databaseWith(manifest.map(({ id, checksum }) => ({ id, checksum })));
    await expect(applyPostgresMigrations(db.database, manifest)).resolves.toEqual({ applied: [], current: manifest.map(item => item.id) });
    expect(db.query).toHaveBeenCalledTimes(3); // lock, ledger creation check, ledger read; no migration body or ledger insert
  });
});
