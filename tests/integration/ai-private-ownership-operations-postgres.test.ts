import "@testing-library/jest-dom/vitest";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { createElement } from "react";
import { render, screen, within, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "../../server/core/database.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { privateStorageCandidateMigrations } from "../fixtures/ai-private-storage-migrations.ts";
import { privateStorageLifecycle } from "../fixtures/ai-private-storage-lifecycle.ts";
import { createPostgresAiGenerationRepository } from "../../server/storage/postgres/ai-generation-repository.ts";
import { createPostgresPrivateOperationsRepository } from "../../server/storage/postgres/ai-private-operations-repository.ts";
import { createPrivateOperationsService } from "../../server/orchestration/ai-private-operations-service.ts";
import { createPrivateOperationsCandidateRoutes } from "../../server/api/routes/ai-private-operations-candidate-routes.ts";
import { createPrivateRecoveryApi } from "../../src/app/features/admin/privateRecoveryApi";
import { PrivateRecoveryPage } from "../../src/app/features/admin/PrivateRecoveryPanel";
import { createPostgresPrivateResultRepository } from "../../server/storage/postgres/ai-private-result-repository.ts";
import { createPostgresPrivateCleanupRepository } from "../../server/storage/postgres/ai-private-cleanup-repository.ts";
import { createPrivateCleanupService } from "../../server/orchestration/ai-private-cleanup-service.ts";

const url = process.env.C_OWNERSHIP_TEST_DATABASE_URL;
describe.skipIf(!url).sequential("C3 administrator ownership diagnostic HTTP and page", () => {
  let database: Database, sample: Awaited<ReturnType<typeof privateStorageLifecycle>>;
  const legacyIds: string[] = [], actorId = randomUUID();
  const admin: IdentityPrincipal = { accountId: actorId, subject: actorId, issuer: "https://synthetic.invalid", role: "admin", assuranceLevel: "aal2", email: null, displayName: "Synthetic admin", avatarUrl: null, authenticationMethods: [] };
  const operations = () => createPrivateOperationsService(createPostgresPrivateOperationsRepository(database), "f".repeat(64));
  const requests: { method: string; path: string; status: number }[] = [];
  const network = globalThis.fetch.bind(globalThis);
  let base = "", transport: ReturnType<typeof vi.spyOn> | undefined;
  const server = createServer((req, res) => {
    res.on("finish", () => requests.push({ method: req.method!, path: req.url!, status: res.statusCode }));
    const route = createPrivateOperationsCandidateRoutes({ operations: operations(),
      authenticate: async () => { if (req.headers.authorization !== `Bearer ${actorId}`) throw Object.assign(Error("unauthorized"), { statusCode: 401 }); return admin; },
      readJsonBody: async () => { throw Error("READ_ONLY_TEST"); },
      send: (response, status, payload) => { response.statusCode = status; response.setHeader("Content-Type", "application/json"); response.end(JSON.stringify(payload)); } });
    void route({ req, res, url: new URL(req.url!, "http://127.0.0.1") }).then(handled => { if (!handled) { res.statusCode = 404; res.end(); } }).catch((cause: unknown) => {
      const error = cause && typeof cause === "object" ? cause : {};
      res.statusCode = "statusCode" in error ? Number(error.statusCode) : 500;
      res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ code: "code" in error ? error.code : "SYNTHETIC_ERROR" }));
    });
  });
  beforeAll(async () => {
    if (!url?.startsWith("postgresql://c_storage:c_synthetic_only@127.0.0.1:56433/")) throw Error("C_OWNERSHIP_ISOLATED_DATABASE_REQUIRED");
    database = createPostgresDatabase({ connectionString: url });
    await applyPostgresMigrations(database, privateStorageCandidateMigrations.filter(m => !m.id.startsWith("0102_")));
    // Explicit synthetic legacy completed-state boundary, before identity migration. No clock/trigger alteration.
    for (let n = 0; n < 26; n++) {
      const id = randomUUID(), user = randomUUID(), key = `ai-private-results/${user}/${id}/${"a".repeat(64)}.png`;
      legacyIds.push(id);
      await database.query("insert into profiles(id,display_name) values($1,'legacy synthetic owner')", [user]);
      await database.query(`insert into ai_generation_jobs(id,user_id,kind,status,provider,model,mode,prompt,input,input_fingerprint,billing_price_version,estimated_credits,
        provider_invoked,attempt_count,max_attempts,image_url,storage_path,retryable,started_at,completed_at)
        values($1,$2,'product','completed','contract','synthetic','live','legacy','{}',repeat('a',64),'synthetic',1,true,1,3,$3,$4,false,now(),now())`,
      [id, user, `/api/ai/private-results/${id}/content`, key]);
      await database.query(`insert into ai_private_results(generation_id,user_id,state,object_key,sha256,byte_length,content_type,expires_at,revoked_at)
        values($1,$2,'revoked',$3,repeat('a',64),1,'image/png',clock_timestamp()-interval '2 hours',clock_timestamp())`, [id, user, key]);
    }

    await applyPostgresMigrations(database, privateStorageCandidateMigrations);
    await createPostgresAiGenerationRepository(database).ensurePrincipal(admin);
    sample = await privateStorageLifecycle(database);
    await sample.expire(); await sample.fresh().scheduler.runOnce();
    await createPostgresPrivateResultRepository(database).revoke(sample.userId, sample.generationId);
    sample.object.calls.length = 0;
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address(); if (!address || typeof address === "string") throw Error("SYNTHETIC_ADDRESS");
    base = `http://127.0.0.1:${address.port}`;
    transport = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const target = new URL(String(input), base);
      if (target.origin !== base || !target.pathname.startsWith("/api/admin/ai-private-recovery")) throw Error("SYNTHETIC_NETWORK_BOUNDARY");
      return network(target, init);
    });
  }, 30000);
  afterAll(async () => { cleanup(); transport?.mockRestore(); await sample?.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await database?.close(); });
  const client = () => createPrivateRecoveryApi({ accessToken: actorId, isCurrent: () => true }, actorId);
  async function evidence() {
    const result: unknown[] = [];
    for (const table of ["ai_generation_jobs", "ai_private_results", "ai_private_publications", "ai_private_cleanup_jobs", "ai_private_recovery_reviews"]) {
      result.push((await database.query(`select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb) as rows from ${table} t`)).rows);
    }
    return result;
  }
  it("shows all 26 submission-less legacy rows across actual HTTP pages without object IO or data mutation", async () => {
    const before = await evidence(), api = client();
    render(createElement(PrivateRecoveryPage, { api }));
    const region = screen.getByRole("region", { name: "存储归属待核对" });
    await waitFor(() => expect(within(region).getAllByRole("listitem")).toHaveLength(20));
    const firstPage = within(region).getAllByRole("listitem").map(li => li.textContent!);
    expect(within(region).getAllByText("缺少 Agent 范围记录（历史任务）")).toHaveLength(20);
    fireEvent.click(within(region).getByRole("button", { name: "归属记录下一页" }));
    await waitFor(() => expect(within(region).getAllByRole("listitem")).toHaveLength(6));
    const visible = [...firstPage, ...within(region).getAllByRole("listitem").map(li => li.textContent!)];
    expect(legacyIds.every(id => visible.filter(text => text.includes(id)).length === 1)).toBe(true);
    expect(within(region).getByRole("button", { name: "归属记录下一页" })).toBeDisabled();
    expect(within(region).queryByRole("textbox")).toBeNull();
    const raw = await network(`${base}/api/admin/ai-private-recovery/ownership-blocks?limit=50`, { headers: { Authorization: `Bearer ${actorId}` } });
    expect(raw.headers.get("cache-control")).toBe("no-store, private");
    const payload = await raw.json();
    expect(payload.items).toHaveLength(26);
    expect(payload.items.every((item: Record<string, unknown>) => Object.keys(item).sort().join(",") === "agentScope,generationId,reason,state")).toBe(true);
    expect(await evidence()).toEqual(before); expect(sample.object.calls).toHaveLength(0);
    expect(requests.every(req => req.method === "GET")).toBe(true);
    cleanup();
  });
  it("rejects database-revoked administrators through HTTP and clears the rendered diagnostic", async () => {
    render(createElement(PrivateRecoveryPage, { api: client() }));
    const region = screen.getByRole("region", { name: "存储归属待核对" });
    await waitFor(() => expect(within(region).getAllByRole("listitem")).toHaveLength(20));
    await database.query("update account_roles set active=false where user_id=$1 and role='admin'", [actorId]);
    const before = await evidence();
    fireEvent.click(within(region).getByRole("button", { name: "重新读取归属首页" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("管理员身份或双重验证已失效"));
    expect(screen.queryByRole("region", { name: "存储归属待核对" })).toBeNull();
    await expect(client().ownershipBlocks(null, new AbortController().signal)).rejects.toMatchObject({ status: 403 });
    expect(await evidence()).toEqual(before); expect(sample.object.calls).toHaveLength(0); cleanup();
  });
  it("does not prevent normal bound-object cleanup after the real grace period", async () => {
    await sample.waitDue("ai_private_cleanup_sources");
    await expect(createPrivateCleanupService(createPostgresPrivateCleanupRepository(database), sample.object.storage).processNext("c3-cleanup", 120)).resolves.toMatchObject({ outcome: "absence_observed" });
    expect(sample.object.calls.filter(c => c.operation === "delete")).toHaveLength(1);
    expect(sample.object.calls.every(c => legacyIds.every(id => !c.request.path.includes(id)))).toBe(true);
  }, 90000);
});
