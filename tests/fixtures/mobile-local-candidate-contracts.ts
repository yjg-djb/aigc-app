import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { startLocalCandidate } from "../../scripts/local-candidate-runtime.ts";
import { createMobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { createRuntimeReadinessRepository, assessRuntimeReadiness } from "../../apps/mobile/src/shared/api/runtimeReadinessRepository.ts";

export function registerMobileLocalCandidateContracts() {
  const connection = process.env.TEST_DATABASE_URL;
  (connection ? describe : describe.skip).sequential("owned empty database and real local App API candidate", () => {
    let control: Database, database: Database, runtime: Awaited<ReturnType<typeof startLocalCandidate>> | undefined;
    let databaseUrl: string, created = false;
    const name = `ido_mobile_candidate_${randomUUID().replaceAll("-", "")}`;
    const releaseSha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    const ledger = async () => (await database.query<{ id: string; checksum: string }>("select id,checksum from app_schema_migrations order by id")).rows;
    const client = () => createMobileApiClient({ configuration: { status: "configured", baseUrl: runtime!.baseUrl, timeoutMs: 5000 }, metadata: { platform: "ios", version: "local-candidate-contract" } });
    beforeAll(async () => {
      const url = new URL(connection!);
      // This extra database is inside the fixed runner's existing owned, temporary PostgreSQL container.
      if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || !url.port || url.pathname !== "/aigc_app_test"
        || url.username !== "postgres" || !/^[a-f0-9]{64}$/u.test(url.password) || url.search || url.hash) throw Error("LOCAL_CANDIDATE_PARENT_NOT_ISOLATED");
      control = createPostgresDatabase({ connectionString: connection! });
      expect((await control.health()).database).toBe("aigc_app_test");
      await control.query(`create database ${name} template template0`); created = true;
      url.pathname = `/${name}`; databaseUrl = url.href;
      database = createPostgresDatabase({ connectionString: databaseUrl });
      expect((await database.query("select tablename from pg_tables where schemaname='public'")).rows).toHaveLength(0);
      runtime = await startLocalCandidate(process.cwd(), { databaseUrl, releaseSha });
    }, 30000);
    afterAll(async () => {
      try { await runtime?.stop(); if (runtime) expect(runtime.isStopped()).toBe(true); }
      finally {
        await database?.close();
        try {
          if (created) { await control.query(`drop database ${name} with (force)`); expect((await control.query("select datname from pg_database where datname=$1", [name])).rows).toHaveLength(0); }
        } finally { await control?.close(); }
      }
    });
    it("starts the actual API against an empty database and installs precisely the 93-entry ledger", async () => {
      expect(await ledger()).toEqual(postgresSchemaMigrations.map(({ id, checksum }) => ({ id, checksum })));
      expect(postgresSchemaMigrations).toHaveLength(93);
      const response = await client().requestWithMetadata<Record<string, unknown>>("/api/health", { auth: "none" });
      expect(response.status).toBe(200); expect(response.requestId).toBeTruthy();
      expect(response.data).toMatchObject({ runtimeMode: "staging", releaseSha, apiContractVersion: "2026-09-05-b80", expectedSchemaVersion: "0093_ai_generation_job_state_authority", configured: { postgres: true, identity: false, image: false }, aiRealUserTrafficAllowed: false, paymentConfigured: false, refundConfigured: false, objectStorage: { configured: false } });
    });
    it("uses the mobile decoder over HTTP to accept public readiness while blocking protected and AI scopes", async () => {
      const snapshots = await createRuntimeReadinessRepository(client()).getSnapshots();
      expect(snapshots.evidence.health.requestId).toBeTruthy(); expect(snapshots.evidence.readiness.requestId).toBeTruthy();
      expect(assessRuntimeReadiness(snapshots, "public-read")).toEqual({ status: "ready", scope: "public-read" });
      expect(assessRuntimeReadiness(snapshots, "protected-core")).toMatchObject({ status: "blocked", blockers: [{ code: "IDENTITY_NOT_CONFIGURED" }] });
      expect(assessRuntimeReadiness(snapshots, "ai")).toMatchObject({ status: "blocked", blockers: expect.arrayContaining([{ code: "IMAGE_PROVIDER_NOT_CONFIGURED", message: expect.any(String) }, { code: "AI_WORKER_NOT_VERIFIED", message: expect.any(String) }]) });
    });
    it("rejects anonymous and forged presentation-demo requests without creating a user", async () => {
      const before = (await database.query("select count(*)::int count from profiles")).rows;
      await expect(client().request("/api/account", { auth: "none" })).rejects.toMatchObject({ status: 503, code: "IDENTITY_PROVIDER_NOT_CONFIGURED" });
      const response = await fetch(`${runtime!.baseUrl}/api/account`, { headers: { "x-zdy-presentation-demo": "1" }, signal: AbortSignal.timeout(5000), redirect: "error" });
      expect(response.status).toBe(503); expect(response.headers.get("x-request-id")).toBeTruthy(); await response.body?.cancel();
      expect((await database.query("select count(*)::int count from profiles")).rows).toEqual(before);
    });
    it("fails live readiness after checksum drift while health remains alive, then accepts the restored exact ledger", async () => {
      const original = postgresSchemaMigrations[0]!;
      try {
        await database.query("update app_schema_migrations set checksum=$2 where id=$1", [original.id, "f".repeat(64)]);
        expect((await client().requestWithMetadata("/api/health", { auth: "none" })).status).toBe(200);
        await expect(createRuntimeReadinessRepository(client()).getSnapshots()).rejects.toMatchObject({ status: 503, details: { probe: "readiness", requestId: expect.any(String) } });
      } finally { await database.query("update app_schema_migrations set checksum=$2 where id=$1", [original.id, original.checksum]); }
      expect(assessRuntimeReadiness(await createRuntimeReadinessRepository(client()).getSnapshots(), "public-read").status).toBe("ready");
    });
    it("refuses a mismatched expected schema at startup without rewriting the database", async () => {
      const before = await ledger();
      await expect(startLocalCandidate(process.cwd(), { databaseUrl, releaseSha, expectedSchemaVersion: "0011_legacy_data_continuity" })).rejects.toThrow("SCHEMA_CONFIGURATION_INVALID");
      expect(await ledger()).toEqual(before);
    }, 30000);
    it("stops its owned process and restarts against the original ledger without remigrating or starting AI workers", async () => {
      const before = await ledger(); await runtime!.stop(); expect(runtime!.isStopped()).toBe(true);
      runtime = await startLocalCandidate(process.cwd(), { databaseUrl, releaseSha });
      expect(await ledger()).toEqual(before);
      const snapshots = await createRuntimeReadinessRepository(client()).getSnapshots(); expect(snapshots.readiness.workerReleaseCompatible).toBeNull();
      expect((await database.query("select count(*)::int count from ai_worker_heartbeats")).rows[0]).toEqual({ count: 0 });
    }, 30000);
  });
}
