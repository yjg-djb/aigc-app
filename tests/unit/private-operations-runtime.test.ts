// @vitest-environment node
import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { expect, it, vi } from "vitest";
import type { Database } from "../../server/core/database.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { createPrivateOperationsRuntime, privateOperationsRuntimeMigrations } from "../../server/candidates/private-operations-runtime.ts";

function setup() {
  const database: Database = { query: vi.fn<Database["query"]>().mockResolvedValue({ rows: privateOperationsRuntimeMigrations.map(({ id, checksum }) => ({ id, checksum })), rowCount: privateOperationsRuntimeMigrations.length }) as Database["query"], run: vi.fn<Database["run"]>() as Database["run"], health: vi.fn<Database["health"]>(), close: vi.fn<Database["close"]>() };
  const authenticate = vi.fn(async (): Promise<IdentityPrincipal> => { throw Object.assign(Error("unauthenticated"), { statusCode: 401 }); });
  return { database, submissionScope: "a".repeat(64), authenticate, readJsonBody: vi.fn(async () => ({})), send: vi.fn() };
}
it("exports the exact immutable candidate installation input without applying it", async () => {
  const s = setup(), runtime = await createPrivateOperationsRuntime(s);
  expect(Object.isFrozen(privateOperationsRuntimeMigrations)).toBe(true); expect(Object.isFrozen(runtime)).toBe(true);
  expect(privateOperationsRuntimeMigrations.map(m => m.id).slice(-3)).toEqual(["0100_ai_private_recovery_candidate", "0101_ai_private_operations_candidate", "0102_ai_private_storage_identity_candidate"]);
  expect(privateOperationsRuntimeMigrations).toHaveLength(102);
  expect(Object.keys(runtime)).toEqual(["handle"]); expect(s.database.query).toHaveBeenCalledTimes(1);
  expect(vi.mocked(s.database.query).mock.calls[0]![0]).toMatch(/^select /u); expect(s.database.run).not.toHaveBeenCalled(); expect(s.database.close).not.toHaveBeenCalled(); expect(s.authenticate).not.toHaveBeenCalled();
});
it.each(["missing", "checksum", "unreachable"])("fails closed at startup when schema is %s", async kind => {
  const s = setup();
  if (kind === "unreachable") vi.mocked(s.database.query).mockRejectedValue(Error("connection unavailable"));
  else vi.mocked(s.database.query).mockResolvedValue({ rows: privateOperationsRuntimeMigrations.slice(0, kind === "missing" ? -1 : undefined).map(({ id, checksum }) => ({ id, checksum: kind === "checksum" ? "b".repeat(64) : checksum })), rowCount: 101 });
  await expect(createPrivateOperationsRuntime(s)).rejects.toMatchObject({ code: "AI_PRIVATE_OPERATIONS_RUNTIME_SCHEMA_REQUIRED", statusCode: 503 });
  expect(s.database.run).not.toHaveBeenCalled(); expect(s.authenticate).not.toHaveBeenCalled();
});
it("requires an explicit original scope and does not use environment defaults", async () => {
  const s = setup(); await expect(createPrivateOperationsRuntime({ ...s, submissionScope: "" })).rejects.toThrow(); expect(s.database.query).not.toHaveBeenCalled();
});
it("dispatches only candidate paths and never supplies a default principal", async () => {
  const s = setup(), runtime = await createPrivateOperationsRuntime(s);
  const req = { method: "GET", headers: { authorization: "Bearer synthetic-unit-input" } } as IncomingMessage, res = { setHeader: vi.fn() } as unknown as ServerResponse;
  expect(await runtime.handle({ req, res, url: new URL("https://synthetic.invalid/api/health") })).toBe(false);
  expect(s.authenticate).not.toHaveBeenCalled();
  await expect(runtime.handle({ req, res, url: new URL("https://synthetic.invalid/api/admin/ai-private-recovery/ownership-blocks") })).rejects.toMatchObject({ statusCode: 401 });
  expect(s.authenticate).toHaveBeenCalledWith(req); expect(s.database.run).not.toHaveBeenCalled(); expect(s.readJsonBody).not.toHaveBeenCalled();
});
it("keeps AAL2 verification on the composed route", async () => {
  const s = setup(), id = randomUUID(); s.authenticate.mockResolvedValue({ accountId: id, subject: id, issuer: "synthetic", role: "admin", assuranceLevel: "aal1", displayName: "test", email: null, avatarUrl: null, authenticationMethods: [] });
  const runtime = await createPrivateOperationsRuntime(s);
  await expect(runtime.handle({ req: { method: "GET", headers: { authorization: "Bearer synthetic-unit-input" } } as IncomingMessage, res: { setHeader: vi.fn() } as unknown as ServerResponse, url: new URL("https://synthetic.invalid/api/admin/ai-private-recovery") })).rejects.toMatchObject({ statusCode: 403 });
  expect(s.database.run).not.toHaveBeenCalled();
});

it("rejects an absent token before the host can use its local-demo fallback", async () => {
  const s = setup(), runtime = await createPrivateOperationsRuntime(s);
  await expect(runtime.handle({ req: { method: "GET", headers: {} } as IncomingMessage, res: { setHeader: vi.fn() } as unknown as ServerResponse,
    url: new URL("https://synthetic.invalid/api/admin/ai-private-recovery/ownership-blocks") })).rejects.toMatchObject({ statusCode: 401 });
  expect(s.authenticate).not.toHaveBeenCalled(); expect(s.database.run).not.toHaveBeenCalled();
});
