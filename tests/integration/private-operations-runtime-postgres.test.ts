import "@testing-library/jest-dom/vitest";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createElement } from "react";
import { render, screen, within, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { createPrivateOperationsRuntime, privateOperationsRuntimeMigrations } from "../../server/candidates/private-operations-runtime.ts";
import { seedLegacyPrivateOwnershipForRuntimeRehearsal } from "../fixtures/private-operations-runtime-seed.ts";
import { privateStorageLifecycle } from "../fixtures/ai-private-storage-lifecycle.ts";
import { createPostgresAiGenerationRepository } from "../../server/storage/postgres/ai-generation-repository.ts";
import { createJwtIdentityProvider } from "../../server/engines/identity-provider.ts";
import { createPrivateRecoveryApi } from "../../src/app/features/admin/privateRecoveryApi";
import { PrivateRecoveryPage } from "../../src/app/features/admin/PrivateRecoveryPanel";

const url = process.env.C_RUNTIME_TEST_DATABASE_URL;
describe.skipIf(!url).sequential("C4 explicit private operations runtime", () => {
  let database: Database, sample: Awaited<ReturnType<typeof privateStorageLifecycle>>, legacyIds: readonly string[];
  let runtime: Awaited<ReturnType<typeof createPrivateOperationsRuntime>>, base = "", transport: ReturnType<typeof vi.spyOn> | undefined;
  const actorId = randomUUID(), issuer = "https://c4-identity.synthetic.invalid", audience = "c4-synthetic-candidate";
  // Ephemeral process-only signing material; exercises the real verifier, not a Keycloak/MFA acceptance claim.
  const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const provider = createJwtIdentityProvider({ issuer, audience, clockToleranceSeconds: 0,
    fetch: async () => new Response(JSON.stringify({ keys: [{ ...keys.publicKey.export({ format: "jwk" }), kid: "c4-process-key", alg: "RS256", use: "sig" }] })) });
  function token(overrides: Record<string, unknown> = {}) {
    const now = Math.floor(Date.now() / 1000);
    const encoded = [Buffer.from(JSON.stringify({ alg: "RS256", kid: "c4-process-key" })).toString("base64url"),
      Buffer.from(JSON.stringify({ sub: actorId, iss: issuer, aud: audience, exp: now + 300, iat: now, aal: "aal2", realm_access: { roles: ["admin"] }, ...overrides })).toString("base64url")].join(".");
    return `${encoded}.${sign("RSA-SHA256", Buffer.from(encoded), keys.privateKey).toString("base64url")}`;
  }
  const network = globalThis.fetch.bind(globalThis);
  const send = (res: ServerResponse, status: number, payload: unknown) => { res.statusCode = status; res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(payload)); };
  const dependencies = () => ({ database, submissionScope: sample.artifact.scopeHash,
    authenticate: (req: IncomingMessage) => provider.authenticate(req.headers.authorization),
    readJsonBody: async (req: IncomingMessage): Promise<unknown> => { let body = ""; for await (const chunk of req) { body += String(chunk); if (body.length > 4096) throw Error("SYNTHETIC_BODY_LIMIT"); } return JSON.parse(body); }, send });
  const server = createServer((req, res) => {
    void runtime.handle({ req, res, url: new URL(req.url!, "http://127.0.0.1") }).then(handled => { if (!handled) { res.statusCode = 404; res.end(); } }).catch((cause: unknown) => {
      const error = cause && typeof cause === "object" ? cause : {};
      send(res, "statusCode" in error ? Number(error.statusCode) : 500, { code: "code" in error ? error.code : "SYNTHETIC_ERROR" });
    });
  });
  beforeAll(async () => {
    if (!url?.startsWith("postgresql://c_storage:c_synthetic_only@127.0.0.1:56434/")) throw Error("C_RUNTIME_ISOLATED_DATABASE_REQUIRED");
    const parsed = new URL(url); if (parsed.search || parsed.hash || !/^\/c4_runtime(?:_[a-z0-9]+)?$/u.test(parsed.pathname)) throw Error("C_RUNTIME_ISOLATED_DATABASE_REQUIRED");
    database = createPostgresDatabase({ connectionString: url });
    await applyPostgresMigrations(database, privateOperationsRuntimeMigrations.filter(m => !m.id.startsWith("0102_")));
    legacyIds = await seedLegacyPrivateOwnershipForRuntimeRehearsal(database);
    sample = await privateStorageLifecycle(database);
    // Explicit one-time synthetic account admission; the runtime authentication callback never provisions roles.
    await createPostgresAiGenerationRepository(database).ensurePrincipal(await provider.authenticate(`Bearer ${token()}`));
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address(); if (!address || typeof address === "string") throw Error("SYNTHETIC_ADDRESS");
    base = `http://127.0.0.1:${address.port}`;
    transport = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const target = new URL(String(input), base); if (target.origin !== base || !target.pathname.startsWith("/api/admin/ai-private-recovery")) throw Error("SYNTHETIC_NETWORK_BOUNDARY");
      return network(target, init);
    });
  }, 30000);
  afterAll(async () => { cleanup(); transport?.mockRestore(); await sample?.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await database?.close(); });
  const client = () => createPrivateRecoveryApi({ accessToken: token(), isCurrent: () => true }, actorId);
  it("refuses actual PG missing migration without installing anything", async () => {
    await expect(createPrivateOperationsRuntime(dependencies())).rejects.toMatchObject({ code: "AI_PRIVATE_OPERATIONS_RUNTIME_SCHEMA_REQUIRED" });
    expect((await database.query("select id from app_schema_migrations where id like '0102_%'")).rows).toHaveLength(0);
  });
  it("refuses an actual stored checksum mismatch and starts only after the exact manifest matches", async () => {
    await applyPostgresMigrations(database, privateOperationsRuntimeMigrations);
    const last = privateOperationsRuntimeMigrations.at(-1)!;
    await database.query("update app_schema_migrations set checksum=$2 where id=$1", [last.id, "0".repeat(64)]);
    try { await expect(createPrivateOperationsRuntime(dependencies())).rejects.toMatchObject({ code: "AI_PRIVATE_OPERATIONS_RUNTIME_SCHEMA_REQUIRED" }); }
    finally { await database.query("update app_schema_migrations set checksum=$2 where id=$1", [last.id, last.checksum]); }
    runtime = await createPrivateOperationsRuntime(dependencies());
    await expect(seedLegacyPrivateOwnershipForRuntimeRehearsal(database)).rejects.toThrow("PRIVATE_OPERATIONS_REHEARSAL_PRE_0102_REQUIRED");
  });
  it("serves the existing page's legacy pagination and durable review records through the assembled runtime", async () => {
    const api = client(), detail = await api.read(sample.generationId, new AbortController().signal), note = "合成候选核对记录，等待真实环境验证";
    await api.review({ generationId: sample.generationId, key: randomUUID(), revision: detail.revision, note }, new AbortController().signal);
    render(createElement(PrivateRecoveryPage, { api }));
    const ownership = screen.getByRole("region", { name: "存储归属待核对" });
    await waitFor(() => expect(within(ownership).getAllByRole("listitem")).toHaveLength(20));
    const seen = within(ownership).getAllByRole("listitem").map(li => li.textContent!);
    fireEvent.click(within(ownership).getByRole("button", { name: "归属记录下一页" }));
    await waitFor(() => expect(within(ownership).getAllByRole("listitem")).toHaveLength(6));
    seen.push(...within(ownership).getAllByRole("listitem").map(li => li.textContent!));
    expect(legacyIds.every(id => seen.filter(text => text.includes(id)).length === 1)).toBe(true);
    fireEvent.click(await screen.findByRole("button", { name: `查看任务 ${sample.generationId}` }));
    await waitFor(() => expect(screen.getByText(note)).toBeInTheDocument());
    expect(sample.object.calls).toHaveLength(0);
    expect((await database.query("select generation_id from ai_private_results where generation_id=any($1::uuid[]) and storage_identity is null", [legacyIds])).rows).toHaveLength(26);
    cleanup();
  });
  it("refuses tokenless HTTP before host authentication fallback", async () => {
    const response = await network(`${base}/api/admin/ai-private-recovery/ownership-blocks`);
    expect(response.status).toBe(401); await response.body?.cancel(); expect(sample.object.calls).toHaveLength(0);
  });
  it.each([
    { name: "expired", claims: { exp: 1 }, status: 401 },
    { name: "wrong audience", claims: { aud: "another-candidate" }, status: 401 },
    { name: "wrong issuer", claims: { iss: "https://another.invalid" }, status: 401 },
    { name: "password-only assurance", claims: { aal: "aal1", amr: ["pwd"] }, status: 403 },
  ])("rejects $name at the injected real JWT verifier/route boundary", async ({ claims, status }) => {
    const response = await network(`${base}/api/admin/ai-private-recovery/ownership-blocks`, { headers: { Authorization: `Bearer ${token(claims)}` } });
    expect(response.status).toBe(status); await response.body?.cancel(); expect(sample.object.calls).toHaveLength(0);
  });
  it("honors DB role revocation even when the signed administrator token remains valid", async () => {
    const api = client(); await database.query("update account_roles set active=false where user_id=$1 and role='admin'", [actorId]);
    await expect(api.ownershipBlocks(null, new AbortController().signal)).rejects.toMatchObject({ status: 403 });
    await expect(api.read(sample.generationId, new AbortController().signal)).rejects.toMatchObject({ status: 403 });
    expect((await database.query("select active from account_roles where user_id=$1 and role='admin'", [actorId])).rows[0]?.active).toBe(false);
    expect((await database.query("select id from ai_private_recovery_reviews where actor_id=$1", [actorId])).rows).toHaveLength(1);
    expect(sample.object.calls).toHaveLength(0);
  });
});
