import { describe, expect, it, vi } from "vitest";
import { createKeycloakAccountEraser } from "../../server/integrations/keycloak-account-erasure.ts";
import { createAccountErasureWorker } from "../../server/orchestration/account-erasure-worker.ts";
import { AccountErasureError, type AccountErasureClaim, type AccountErasureStep, type AccountErasurePhaseOutcome } from "../../server/context/account-erasure.ts";

const subject = "a1000000-0000-4000-8000-000000000001";
const identity = { subject, issuer: "https://identity.example.test/realms/ido-consumer" };
const config = { baseUrl: "https://identity.example.test", realm: "ido-consumer", clientId: "erasure-service", clientSecret: "disposable-test-secret" };
const signal = () => new AbortController().signal;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function remote(options: { afterDelete?: "present" | "absent"; fail?: string; mismatch?: boolean; absent?: boolean; stayEnabled?: boolean } = {}) {
  let deleted = !!options.absent, enabled = true;
  const calls: string[] = [];
  const transport: typeof fetch = async (input, init) => {
    const url = String(input), method = init?.method ?? "GET";
    expect(init?.redirect).toBe("error"); expect(init?.credentials).toBe("omit");
    if (url.endsWith("/token")) return json({ access_token: "test-service-token" });
    expect(url).toMatch(new RegExp(`/users/${subject}(/logout)?$`));
    calls.push(method + (url.endsWith("/logout") ? " logout" : " user"));
    if (method === options.fail) return json({ details: "private-phone-secret-provider-body" }, 503);
    if (method === "GET") return deleted ? new Response(null, { status: 404 }) : json({ id: options.mismatch ? "different-user" : subject, enabled });
    if (method === "PUT" && !options.stayEnabled) enabled = false;
    if (method === "DELETE" && options.afterDelete !== "present") deleted = true;
    return new Response(null, { status: 204 });
  };
  return { calls, transport };
}

describe("identity erasure safety", () => {
  it("disables, verifies, logs out, deletes the exact subject and observes absence", async () => {
    const fixture = remote();
    await expect(createKeycloakAccountEraser({ ...config, transport: fixture.transport }).erase(identity, signal())).resolves.toEqual({ outcome: "absence_observed" });
    expect(fixture.calls).toEqual(["GET user", "PUT user", "GET user", "POST logout", "DELETE user", "GET user"]);
  });
  it("reconciles an already deleted subject without looking up its reassigned phone", async () => {
    const fixture = remote({ absent: true });
    await createKeycloakAccountEraser({ ...config, transport: fixture.transport }).erase(identity, signal());
    expect(fixture.calls).toEqual(["GET user"]);
  });
  it.each(["https://identity.example.test/realms/ido-store", "https://foreign.test/realms/ido-consumer"])("rejects a foreign issuer before IO: %s", async issuer => {
    const transport = vi.fn();
    await expect(createKeycloakAccountEraser({ ...config, transport }).erase({ ...identity, issuer }, signal())).rejects.toMatchObject({ code: "ACCOUNT_ERASURE_IDENTITY_BINDING_INVALID" });
    expect(transport).not.toHaveBeenCalled();
  });
  it.each(["master", "ido-store", "IDO-PLATFORM"])("forbids privileged realm %s", realm => {
    expect(() => createKeycloakAccountEraser({ ...config, realm })).toThrow();
  });
  it.each([
    [{ mismatch: true }, "BINDING_INVALID"],
    [{ stayEnabled: true }, "DISABLE_UNCONFIRMED"],
    [{ afterDelete: "present" as const }, "STILL_PRESENT"],
    [{ fail: "DELETE" }, "WRITE_UNCONFIRMED"],
    [{ fail: "GET" }, "READ_UNCONFIRMED"],
  ])("does not call a provider acknowledgement deletion success: %j", async (options, code) => {
    const fixture = remote(options);
    await expect(createKeycloakAccountEraser({ ...config, transport: fixture.transport }).erase(identity, signal())).rejects.toMatchObject({ code: `ACCOUNT_ERASURE_IDENTITY_${code}` });
  });
  it("sanitizes network errors and does not replay a destructive request", async () => {
    const transport = vi.fn<typeof fetch>().mockRejectedValue(new Error("token-and-phone-secret"));
    await expect(createKeycloakAccountEraser({ ...config, transport }).erase(identity, signal())).rejects.toMatchObject({ message: "ACCOUNT_ERASURE_IDENTITY_UNCONFIRMED" });
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it("accepts no success after the caller aborts", async () => {
    const controller = new AbortController(); controller.abort();
    const fixture = remote();
    await expect(createKeycloakAccountEraser({ ...config, transport: fixture.transport }).erase(identity, controller.signal)).rejects.toMatchObject({ code: "ACCOUNT_ERASURE_IDENTITY_ABORTED" });
    expect(fixture.calls).toEqual([]);
  });
});

describe("erasure workflow failure boundaries", () => {
  function setup(step: AccountErasureStep) {
    const claim: AccountErasureClaim = { requestId: crypto.randomUUID(), userId: crypto.randomUUID(), token: crypto.randomUUID(), identity, nextStep: step };
    const repository = { claim: vi.fn(async () => claim), assertClaim: vi.fn(async () => {}), advance: vi.fn(async () => {}), defer: vi.fn(async () => {}), fail: vi.fn(async () => {}) };
    const data = { preflight: vi.fn(async (): Promise<void | Extract<AccountErasurePhaseOutcome,{outcome:"pending"}>> => {}), erasePrivateData: vi.fn(async (): Promise<AccountErasurePhaseOutcome> => ({ outcome: "complete" })), eraseDatabase: vi.fn(async (): Promise<AccountErasurePhaseOutcome> => ({ outcome: "complete" })) };
    const eraser = { erase: vi.fn(async () => ({ outcome: "absence_observed" as const })) };
    const journal = { accept: vi.fn(async () => {}), complete: vi.fn(async () => {}) };
    return { claim, repository, data, eraser, journal, worker: createAccountErasureWorker({ repository, data, identity: eraser, journal }) };
  }
  it.each(["private_data", "identity", "database"] as const)("advances only the current verified phase: %s", async step => {
    const fixture = setup(step);
    expect(await fixture.worker.runOnce(signal())).toEqual({ status: "step_completed", step });
    expect(fixture.repository.advance).toHaveBeenCalledOnce();
    expect(fixture.data.erasePrivateData).toHaveBeenCalledTimes(step === "private_data" ? 1 : 0);
    expect(fixture.eraser.erase).toHaveBeenCalledTimes(step === "identity" ? 1 : 0);
    expect(fixture.data.eraseDatabase).toHaveBeenCalledTimes(step === "database" ? 1 : 0);
  });
  it("cannot begin deletion without a durable independent acceptance record", async () => {
    const f=setup("private_data");f.journal.accept.mockRejectedValue(new AccountErasureError("ACCOUNT_ERASURE_JOURNAL_RECORD_UNREADABLE"));
    expect(await f.worker.runOnce(signal())).toMatchObject({status:"attention_required",code:"ACCOUNT_ERASURE_JOURNAL_RECORD_UNREADABLE"});
    expect(f.data.preflight).not.toHaveBeenCalled();expect(f.data.erasePrivateData).not.toHaveBeenCalled();expect(f.repository.advance).not.toHaveBeenCalled();
  });
  it("seals completion only after the final tombstone transaction has returned", async () => {
    const f=setup("database"),order:string[]=[];
    f.repository.advance.mockImplementation(async()=>{order.push("committed");});f.journal.complete.mockImplementation(async()=>{order.push("sealed");});
    await f.worker.runOnce(signal());expect(order).toEqual(["committed","sealed"]);
    expect(f.journal.accept).toHaveBeenCalledWith({requestId:f.claim.requestId,userId:f.claim.userId,identity:f.claim.identity});
  });
  it("never calls a completed account failed if the independent seal needs reconciliation", async () => {
    const f=setup("database");f.journal.complete.mockRejectedValue(new Error("synthetic disk full"));
    expect(await f.worker.runOnce(signal())).toEqual({status:"completion_record_pending",step:"database",code:"ACCOUNT_ERASURE_JOURNAL_SEAL_UNCONFIRMED"});
    expect(f.repository.advance).toHaveBeenCalledOnce();expect(f.repository.fail).not.toHaveBeenCalled();
  });
  it("a stale failure receipt is sanitized and never exposes a database response", async () => {
    const f=setup("private_data");f.data.preflight.mockRejectedValue(new Error("synthetic private value"));f.repository.fail.mockRejectedValue(new Error("SQL private value"));
    expect(await f.worker.runOnce(signal())).toEqual({status:"attention_required",step:"private_data",code:"ACCOUNT_ERASURE_CLAIM_UNCONFIRMED"});
    expect(f.repository.advance).not.toHaveBeenCalled();
  });
  it("unknown coverage blocks all deletion and never completes the request", async () => {
    const fixture = setup("private_data");
    fixture.data.preflight.mockRejectedValue(new AccountErasureError("ACCOUNT_ERASURE_SCOPE_UNREVIEWED"));
    expect(await fixture.worker.runOnce(signal())).toMatchObject({ status: "attention_required", code: "ACCOUNT_ERASURE_SCOPE_UNREVIEWED" });
    expect(fixture.data.erasePrivateData).not.toHaveBeenCalled(); expect(fixture.repository.advance).not.toHaveBeenCalled();
  });
  it("provider failure cannot complete or automatically restart the account", async () => {
    const fixture = setup("identity"); fixture.eraser.erase.mockRejectedValue(new Error("raw-sensitive-body"));
    expect(await fixture.worker.runOnce(signal())).toEqual({ status: "attention_required", step: "identity", code: "ACCOUNT_ERASURE_STEP_UNCONFIRMED" });
    expect(fixture.repository.advance).not.toHaveBeenCalled();
    expect(fixture.repository.fail).toHaveBeenCalledWith(fixture.claim, "ACCOUNT_ERASURE_STEP_UNCONFIRMED");
  });
  it("a stale lease prevents all external deletion", async () => {
    const fixture = setup("identity"); fixture.repository.assertClaim.mockRejectedValue(new AccountErasureError("ACCOUNT_ERASURE_CLAIM_INVALID"));
    await fixture.worker.runOnce(signal()); expect(fixture.eraser.erase).not.toHaveBeenCalled(); expect(fixture.repository.advance).not.toHaveBeenCalled();
  });
  it("does not expose a database error during claim or begin deletion", async () => {
    const fixture = setup("identity"); fixture.repository.claim.mockRejectedValue(new Error("SQL containing private-email-and-token"));
    expect(await fixture.worker.runOnce(signal())).toEqual({ status: "attention_required", step: "prepare", code: "ACCOUNT_ERASURE_STEP_UNCONFIRMED" });
    expect(fixture.eraser.erase).not.toHaveBeenCalled(); expect(fixture.repository.fail).not.toHaveBeenCalled();
  });
  it("keeps an unfinished deletion in its current phase until the next check", async () => {
    const fixture = setup("private_data"), nextCheckAt = new Date(Date.now()+300_000).toISOString();
    fixture.data.erasePrivateData.mockResolvedValue({ outcome: "pending", nextCheckAt });
    expect(await fixture.worker.runOnce(signal())).toEqual({ status: "step_pending", step: "private_data", nextCheckAt });
    expect(fixture.repository.defer).toHaveBeenCalledWith(fixture.claim, nextCheckAt);
    expect(fixture.repository.advance).not.toHaveBeenCalled(); expect(fixture.repository.fail).not.toHaveBeenCalled();
  });
  it("does not treat an adapter's missing result as completed erasure", async () => {
    const fixture = setup("database"); Object.assign(fixture.data, { eraseDatabase: async () => undefined });
    expect(await fixture.worker.runOnce(signal())).toMatchObject({ status: "attention_required", code: "ACCOUNT_ERASURE_PHASE_UNCONFIRMED" });
    expect(fixture.repository.advance).not.toHaveBeenCalled();
  });
  it("defers metadata preparation without starting identity, files or database deletion", async () => {
    const f=setup("private_data"),nextCheckAt=new Date(Date.now()+10000).toISOString();
    f.data.preflight.mockResolvedValue({outcome:"pending",nextCheckAt});
    expect(await f.worker.runOnce(signal())).toEqual({status:"step_pending",step:"private_data",nextCheckAt});
    expect(f.repository.defer).toHaveBeenCalledWith(f.claim,nextCheckAt);
    expect(f.data.erasePrivateData).not.toHaveBeenCalled();expect(f.eraser.erase).not.toHaveBeenCalled();expect(f.repository.advance).not.toHaveBeenCalled();expect(f.repository.fail).not.toHaveBeenCalled();
  });
  it.each(["invalid",new Date(0).toISOString(),new Date(Date.now()+2*86400000).toISOString()])("refuses an invalid preparation deadline %s",async nextCheckAt=>{
    const f=setup("private_data");f.data.preflight.mockResolvedValue({outcome:"pending",nextCheckAt});
    expect(await f.worker.runOnce(signal())).toMatchObject({status:"attention_required",code:"ACCOUNT_ERASURE_NEXT_CHECK_INVALID"});
    expect(f.repository.defer).not.toHaveBeenCalled();expect(f.data.erasePrivateData).not.toHaveBeenCalled();
  });

});
