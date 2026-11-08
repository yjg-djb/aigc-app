// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Database, DatabaseQueryResult, QueryExecutor } from "../../server/core/database.ts";
import { designerOrderIntentsMigrations } from "../../server/candidates/designer-order-intents-migrations.ts";
import { designerPurchaseSchemaNotChecked, inspectDesignerPurchaseSchema } from "../../server/candidates/designer-purchase-schema-check.ts";
import { verifySavedWorkRetentionSchema } from "../../server/storage/postgres/saved-work-retention-schema.ts";
import { verifySavedWorkPurchaseSchema } from "../../server/storage/postgres/saved-work-purchase-schema.ts";
import { verifyDesignerCartSchema } from "../../server/storage/postgres/designer-cart-schema.ts";
import { verifyDesignerOrderInvalidationSchema } from "../../server/storage/postgres/designer-order-invalidation-schema.ts";

// Partial: the 0148 wearable candidate also reads savedWorkRetentionChecksum from this module at import time.
vi.mock("../../server/storage/postgres/saved-work-retention-schema.ts", async importOriginal => ({ ...(await importOriginal<object>()), verifySavedWorkRetentionSchema: vi.fn() }));
vi.mock("../../server/storage/postgres/saved-work-purchase-schema.ts", () => ({ verifySavedWorkPurchaseSchema: vi.fn() }));
vi.mock("../../server/storage/postgres/designer-cart-schema.ts", () => ({ verifyDesignerCartSchema: vi.fn() }));
vi.mock("../../server/storage/postgres/designer-order-invalidation-schema.ts", () => ({ verifyDesignerOrderInvalidationSchema: vi.fn() }));

const components = ["database_schema_0138", "saved_work_retention", "saved_work_purchase", "designer_cart", "designer_order_invalidation"] as const;
const overlays = [
  { component: "saved_work_retention", schema: "saved_work", verify: vi.mocked(verifySavedWorkRetentionSchema) },
  { component: "saved_work_purchase", schema: "saved_work_purchase", verify: vi.mocked(verifySavedWorkPurchaseSchema) },
  { component: "designer_cart", schema: "designer_cart", verify: vi.mocked(verifyDesignerCartSchema) },
  { component: "designer_order_invalidation", schema: "designer_order_invalidation", verify: vi.mocked(verifyDesignerOrderInvalidationSchema) },
] as const;

type HarnessOptions = {
  absent?: string;
  invalidPresence?: readonly object[];
  ledgerMismatch?: boolean;
  failStatement?: (statement: string) => boolean;
  beginFails?: boolean;
  commitFails?: boolean;
  afterStatement?: (statement: string) => void;
  afterCommit?: () => void;
};

// This fake models PostgreSQL's aborted transaction state. Verifier exceptions
// alone do not clear it: the implementation must issue ROLLBACK TO SAVEPOINT.
function harness(options: HarnessOptions = {}) {
  const statements: string[] = [];
  let poisoned = false;
  const tx: QueryExecutor = {
    async query<Row extends object>(statement: string, parameters: readonly unknown[] = []): Promise<DatabaseQueryResult<Row>> {
      const sql = statement.toLowerCase().trim(); statements.push(sql);
      if (options.failStatement?.(sql)) { poisoned = true; throw Error("secret postgres://driver-failure"); }
      if (sql.startsWith("rollback to savepoint ")) poisoned = false;
      else if (poisoned) throw Error("25P02 secret aborted transaction");
      let rows: readonly object[] = [];
      if (sql.includes("to_regnamespace")) {
        const schema = parameters[0] ?? /to_regnamespace\('([^']+)'\)/u.exec(sql)?.[1];
        rows = options.invalidPresence ?? [{ present: schema !== options.absent }];
      } else if (sql.includes("to_regclass")) rows = [{ present: options.absent !== "app_schema_migrations" }];
      else if (sql.startsWith("select id,checksum from public.app_schema_migrations")) {
        rows = designerOrderIntentsMigrations.map(item => ({ id: item.id, checksum: item.checksum }));
        if (options.ledgerMismatch) rows = rows.slice(1);
      }
      options.afterStatement?.(sql);
      return { rows: rows as readonly Row[], rowCount: rows.length };
    },
  };
  const runCalls = vi.fn();
  const run: Database["run"] = async operation => {
    runCalls();
    statements.push("begin");
    if (options.beginFails) throw Error("secret connection unavailable");
    try {
      const result = await operation(tx);
      statements.push("commit");
      if (poisoned || options.commitFails) throw Error("secret commit failure");
      options.afterCommit?.();
      return result;
    } catch (error) { statements.push("rollback"); throw error; }
  };
  const database: Database = {
    run,
    query: () => { throw Error("POOL_QUERY_FORBIDDEN"); },
    health: () => { throw Error("HEALTH_PROBE_FORBIDDEN"); },
    close: () => { throw Error("BORROWED_DATABASE_CLOSE_FORBIDDEN"); },
  };
  return { database, statements, runCalls };
}

beforeEach(() => {
  vi.resetAllMocks();
  for (const overlay of overlays) overlay.verify.mockImplementation(async tx => { await tx.query(`select '${overlay.component}' as verifier`); });
});

describe("designer purchase schema preflight", () => {
  it("provides an immutable unchecked report without opening resources", () => {
    const report = designerPurchaseSchemaNotChecked();
    expect(report).toMatchObject({ scope: "designer_purchase_schema_preflight", ready: false, releaseReady: false, businessFlowsTested: false });
    expect(report.checks.map(check => check.component)).toEqual(components);
    expect(report.checks.every(check => check.status === "not_checked")).toBe(true);
    expect(Object.isFrozen(report)).toBe(true); expect(Object.isFrozen(report.checks)).toBe(true);
    expect(report.checks.every(check => Object.isFrozen(check))).toBe(true);
  });

  it("checks all five components in one committed read-only transaction without claiming business readiness", async () => {
    const db = harness(), report = await inspectDesignerPurchaseSchema(db.database);
    expect(report).toEqual({ scope: "designer_purchase_schema_preflight", ready: true, releaseReady: false, businessFlowsTested: false,
      checks: components.map((component, index) => ({ component, status: "verified", level: index === 0 ? "migration_ledger" : "structural_checks" })) });
    expect(db.runCalls).toHaveBeenCalledTimes(1);
    expect(db.statements[1]).toBe("set transaction read only");
    expect(db.statements).toContain("set local statement_timeout='5s'");
    expect(db.statements).toContain("set local lock_timeout='1s'");
    expect(db.statements).toContain("set local search_path=public,pg_catalog");
    expect(db.statements.at(-1)).toBe("commit");
    expect(db.statements.filter(sql => sql.startsWith("savepoint "))).toHaveLength(5);
    expect(db.statements.filter(sql => sql.startsWith("release savepoint "))).toHaveLength(5);
    expect(db.statements.every(sql => /^(?:begin|commit|rollback|set |select |savepoint |release savepoint )/u.test(sql))).toBe(true);
    for (const overlay of overlays) expect(overlay.verify).toHaveBeenCalledTimes(1);
  });

  it.each(overlays)("reports confirmed absence of $schema without running that verifier", async overlay => {
    const db = harness({ absent: overlay.schema }), report = await inspectDesignerPurchaseSchema(db.database);
    expect(report.ready).toBe(false);
    expect(report.checks.find(check => check.component === overlay.component)?.status).toBe("absent");
    expect(report.checks.filter(check => check.status === "verified")).toHaveLength(4);
    expect(overlay.verify).not.toHaveBeenCalled();
    expect(db.statements.at(-1)).toBe("commit");
  });

  it("distinguishes a missing ledger from an incompatible ledger", async () => {
    const missing = await inspectDesignerPurchaseSchema(harness({ absent: "app_schema_migrations" }).database);
    const mismatch = await inspectDesignerPurchaseSchema(harness({ ledgerMismatch: true }).database);
    expect(missing.checks[0]?.status).toBe("absent");
    expect(mismatch.checks[0]?.status).toBe("not_confirmed");
    expect(missing.ready).toBe(false); expect(mismatch.ready).toBe(false);
  });

  it.each(overlays)("does not call $component validation failure absence or expose its error", async overlay => {
    overlay.verify.mockRejectedValue(Error("secret schema mismatch, driver SQL and business data"));
    const report = await inspectDesignerPurchaseSchema(harness().database);
    expect(report.checks.find(check => check.component === overlay.component)?.status).toBe("not_confirmed");
    expect(report.checks.filter(check => check.status === "verified")).toHaveLength(4);
    expect(report.ready).toBe(false); expect(JSON.stringify(report)).not.toMatch(/secret|driver|mismatch|business data/u);
  });

  it.each([[], [{ present: null }], [{ present: false }, { present: true }]].map(rows => ({ rows })))("does not infer absence from malformed presence rows %#", async ({ rows }) => {
    const report = await inspectDesignerPurchaseSchema(harness({ invalidPresence: rows }).database);
    expect(report.checks.slice(1).every(check => check.status === "not_confirmed")).toBe(true);
    expect(report.ready).toBe(false);
  });

  it("recovers a SQL-aborted component before actually checking later components", async () => {
    const db = harness({ failStatement: sql => sql === "select 'saved_work_retention' as verifier" });
    const report = await inspectDesignerPurchaseSchema(db.database);
    expect(report.checks.map(check => check.status)).toEqual(["verified", "not_confirmed", "verified", "verified", "verified"]);
    const failure = db.statements.indexOf("select 'saved_work_retention' as verifier");
    expect(db.statements[failure + 1]).toMatch(/^rollback to savepoint /u);
    expect(db.statements[failure + 2]).toMatch(/^release savepoint /u);
    expect(db.statements.at(-1)).toBe("commit");
  });

  it("recovers a SQL failure swallowed by the existing ledger reader", async () => {
    const db = harness({ failStatement: sql => sql.startsWith("select id,checksum from public.app_schema_migrations") });
    const report = await inspectDesignerPurchaseSchema(db.database);
    expect(report.checks.map(check => check.status)).toEqual(["not_confirmed", "verified", "verified", "verified", "verified"]);
    expect(db.statements.at(-1)).toBe("commit");
  });

  it("does not accept a verifier that swallowed a failed SQL statement", async () => {
    overlays[0].verify.mockImplementation(async tx => { try { await tx.query("select broken_validator"); } catch { /* deliberately model a swallowed driver failure */ } });
    const db = harness({ failStatement: sql => sql === "select broken_validator" });
    const report = await inspectDesignerPurchaseSchema(db.database);
    expect(report.checks.map(check => check.status)).toEqual(["verified", "not_confirmed", "verified", "verified", "verified"]);
    expect(db.statements.at(-1)).toBe("commit");
  });

  it.each(["savepoint", "rollback to savepoint", "release savepoint"])("fails the whole observation if %s fails", async control => {
    overlays[1].verify.mockRejectedValue(Error("invalid overlay"));
    let matchingStatements = 0;
    const db = harness({ failStatement: sql => sql.startsWith(`${control} `) && ++matchingStatements === (control === "rollback to savepoint" ? 1 : 3) });
    const report = await inspectDesignerPurchaseSchema(db.database);
    expect(report.ready).toBe(false);
    expect(report.checks.some(check => check.status === "verified" || check.status === "absent")).toBe(false);
    expect(report.checks.at(-1)?.status).toBe("not_checked");
    expect(db.statements.at(-1)).toBe("rollback");
  });

  it.each(["set transaction read only", "set local statement_timeout='5s'", "set local lock_timeout='1s'", "set local search_path=public,pg_catalog"])("does not inspect without successful setup: %s", async statement => {
    const db = harness({ failStatement: sql => sql === statement }), report = await inspectDesignerPurchaseSchema(db.database);
    expect(report.ready).toBe(false); expect(report.checks.every(check => check.status === "not_checked")).toBe(true);
    expect(db.statements.some(sql => sql.startsWith("select "))).toBe(false);
  });

  it("keeps acquisition/BEGIN failure unchecked and commit failure entirely unconfirmed", async () => {
    const unopened = await inspectDesignerPurchaseSchema(harness({ beginFails: true }).database);
    expect(unopened.ready).toBe(false); expect(unopened.checks.every(check => check.status === "not_checked")).toBe(true);
    const failed = await inspectDesignerPurchaseSchema(harness({ commitFails: true }).database);
    expect(failed.ready).toBe(false); expect(failed.checks.every(check => check.status === "not_confirmed")).toBe(true);
    expect(JSON.stringify([unopened, failed])).not.toContain("secret");
  });

  it("does not open a transaction for an already cancelled request", async () => {
    const abort = new AbortController(); abort.abort(Error("secret cancellation"));
    const db = harness(), report = await inspectDesignerPurchaseSchema(db.database, abort.signal);
    expect(db.runCalls).not.toHaveBeenCalled(); expect(report.ready).toBe(false);
    expect(report.checks.every(check => check.status === "not_checked")).toBe(true);
  });

  it("rejects a successful query arriving after cancellation and does not inspect later components", async () => {
    const abort = new AbortController();
    const db = harness({ afterStatement: sql => { if (sql === "select 'saved_work_purchase' as verifier") abort.abort(); } });
    const report = await inspectDesignerPurchaseSchema(db.database, abort.signal);
    expect(report.checks.map(check => check.status)).toEqual(["not_confirmed", "not_confirmed", "not_confirmed", "not_checked", "not_checked"]);
    expect(overlays[2].verify).not.toHaveBeenCalled(); expect(report.ready).toBe(false);
  });

  it("does not publish verified results if cancellation occurs during commit", async () => {
    const abort = new AbortController(), db = harness({ afterCommit: () => abort.abort() });
    const report = await inspectDesignerPurchaseSchema(db.database, abort.signal);
    expect(report.ready).toBe(false); expect(report.checks.every(check => check.status === "not_confirmed")).toBe(true);
  });
});
