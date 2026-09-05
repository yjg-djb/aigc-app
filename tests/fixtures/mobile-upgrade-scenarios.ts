import type { Database, DatabaseQueryResult, QueryExecutor } from "../../server/core/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import type { MigrationResult } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { assertEmptyRehearsalDatabase, assertLegacyInvariantsEqual, assertMigrationLedger, assertRehearsalManifest,
  CURRENT_REHEARSAL_HEAD, LATE_REHEARSAL_FAILURE, LEGACY_REHEARSAL_HEAD, readLegacyInvariants, readMigrationLedger,
  requireRehearsal, seedLegacyBaseline } from "./mobile-legacy-rehearsal.ts";
import type { LegacyInvariants } from "./mobile-legacy-rehearsal.ts";

export type RehearsalDatabaseSnapshot = { dataSha256: string; schemaSha256: string; sequenceSha256: string; tableCount: number; rowCount: number };
export type ReadRehearsalSnapshot = (database: Database) => Promise<RehearsalDatabaseSnapshot>;
export type LegacyRehearsalStage = "preflight" | "positive-seed" | "positive-upgrade" | "positive-replay"
  | "negative-side" | "negative-back" | "concurrent-lock" | "fresh-schema" | "complete";
export const LEGACY_REHEARSAL_ERROR_CODES = Object.freeze([
  "REHEARSAL_MANIFEST_CHANGED", "REHEARSAL_LEDGER_MISMATCH", "REHEARSAL_DATABASE_NOT_EMPTY", "REHEARSAL_ANGLE_INVALID",
  "REHEARSAL_BASELINE_NOT_FRESH", "REHEARSAL_SEED_INVARIANT_INVALID", "REHEARSAL_PROJECTION_MISSING",
  "REHEARSAL_PROJECTION_LIMIT_EXCEEDED", "REHEARSAL_SUMMARY_MISSING", "REHEARSAL_LEGACY_DATA_CHANGED",
  "REHEARSAL_DATABASE_SNAPSHOT_CHANGED", "REHEARSAL_APPLIED_RANGE_MISMATCH", "REHEARSAL_LATCH_NOT_READY",
  "REHEARSAL_DATABASE_LIFETIME_OWNED_BY_CALLER", "REHEARSAL_FIRST_LOCK_NOT_OBSERVED", "REHEARSAL_SECOND_LOCK_NOT_OBSERVED",
  "REHEARSAL_CONCURRENT_CONNECTIONS_REQUIRED", "REHEARSAL_ADVISORY_LOCK_WAIT_NOT_OBSERVED", "REHEARSAL_SECOND_MIGRATION_MISSING",
  "REHEARSAL_CONCURRENT_MIGRATION_FAILED",
  "REHEARSAL_DISTINCT_DATABASES_REQUIRED", "REHEARSAL_EXPECTED_LATE_FAILURE_NOT_OBSERVED", "REHEARSAL_FRESH_SCHEMA_MISMATCH",
] as const);
export type LegacyUpgradeScenarioInput = { positive: Database; negativeSide: Database; negativeBack: Database;
  concurrent: Database; fresh: Database; readSnapshot: ReadRehearsalSnapshot; beforePositiveUpgrade?: (database: Database) => Promise<void>;
  progress?: (stage: LegacyRehearsalStage) => void };
export type LegacyUpgradeScenarioResult = { schemaVersion: 1; scope: "synthetic-0011-to-0093"; deploymentReady: false;
  positive: { baselineHead: string; head: string; applied: readonly string[]; replayApplied: number;
    checksumsVerified: true; before: LegacyInvariants; after: LegacyInvariants; baseline: RehearsalDatabaseSnapshot; upgraded: RehearsalDatabaseSnapshot };
  negative: { angle: "side" | "back"; expectedError: string; ledgerCount: 11; snapshotUnchanged: true;
    before: RehearsalDatabaseSnapshot; after: RehearsalDatabaseSnapshot }[];
  concurrent: { lockWaitObserved: true; appliedCounts: readonly number[]; ledgerCount: 93; legacyDataUnchanged: true };
  fresh: { appliedCount: 93; schemaMatchesUpgrade: true; snapshot: RehearsalDatabaseSnapshot } };

export function assertRehearsalSnapshotEqual(before: RehearsalDatabaseSnapshot, after: RehearsalDatabaseSnapshot): void {
  for (const key of ["dataSha256", "schemaSha256", "sequenceSha256"] as const) {
    requireRehearsal(/^[a-f0-9]{64}$/u.test(before[key]) && before[key] === after[key], "REHEARSAL_DATABASE_SNAPSHOT_CHANGED");
  }
  requireRehearsal(Number.isSafeInteger(before.tableCount) && before.tableCount >= 0 && before.tableCount === after.tableCount
    && Number.isSafeInteger(before.rowCount) && before.rowCount >= 0 && before.rowCount === after.rowCount, "REHEARSAL_DATABASE_SNAPSHOT_CHANGED");
}
function assertApplied(result: MigrationResult, start: number): void {
  const expected = postgresSchemaMigrations.slice(start).map(migration => migration.id);
  requireRehearsal(JSON.stringify(result.applied) === JSON.stringify(expected)
    && JSON.stringify(result.current) === JSON.stringify(postgresSchemaMigrations.map(migration => migration.id)), "REHEARSAL_APPLIED_RANGE_MISMATCH");
}
function latch() {
  let release: () => void = () => { throw new Error("REHEARSAL_LATCH_NOT_READY"); };
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}
/** Wraps real transaction I/O solely to hold the first real advisory lock and observe the second connection. */
function migrationConnection(database: Database, state: { pid: number | null },
  onLock: <Row extends object>(query: () => Promise<DatabaseQueryResult<Row>>) => Promise<DatabaseQueryResult<Row>>): Database {
  return {
    query: (statement, parameters) => database.query(statement, parameters), health: () => database.health(),
    // Pool lifetime belongs to the CLI; this wrapper cannot close it.
    close: async () => { throw new Error("REHEARSAL_DATABASE_LIFETIME_OWNED_BY_CALLER"); },
    run: operation => database.run(async transaction => {
      state.pid = (await transaction.query<{ pid: number }>("select pg_backend_pid() as pid")).rows[0]?.pid ?? null;
      const wrapped: QueryExecutor = {
        async query<Row extends object>(statement: string, parameters?: readonly unknown[]): Promise<DatabaseQueryResult<Row>> {
          if (statement === "select pg_advisory_xact_lock($1)") {
            return onLock(() => transaction.query<Row>(statement, parameters));
          }
          return transaction.query<Row>(statement, parameters);
        },
      };
      return operation(wrapped);
    }),
  };
}
async function concurrentUpgrade(database: Database): Promise<LegacyUpgradeScenarioResult["concurrent"]> {
  const before = await seedLegacyBaseline(database), acquired = latch(), releaseFirst = latch(), secondAttempt = latch();
  const firstState = { pid: null as number | null }, secondState = { pid: null as number | null };
  const first = applyPostgresMigrations(migrationConnection(database, firstState, async query => {
    const result = await query(); acquired.release(); await releaseFirst.promise; return result;
  }), postgresSchemaMigrations);
  let second: Promise<MigrationResult> | undefined, lockWaitObserved = false;
  try {
    // A rejection before acquiring the first lock must not leave the orchestrator waiting for a latch forever.
    await Promise.race([acquired.promise, first.then(() => { throw new Error("REHEARSAL_FIRST_LOCK_NOT_OBSERVED"); })]);
    second = applyPostgresMigrations(migrationConnection(database, secondState, async query => {
      secondAttempt.release(); return query();
    }), postgresSchemaMigrations);
    await Promise.race([secondAttempt.promise, second.then(() => { throw new Error("REHEARSAL_SECOND_LOCK_NOT_OBSERVED"); })]);
    requireRehearsal(firstState.pid !== null && secondState.pid !== null && firstState.pid !== secondState.pid, "REHEARSAL_CONCURRENT_CONNECTIONS_REQUIRED");
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const row = (await database.query<{ waiting: boolean }>(`select exists(select 1 from pg_catalog.pg_locks blocked
        join pg_catalog.pg_locks held on held.locktype=blocked.locktype and held.database is not distinct from blocked.database
          and held.classid is not distinct from blocked.classid and held.objid is not distinct from blocked.objid
          and held.objsubid is not distinct from blocked.objsubid
        where blocked.pid=$1 and held.pid=$2 and blocked.locktype='advisory' and not blocked.granted and held.granted) as waiting`,
      [secondState.pid, firstState.pid])).rows[0];
      if (row?.waiting) { lockWaitObserved = true; break; }
      await new Promise<void>(resolve => setTimeout(resolve, 20));
    }
    requireRehearsal(lockWaitObserved, "REHEARSAL_ADVISORY_LOCK_WAIT_NOT_OBSERVED");
  } finally {
    releaseFirst.release();
    // Drain both attempts before returning/throwing so no hidden migration continues after its owning scenario.
    if (!lockWaitObserved) await Promise.allSettled(second ? [first, second] : [first]);
  }
  requireRehearsal(second !== undefined, "REHEARSAL_SECOND_MIGRATION_MISSING");
  const settled = await Promise.allSettled([first, second]);
  requireRehearsal(settled[0].status === "fulfilled" && settled[1].status === "fulfilled", "REHEARSAL_CONCURRENT_MIGRATION_FAILED");
  const results = [settled[0].value, settled[1].value];
  assertApplied(results[0], 11); assertApplied(results[1], 93);
  assertMigrationLedger(await readMigrationLedger(database), 93);
  assertLegacyInvariantsEqual(before, await readLegacyInvariants(database));
  return { lockWaitObserved: true, appliedCounts: results.map(result => result.applied.length), ledgerCount: 93, legacyDataUnchanged: true };
}

/** Called only by the CLI after all five database handles are created in its owned disposable container. */
export async function runLegacyUpgradeScenarios(input: LegacyUpgradeScenarioInput): Promise<LegacyUpgradeScenarioResult> {
  input.progress?.("preflight");
  assertRehearsalManifest();
  const handles = [input.positive, input.negativeSide, input.negativeBack, input.concurrent, input.fresh];
  const health = await Promise.all(handles.map(database => database.health()));
  requireRehearsal(new Set(handles).size === 5 && health.every(item => item.reachable && item.database !== null)
    && new Set(health.map(item => item.database)).size === 5, "REHEARSAL_DISTINCT_DATABASES_REQUIRED");
  // Validate all targets before making the first schema change. No reset, drop, truncation or reused database is allowed.
  await Promise.all(handles.map(assertEmptyRehearsalDatabase));
  input.progress?.("positive-seed");
  const before = await seedLegacyBaseline(input.positive), baseline = await input.readSnapshot(input.positive);
  if (input.beforePositiveUpgrade) await input.beforePositiveUpgrade(input.positive);
  assertRehearsalSnapshotEqual(baseline, await input.readSnapshot(input.positive));
  input.progress?.("positive-upgrade");
  const positive = await applyPostgresMigrations(input.positive, postgresSchemaMigrations);
  assertApplied(positive, 11); assertMigrationLedger(await readMigrationLedger(input.positive), 93);
  const after = await readLegacyInvariants(input.positive); assertLegacyInvariantsEqual(before, after);
  const upgraded = await input.readSnapshot(input.positive);
  input.progress?.("positive-replay");
  const replay = await applyPostgresMigrations(input.positive, postgresSchemaMigrations);
  assertApplied(replay, 93); assertMigrationLedger(await readMigrationLedger(input.positive), 93);
  assertRehearsalSnapshotEqual(upgraded, await input.readSnapshot(input.positive));

  const negative: LegacyUpgradeScenarioResult["negative"] = [];
  for (const [angle, database] of [["side", input.negativeSide], ["back", input.negativeBack]] as const) {
    input.progress?.(angle === "side" ? "negative-side" : "negative-back");
    const legacy = await seedLegacyBaseline(database, { displayAngle: angle }), beforeFailure = await input.readSnapshot(database);
    let failure: unknown;
    try { await applyPostgresMigrations(database, postgresSchemaMigrations); } catch (cause) { failure = cause; }
    requireRehearsal(failure instanceof Error && failure.message === LATE_REHEARSAL_FAILURE, "REHEARSAL_EXPECTED_LATE_FAILURE_NOT_OBSERVED");
    assertMigrationLedger(await readMigrationLedger(database), 11);
    const afterFailure = await input.readSnapshot(database);
    assertRehearsalSnapshotEqual(beforeFailure, afterFailure); assertLegacyInvariantsEqual(legacy, await readLegacyInvariants(database));
    negative.push({ angle, expectedError: LATE_REHEARSAL_FAILURE, ledgerCount: 11, snapshotUnchanged: true, before: beforeFailure, after: afterFailure });
  }
  input.progress?.("concurrent-lock");
  const concurrent = await concurrentUpgrade(input.concurrent);
  input.progress?.("fresh-schema");
  const fresh = await applyPostgresMigrations(input.fresh, postgresSchemaMigrations);
  assertApplied(fresh, 0); assertMigrationLedger(await readMigrationLedger(input.fresh), 93);
  const freshSnapshot = await input.readSnapshot(input.fresh);
  requireRehearsal(freshSnapshot.schemaSha256 === upgraded.schemaSha256 && freshSnapshot.tableCount === upgraded.tableCount, "REHEARSAL_FRESH_SCHEMA_MISMATCH");
  input.progress?.("complete");
  return { schemaVersion: 1, scope: "synthetic-0011-to-0093", deploymentReady: false,
    positive: { baselineHead: LEGACY_REHEARSAL_HEAD, head: CURRENT_REHEARSAL_HEAD, applied: positive.applied, replayApplied: replay.applied.length,
      checksumsVerified: true, before, after, baseline, upgraded }, negative, concurrent,
    fresh: { appliedCount: 93, schemaMatchesUpgrade: true, snapshot: freshSnapshot } };
}
