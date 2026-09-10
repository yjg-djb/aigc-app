// @vitest-environment node
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { createAlipayServerRuntime } from "../../server/candidates/alipay-server-runtime.ts";
import { createAlipayCandidateFixture } from "../fixtures/alipay-candidate.ts";

it("shutdown drains disconnected route work before returning and never closes the host database", async () => {
  let sql = 0, closed = false, stopFinished = false;
  const database: Database = { query: async () => { sql++; throw new Error("Unexpected SQL"); }, run: async () => { sql++; throw new Error("Unexpected transaction"); }, health: async () => { throw new Error("Unexpected health probe"); }, close: async () => { closed = true; } };
  let release!: (error: Error) => void, entered!: () => void;
  const authenticated = new Promise<IdentityPrincipal>((_resolve, reject) => { release = reject; });
  const enteredAuthentication = new Promise<void>(resolve => { entered = resolve; });
  const fixture = createAlipayCandidateFixture();
  const runtime = createAlipayServerRuntime({ database, merchant: fixture.options, workerId: "test-drain", alerts: { deploymentScope: "synthetic", providerCode: "unconfigured" },
    authenticate: async () => { entered(); return authenticated; }, readJsonBody: async () => ({}), send: () => { throw new Error("Unexpected response"); } });
  const request = new IncomingMessage(new Socket()); request.method = "GET";
  const url = new URL("http://localhost/api/orders/98500000-0000-4000-8000-000000000001/payment-intents/by-idempotency/98600000-0000-4000-8000-000000000001/alipay-app-action");
  const result = runtime.dispatch({ req: request, res: new ServerResponse(request), url }).catch(error => error);
  await enteredAuthentication; request.destroy();
  const stopping = runtime.stop().then(() => { stopFinished = true; });
  await Promise.resolve(); expect(stopFinished).toBe(false);
  expect(() => runtime.startWorkers()).toThrowError(expect.objectContaining({ code: "ALIPAY_RUNTIME_START_REJECTED" }));
  release(Object.assign(new Error("Synthetic signed-out user"), { statusCode: 401 }));
  expect(await result).toMatchObject({ statusCode: 401 }); await stopping;
  expect(runtime.snapshot()).toMatchObject({ stopping: true, workerReady: false });
  expect(sql).toBe(0); expect(closed).toBe(false); expect(fixture.calls).toEqual([]);
});
