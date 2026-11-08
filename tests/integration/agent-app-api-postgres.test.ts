// @vitest-environment node
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { createServer } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { installContentMutationReceiptSchema } from "../../server/storage/postgres/content-mutation-receipt-schema.ts";
import { privateOperationsRuntimeMigrations } from "../../server/candidates/private-operations-runtime.ts";
import { agentAppUpgradePlan, runAgentAppUpgrade } from "../../server/candidates/agent-app-upgrade.ts";
import { agentAppRuntimeMigrations, AGENT_APP_SCHEMA, designerAppRuntimeMigrations, DESIGNER_APP_SCHEMA, tryOnAppRuntimeMigrations, TRY_ON_APP_SCHEMA } from "../../server/candidates/agent-app-migrations.ts";
import { readPostgresSchemaGate } from "../../server/storage/postgres/runtime-schema-gate.ts";
import { startAgentApiFixture } from "../fixtures/agent-app-api.ts";
import { assessRuntimeReadiness, decodeRuntimeDependency, decodeRuntimeHealth } from "../../apps/mobile/src/shared/api/runtimeReadinessRepository.ts";

const url = process.env.AGENT_UPGRADE_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_upgrade_test:synthetic_only@127.0.0.1:56439/agent_upgrade") throw Error("ISOLATED_AGENT_UPGRADE_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("ordinary account and owned works API companion on Agent schema 0116", () => {
  const name = `agent_api_${randomUUID().replaceAll("-", "")}`, keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = { ...keys.publicKey.export({ format: "jwk" }), kid: "synthetic-companion-key", alg: "ES256", use: "sig" };
  const jwks = createServer((_req, res) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ keys: [jwk] })); });
  let database: ReturnType<typeof createPostgresDatabase>, admin: ReturnType<typeof createPostgresDatabase>;
  let runtime: Awaited<ReturnType<typeof startAgentApiFixture>>, issuer: string, databaseUrl: string;
  const accountA = randomUUID(), accountB = randomUUID();
  function token(subject = accountA, overrides: Record<string, unknown> = {}) {
    const prefix = [{ alg: "ES256", kid: jwk.kid }, { sub: subject, iss: issuer, aud: "synthetic-agent-companion",
      exp: Math.floor(Date.now() / 1000) + 600, name: "Synthetic companion", ...overrides }]
      .map(value => Buffer.from(JSON.stringify(value)).toString("base64url")).join(".");
    return `${prefix}.${sign("sha256", Buffer.from(prefix), { key: keys.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
  }
  const request = (path: string, authorization?: string, options: RequestInit = {}) => fetch(`${runtime.baseUrl}${path}`, {
    ...options, headers: { ...(authorization ? { Authorization: `Bearer ${authorization}` } : {}), ...options.headers }, signal: AbortSignal.timeout(5000),
  });
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${name}`);
    const connection = new URL(url!); connection.pathname = `/${name}`; databaseUrl = connection.href;
    database = createPostgresDatabase({ connectionString: databaseUrl }); await applyPostgresMigrations(database, privateOperationsRuntimeMigrations);
    // Creating a work requires the original-mutation receipt schema since af10ad168 (2026-10-05); installed live.
    await installContentMutationReceiptSchema(database);
    await new Promise<void>(resolve => jwks.listen(0, "127.0.0.1", resolve));
    const address = jwks.address(); if (!address || typeof address === "string") throw Error("FIXTURE_JWKS_ADDRESS_INVALID");
    issuer = `http://127.0.0.1:${address.port}/synthetic-issuer`;
  }, 30000);
  afterAll(async () => {
    await runtime?.stop();
    if (jwks.listening) await new Promise<void>((resolve, reject) => jwks.close(error => error ? reject(error) : resolve()));
    await database?.close();
    if (admin) { await admin.query(`drop database if exists ${name}`); await admin.close(); }
  });

  it("refuses the current 0102 baseline without automatically applying the Agent migrations", async () => {
    await expect(startAgentApiFixture(databaseUrl, issuer)).rejects.toThrow("AGENT_APP_API_MIGRATION_REQUIRED");
    expect((await database.query("select count(*)::int as count from app_schema_migrations")).rows[0]?.count).toBe(102);
  }, 30000);

  it("starts after the explicit upgrade and reports a compatible 0116 ledger with AI traffic closed", async () => {
    await runAgentAppUpgrade(database, { mode: "apply", expectedPlanSha256: agentAppUpgradePlan().planSha256 });
    runtime = await startAgentApiFixture(databaseUrl, issuer);
    const health = await request("/api/health"); expect(health.status).toBe(200);
    const healthBody = await health.json();
    expect(healthBody).toMatchObject({ aiRealUserTrafficAllowed: false, expectedSchemaVersion: "0116_oss_private_storage_candidate" });
    const ready = await request("/api/health/ready"); expect(ready.status).toBe(200);
    const readinessBody = await ready.json();
    expect(readinessBody).toMatchObject({ ok: true, schemaCompatible: true, databaseSchemaVersion: "0116_oss_private_storage_candidate" });
    const snapshots = { health: decodeRuntimeHealth(healthBody), readiness: decodeRuntimeDependency(readinessBody) };
    expect(assessRuntimeReadiness(snapshots, "protected-core")).toEqual({ status: "ready", scope: "protected-core" });
    expect(assessRuntimeReadiness(snapshots, "ai")).toMatchObject({ status: "blocked", blockers: [
      expect.objectContaining({ code: "IMAGE_PROVIDER_NOT_CONFIGURED" }), expect.objectContaining({ code: "AI_WORKER_NOT_VERIFIED" }),
    ] });
    expect(assessRuntimeReadiness({ ...snapshots, readiness: { ...snapshots.readiness, databaseSchemaVersion: "0102_ai_private_storage_identity_candidate" } }, "protected-core").status).toBe("blocked");
  }, 30000);

  it("accepts the same signed session for account and the actual owned-publications endpoint and isolates another account", async () => {
    const credential = token();
    const account = await request("/api/account", credential); expect(account.status).toBe(200); await account.json();
    const key = randomUUID();
    const created = await request("/api/creations", credential, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key },
      body: JSON.stringify({ idempotency_key: key, title: "Synthetic private upgrade test", payload: { story: "Synthetic fixture, no image or model call" } }) });
    expect(created.status).toBe(201); const saved = await created.json();
    const owned = await request("/api/content/publications/mine?limit=20", credential);
    expect(owned.status).toBe(200); expect(owned.headers.get("x-request-id")).toBeTruthy();
    expect(await owned.json()).toMatchObject({ items: [expect.objectContaining({ id: saved.id, visibility: "private" })], next_cursor: null });
    const other = await request("/api/content/publications/mine?limit=20", token(accountB));
    expect(other.status).toBe(200); expect(await other.json()).toMatchObject({ items: [], next_cursor: null });
  });

  it("rejects absent and wrong-audience sessions on both account and actual owned works without returning private diagnosis", async () => {
    for (const credential of [undefined, token(accountA, { aud: "wrong-audience" })]) {
      for (const path of ["/api/account", "/api/content/publications/mine?limit=20"]) {
        const response = await request(path, credential); expect(response.status).toBe(401);
        const body = await response.json(); expect(body).toMatchObject({ code: "AUTHENTICATION_REQUIRED" });
        expect(body.traceId).toBeTruthy(); expect(response.headers.get("x-request-id")).toBeTruthy();
        expect(JSON.stringify(body)).not.toMatch(/issuer_mismatch|audience_mismatch|Bearer|synthetic-companion-key/);
      }
    }
  });

  it("keeps ordinary AI paths gated and detects ledger drift in fresh readiness checks", async () => {
    const ai = await request("/api/ai/agent-tasks/drafts", token()); expect(ai.status).toBe(503);
    expect(await ai.json()).toMatchObject({ code: "AI_REAL_USER_TRAFFIC_DISABLED" });
    const first = privateOperationsRuntimeMigrations[0]!;
    await database.query("update app_schema_migrations set checksum=$1 where id=$2", ["0".repeat(64), first.id]);
    try {
      const response = await request("/api/health/ready"); expect(response.status).toBe(503);
      // The ordinary API intentionally normalizes every non-2xx response into the existing error envelope.
      expect(await response.json()).toMatchObject({ code: "INTERNAL_ERROR", retryable: true });
      expect(await readPostgresSchemaGate(database, agentAppRuntimeMigrations, AGENT_APP_SCHEMA)).toMatchObject({ compatible: false, status: "schema_ledger_mismatch" });
    } finally { await database.query("update app_schema_migrations set checksum=$1 where id=$2", [first.checksum, first.id]); }
    const restored = await request("/api/health/ready"); expect(restored.status).toBe(200); await restored.json();
  });
  it("requires the designer migration explicitly and preserves ordinary account/readiness on 0117",async()=>{
    await expect(startAgentApiFixture(databaseUrl,issuer,true)).rejects.toThrow("AGENT_APP_API_MIGRATION_REQUIRED");
    expect((await database.query("select count(*)::int count from app_schema_migrations")).rows[0]!.count).toBe(116);
    await runtime.stop();
    await applyPostgresMigrations(database,designerAppRuntimeMigrations);
    runtime=await startAgentApiFixture(databaseUrl,issuer,true);
    const response=await request("/api/health/ready");expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ok:true,schemaCompatible:true,databaseSchemaVersion:DESIGNER_APP_SCHEMA});
    expect((await request("/api/account",token())).status).toBe(200);
    expect((await request("/api/content/publications/mine?limit=20",token())).status).toBe(200);
    await expect(startAgentApiFixture(databaseUrl,issuer)).rejects.toThrow("AGENT_APP_API_MIGRATION_REQUIRED");
    expect((await readPostgresSchemaGate(database,designerAppRuntimeMigrations,DESIGNER_APP_SCHEMA)).compatible).toBe(true);
  },30000);
  it("keeps phone readiness, account and owned works compatible only on the complete 0119 try-on ledger", async () => {
    await expect(startAgentApiFixture(databaseUrl, issuer, true, true)).rejects.toThrow("AGENT_APP_API_MIGRATION_REQUIRED");
    await runtime.stop();
    await applyPostgresMigrations(database, tryOnAppRuntimeMigrations);
    runtime = await startAgentApiFixture(databaseUrl, issuer, true, true);
    const health = await request("/api/health"), ready = await request("/api/health/ready");
    expect(health.status).toBe(200); expect(ready.status).toBe(200);
    const snapshots = { health: decodeRuntimeHealth(await health.json()), readiness: decodeRuntimeDependency(await ready.json()) };
    expect(snapshots.readiness.databaseSchemaVersion).toBe(TRY_ON_APP_SCHEMA);
    expect(assessRuntimeReadiness(snapshots, "protected-core")).toEqual({ status: "ready", scope: "protected-core" });
    expect(assessRuntimeReadiness({ ...snapshots, health: { ...snapshots.health, expectedSchemaVersion: "0118_personal_try_on_media_candidate" },
      readiness: { ...snapshots.readiness, expectedSchemaVersion: "0118_personal_try_on_media_candidate", databaseSchemaVersion: "0118_personal_try_on_media_candidate" } }, "protected-core").status).toBe("blocked");
    expect((await request("/api/account", token())).status).toBe(200);
    expect((await request("/api/content/publications/mine?limit=20", token())).status).toBe(200);
    expect((await request("/api/account")).status).toBe(401);
    const guarded = await request("/api/ai/try-on/sources?source=work", token());
    expect(guarded.status).toBe(503); await guarded.body?.cancel();
    await expect(startAgentApiFixture(databaseUrl, issuer, true)).rejects.toThrow("AGENT_APP_API_MIGRATION_REQUIRED");
    expect((await readPostgresSchemaGate(database, tryOnAppRuntimeMigrations, TRY_ON_APP_SCHEMA)).compatible).toBe(true);
  }, 30000);
});
