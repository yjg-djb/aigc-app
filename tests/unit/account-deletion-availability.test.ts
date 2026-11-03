// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createAccountDeletionWorker } from "../../server/orchestration/account-deletion-worker.ts";

function worker(claim: () => Promise<never | { kind: "none" }>) {
  return createAccountDeletionWorker({
    claim: claim as never, erase: async () => { throw Error("UNUSED"); }, defer: async () => {},
    removeIdentity: async () => "absent", issuer: "https://auth.synthetic.invalid/realms/consumer", report: () => {}, intervalMs: 60_000,
  });
}

describe("account deletion availability", () => {
  it("is offered only while the executor runs and its last pass did not fail", async () => {
    const idle = worker(async () => ({ kind: "none" }));
    expect(idle.available()).toBe(false);
    idle.start();
    expect(idle.available()).toBe(true);
    await idle.stop();
    expect(idle.available()).toBe(false);

    const broken = worker(async () => { throw Error("DATABASE_DOWN"); });
    broken.start();
    await broken.stop();  // Waits for the failed first pass.
    expect(broken.snapshot().lastResult).toBe("failed");
    expect(broken.available()).toBe(false);
  });
});
