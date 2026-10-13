import { afterEach, describe, expect, it, vi } from "vitest";
import { createMobileAfterSaleApplication } from "../../apps/mobile/src/shared/afterSales/afterSalesRepository.ts";
import { createMobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { createConsumerAfterSaleClient } from "../../src/app/features/after-sales/consumerClient";
import { createAfterSaleApplicationController } from "../../clients/after-sales/controller.ts";
import { setApiAccessTokenProvider, setApiSessionRecoveryProvider } from "../../src/app/services/httpClient";
import { deferred, eligibility, fulfillmentId, id, input, key, orderId, request } from "../fixtures/after-sale-client.ts";

const binding = "synthetic-after-sale-session-a";
function fixture(kind: "mobile" | "web") {
  let current = true, loseReceipt = false, invalidatedOnRead = false, rejectWrite = false;
  const calls: { path: string; method: string; key: string | null; authorization: string | null; body: string | null }[] = [];
  const fetcher: typeof fetch = async (url, init) => {
    const path = new URL(String(url), "https://example.test").pathname, headers = new Headers(init?.headers), method = init?.method ?? "GET";
    calls.push({ path, method, key: headers.get("Idempotency-Key"), authorization: headers.get("Authorization"), body: typeof init?.body === "string" ? init.body : null });
    if (invalidatedOnRead) current = false;
    if (method === "POST" && loseReceipt) { loseReceipt = false; throw new TypeError("Synthetic lost receipt"); }
    if (method === "POST" && rejectWrite) return new Response(JSON.stringify({ code: "UNAUTHORIZED", message: "Synthetic expired session" }), { status: 401 });
    return new Response(JSON.stringify(method === "POST" || !path.endsWith("refund-eligibility") ? request : eligibility), { status: method === "POST" ? 201 : 200,
      headers: { "content-type": "application/json", "X-Idempotency-Key": headers.get("Idempotency-Key") ?? key, "X-Idempotency-Replayed": "false" } });
  };
  const recovery = vi.fn(async () => ({ accessToken: "synthetic-token", sessionBinding: binding }));
  const webRecovery = vi.fn(async () => "synthetic-token-new");
  const sessions = { readAccessSession: vi.fn(async () => ({ accessToken: "synthetic-token", sessionBinding: binding })), recoverAccessSession: recovery };
  const mobile = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://example.test", timeoutMs: 1000 }, metadata: { platform: "ios", version: "test" }, sessionProvider: sessions, fetchImplementation: fetcher });
  if (kind === "web") { setApiAccessTokenProvider(() => "synthetic-token"); setApiSessionRecoveryProvider(webRecovery); vi.stubGlobal("fetch", fetcher); }
  const controller = kind === "mobile" ? createMobileAfterSaleApplication(mobile, orderId, binding, () => current ? binding : null)
    : createAfterSaleApplicationController(createConsumerAfterSaleClient(orderId, () => current), { isCurrent: () => current, createKey: () => key });
  return { controller, calls, sessions, webRecovery, rejectWrite: () => { rejectWrite = true; }, lose: () => { loseReceipt = true; }, leave: () => { current = false; }, leaveOnRead: () => { invalidatedOnRead = true; } };
}
afterEach(() => { vi.unstubAllGlobals(); setApiAccessTokenProvider(null); setApiSessionRecoveryProvider(null); });
describe.each(["mobile", "web"] as const)("%s real typed transport", kind => {
  it.each(["withdraw", "escalate"] as const)("sends %s as structured input and reads authority before returning", async action => {
    const s = fixture(kind), actionInput = { action, note: "Synthetic action note" };
    await expect(s.controller.act(id, actionInput)).resolves.toEqual(request);
    expect(s.calls.map(c => c.method)).toEqual(["POST", "GET"]);
    const write = s.calls[0]!;
    expect(write.path).toBe('/api/after-sales/' + id + '/actions');
    expect(JSON.parse(write.body!)).toMatchObject({ ...actionInput, idempotency_key: write.key });
    expect(s.calls.at(-1)?.path).toBe('/api/after-sales/' + id);
  });
  it("retains the action and its key after a lost write without automatic replay", async () => {
    const s = fixture(kind), actionInput = { action: "withdraw" as const, note: "Synthetic withdrawal" };
    s.lose(); await expect(s.controller.act(id, actionInput)).rejects.toThrow();
    expect(s.calls).toHaveLength(1);
    await expect(s.controller.act(id, actionInput)).resolves.toEqual(request);
    const writes = s.calls.filter(c => c.method === "POST");
    expect(writes).toHaveLength(2); expect(writes[0]).toEqual(writes[1]);
    expect(s.sessions.recoverAccessSession).not.toHaveBeenCalled(); expect(s.webRecovery).not.toHaveBeenCalled();
  });
  it("reads only on explicit request and sends one amount-free POST with a matching receipt/read", async () => {
    const s = fixture(kind); expect(s.calls).toEqual([]);
    await expect(s.controller.readEligibility(fulfillmentId)).resolves.toEqual(eligibility); expect(s.calls.map(c => c.method)).toEqual(["GET"]);
    await expect(s.controller.submit(input)).resolves.toEqual(request);
    expect(s.calls.map(c => c.method)).toEqual(["GET", "GET", "POST", "GET"]);
    expect(s.calls.every(c => c.authorization === "Bearer synthetic-token")).toBe(true);
    const write = s.calls.find(c => c.method === "POST")!, body = JSON.parse(write.body!);
    expect(body.idempotency_key).toBe(write.key); expect(body.fulfillmentId).toBe(fulfillmentId); expect(body).not.toHaveProperty("requested_amount");
    expect(s.calls.at(-1)?.path).toBe(`/api/after-sales/${id}`);
  });
  it("does not automatically replay a lost write; explicit retry reuses its key", async () => {
    const s = fixture(kind); s.lose(); await expect(s.controller.submit(input)).rejects.toThrow();
    expect(s.calls.filter(c => c.method === "POST")).toHaveLength(1); await s.controller.submit(input);
    const writes = s.calls.filter(c => c.method === "POST"); expect(writes).toHaveLength(2); expect(writes[0]).toEqual(writes[1]); expect(s.sessions.recoverAccessSession).not.toHaveBeenCalled();
  });
  it("never automatically repeats a POST rejected by authentication", async () => {
    const s = fixture(kind); s.rejectWrite(); await expect(s.controller.submit(input)).rejects.toThrow();
    expect(s.calls.map(c => c.method)).toEqual(["GET", "POST"]);
    expect(s.sessions.recoverAccessSession).not.toHaveBeenCalled(); expect(s.webRecovery).not.toHaveBeenCalled();
  });
  it("an explicit eligibility refresh never recovers a pending write", async () => {
    const s = fixture(kind); s.lose(); await expect(s.controller.submit(input)).rejects.toThrow();
    await s.controller.readEligibility(fulfillmentId); expect(s.calls.map(c => c.method)).toEqual(["GET", "POST", "GET"]);
  });
  it("discards a late read and never sends a write after scope change", async () => {
    const s = fixture(kind); s.leaveOnRead(); await expect(s.controller.submit(input)).rejects.toThrow(); expect(s.calls.map(c => c.method)).toEqual(["GET"]);
    await expect(s.controller.submit(input)).rejects.toThrow(); expect(s.calls).toHaveLength(1);
  });
  it("does not send after token acquisition completes in another session", async () => {
    const s = fixture(kind), token = deferred<string>();
    if (kind === "web") setApiAccessTokenProvider(() => token.promise);
    else s.sessions.readAccessSession.mockImplementation(async () => ({ accessToken: await token.promise, sessionBinding: binding }));
    const pending = s.controller.submit(input); s.leave(); token.resolve("synthetic-token");
    await expect(pending).rejects.toThrow(); expect(s.calls).toEqual([]);
  });
});
