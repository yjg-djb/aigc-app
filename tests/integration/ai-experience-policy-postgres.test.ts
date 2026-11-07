// @vitest-environment node
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { ExperiencePolicy, ExperienceSnapshot } from "../../shared/ai-experience-policy.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { designerAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { installExperiencePolicySchema } from "../../server/storage/postgres/ai-experience-policy-schema.ts";
import { createPostgresExperiencePolicyRepository } from "../../server/storage/postgres/ai-experience-policy-repository.ts";
import { createPostgresPlatformGovernanceRepository } from "../../server/storage/postgres/platform-governance-repository.ts";
import { createExperiencePolicyService } from "../../server/orchestration/ai-experience-policy-service.ts";
import { createExperiencePolicyRoutes } from "../../server/api/routes/ai-experience-policy-routes.ts";
import { readJsonBody, send, sendError } from "../../server/api/http.mjs";
const connection = process.env.EXPERIENCE_POLICY_TEST_DATABASE_URL;
if (connection !== undefined && connection !== "postgresql://experience_test:synthetic_only@127.0.0.1:56448/experience_test") throw Error("ISOLATED_EXPERIENCE_DATABASE_REQUIRED");
const sample: ExperiencePolicy = { creation: { daily: 3 }, display: { daily: 6 }, reset: { hour: 0, timezone: "Asia/Shanghai" }, protection: { concurrent: 1, requestsPerMinute: 6, cooldownSeconds: 10 }, purchase: { enabled: false, minimumPaidFen: 10000, creation: 5, display: 10, monthlyOrderCap: 3, expiresDays: 30 } };
describe.skipIf(!connection).sequential("experience configuration through authenticated HTTP and PostgreSQL", () => {
  let adminDb: Database, db: Database, base: string;
  let close: (() => Promise<void>) | undefined;
  const name = `experience_${randomUUID().replaceAll("-", "")}`;
  const person = (role: IdentityPrincipal["role"]): IdentityPrincipal => { const id = randomUUID(); return { accountId: id, subject: id, issuer: "synthetic-experience", role, email: null, displayName: "Synthetic", avatarUrl: null, assuranceLevel: "aal2", authenticationMethods: [] }; };
  const people = { admin: person("admin"), operator: person("consumer"), reader: person("consumer"), merchant: person("merchant") };
  beforeAll(async () => {
    adminDb = createPostgresDatabase({ connectionString: connection! }); await adminDb.query(`create database ${name}`);
    const url = new URL(connection!); url.pathname = `/${name}`; db = createPostgresDatabase({ connectionString: url.toString() });
    await applyPostgresMigrations(db, designerAppRuntimeMigrations);
    await installExperiencePolicySchema(db); await installExperiencePolicySchema(db);
    const platform = createPostgresPlatformGovernanceRepository(db);
    for (const p of Object.values(people)) await platform.ensurePrincipal(p);
    for (const [id, role] of [[people.admin.accountId, "super_admin"], [people.operator.accountId, "ai_operator"], [people.reader.accountId, "auditor"]]) await db.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,$2,'active',$3,'Synthetic test role')", [id, role, people.admin.accountId]);
    const route = createExperiencePolicyRoutes({ service: createExperiencePolicyService(createPostgresExperiencePolicyRepository(db), platform), authenticate: async req => req.headers.authorization === "aal1" ? { ...people.admin, assuranceLevel: "aal1" } : people[req.headers.authorization as keyof typeof people] ?? people.merchant, readJsonBody, send });
    const server = createServer((req, res) => { void route({ req, res, url: new URL(req.url!, "http://127.0.0.1") }).then(handled => { if (!handled) { res.statusCode = 404; res.end(); } }).catch(error => sendError(res, error)); });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/admin/ai-experience-policy`;
    close = () => new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve()));
  }, 60000);
  afterAll(async () => { await close?.(); await db?.close(); if (adminDb) { await adminDb.query(`drop database if exists ${name}`); await adminDb.close(); } });
  const request = (body?: Record<string, unknown>, role = "admin") => fetch(base, { method: body ? "POST" : "GET", headers: { Authorization: role, "Content-Type": "application/json", ...(body ? { "Idempotency-Key": String(body.idempotencyKey) } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const read = async (): Promise<ExperienceSnapshot> => (await request()).json();
  const command = async (action: string, fields: Record<string, unknown> = {}) => ({ action, ...fields, reason: "后台规则集成验证", expectedRevision: (await read()).revision, idempotencyKey: randomUUID() });
  it("starts without a live policy or grants and enforces MFA and merchant isolation", async () => {
    expect(await read()).toMatchObject({ revision: 0, draft: null, current: null, application: "configuration_only" });
    expect((await request(undefined, "merchant")).status).toBe(403);
    expect((await request(undefined, "aal1")).status).toBe(403);
    expect((await request(undefined, "reader")).status).toBe(200);
  });
  it("allows operator drafts but denies publishing and reader edits", async () => {
    const body = await command("save_draft", { policy: sample });
    expect((await request(body, "reader")).status).toBe(403);
    expect((await request(body, "operator")).status).toBe(200);
    expect((await request(await command("publish", { effectiveAt: null }), "operator")).status).toBe(403);
    expect(await read()).toMatchObject({ draft: sample, current: null });
  });
  it("publishes an immutable version and persists an audit reason", async () => {
    const response = await request(await command("publish", { effectiveAt: null })); expect(response.status).toBe(200);
    const state = await read(); expect(state.draft).toBeNull(); expect(state.current?.policy).toEqual(sample);
    const events = (await db.query("select * from platform_admin_audit_events where action='ai.experience.publish'")).rows;
    expect(events).toHaveLength(1); expect(events[0]?.reason).toBe("后台规则集成验证");
  });
  it("deduplicates retries and rejects an altered intent without extra history", async () => {
    const body = await command("save_draft", { policy: { ...sample, creation: { daily: 5 } } });
    expect((await request(body)).status).toBe(200); expect(await (await request(body)).json()).toMatchObject({ replayed: true });
    expect((await request({ ...body, reason: "不同的规则验证" })).status).toBe(409);
    expect((await read()).current?.policy.creation.daily).toBe(3);
  });
  it("allows only one of two concurrent edits with the same revision", async () => {
    const body = await command("save_draft", { policy: sample });
    const responses = await Promise.all([request(body), request({ ...body, idempotencyKey: randomUUID() })]);
    expect(responses.map(r => r.status).sort()).toEqual([200, 409]);
  });
  it("rejects malformed and out-of-range configuration transactionally", async () => {
    const before = await read();
    expect((await request(await command("save_draft", { policy: { ...sample, creation: { daily: -1 } } }))).status).toBe(400);
    expect((await read()).revision).toBe(before.revision);
    expect((await request(await command("publish", { effectiveAt: "2000-01-01T00:00:00.000Z" }))).status).toBe(400);
  });
  it("keeps current settings until schedule is due and prevents competing schedules", async () => {
    await request(await command("save_draft", { policy: { ...sample, display: { daily: 9 } } }));
    expect((await request(await command("publish", { effectiveAt: new Date(Date.now() + 3600_000).toISOString() }))).status).toBe(200);
    expect(await read()).toMatchObject({ current: { policy: { display: { daily: 6 } } }, scheduled: { policy: { display: { daily: 9 } } } });
    await request(await command("save_draft", { policy: sample }));
    expect((await request(await command("publish", { effectiveAt: null }))).status).toBe(409);
    expect((await request(await command("cancel_scheduled"))).status).toBe(200);
    expect((await read()).scheduled).toBeNull();
  });
  it("resolves the due version using server time", async () => {
    await request(await command("publish", { effectiveAt: new Date(Date.now() + 3600_000).toISOString() }));
    const scheduled = (await read()).scheduled!;
    await db.query("update ai_experience_policy.releases set effective_at=clock_timestamp() where version=$1", [scheduled.version]);
    expect((await read()).current?.version).toBe(scheduled.version); expect((await read()).scheduled).toBeNull();
  });
  it("restores history to a draft without changing the current version", async () => {
    const before = await read(), original = before.history[before.history.length - 1]!;
    expect((await request(await command("restore", { sourceVersion: original.version }))).status).toBe(200);
    const next = await read(); expect(next.draft).toEqual(original.policy); expect(next.current?.version).toBe(before.current?.version);
    expect((await request(await command("publish", { effectiveAt: null }))).status).toBe(200);
    expect((await read()).current?.restoredFrom).toBe(original.version);
  });
  it("rechecks revoked roles and never changes user generation or credit rows", async () => {
    await db.query("update platform_admin_role_assignments set status='revoked' where user_id=$1", [people.operator.accountId]);
    expect((await request(await command("save_draft", { policy: sample }), "operator")).status).toBe(403);
    expect((await db.query("select count(*)::int n from ai_generation_jobs")).rows[0]?.n).toBe(0);
    expect((await db.query("select count(*)::int n from ai_credit_reservations")).rows[0]?.n).toBe(0);
  });
});
