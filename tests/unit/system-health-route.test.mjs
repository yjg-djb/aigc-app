import { describe, expect, it, vi } from "vitest";

import { createSystemRoutes } from "../../server/api/routes/system-routes.mjs";

function responseRecorder() {
  let body = "";
  let status = 0;
  return {
    response: {
      traceId: "health-trace",
      writeHead(nextStatus) { status = nextStatus; },
      end(value) { body = value; },
    },
    result() { return { status,body:JSON.parse(body) }; },
  };
}

describe("system health route", () => {
  it("resolves a fresh asynchronous health snapshot", async () => {
    const health = vi.fn(async () => ({
      ok: true,
      postgres: { configured:true,reachable:true,database:"aigc_app_test",latencyMs:1 },
    }));
    const route = createSystemRoutes(health);
    const recorder = responseRecorder();

    await expect(route({
      req: { method:"GET" },
      res: recorder.response,
      url: new URL("http://127.0.0.1/api/health"),
    })).resolves.toBe(true);

    expect(health).toHaveBeenCalledOnce();
    expect(recorder.result()).toEqual({
      status: 200,
      body: {
        ok: true,
        postgres: { configured:true,reachable:true,database:"aigc_app_test",latencyMs:1 },
      },
    });
  });
});
