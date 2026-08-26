import assert from "node:assert/strict";
import test from "node:test";

import { startAppApi } from "../../server/api/app-api.mjs";
import { createAiEngineStagingAdapter } from "../../server/integrations/ai-engine-staging-adapter.ts";

const environment = {
  AI_ENGINE_ENABLED: "true",
  AI_ENGINE_BASE_URL: "https://agent.example.test/api/v1",
  AI_ENGINE_CONTRACT_VERSION: "1.0.0",
  AI_ENGINE_RELEASE_SCOPE: "pre_integration_only",
  AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED: "false",
};

test("the adapter accepts only the frozen staging manifest and sends the production schema", async () => {
  const userId = "a1000000-0000-4000-8000-000000000001";
  const projectId = "b1000000-0000-4000-8000-000000000001";
  const idempotencyKey = "c1000000-0000-4000-8000-000000000001";
  const taskId = "d1000000-0000-4000-8000-000000000001";
  const requests = [];
  const fetchImpl = async (input, init = {}) => {
    requests.push({ url:String(input),init });
    if (String(input).endsWith("/mobile-contract/manifest")) {
      return new Response(JSON.stringify({
        contract_version: "1.0.0",
        release_scope: "pre_integration_only",
        real_user_traffic_allowed: false,
      }), { status:200 });
    }
    return new Response(JSON.stringify({ task_id:taskId,status:"queued" }), { status:202 });
  };
  const adapter = createAiEngineStagingAdapter(environment, fetchImpl);

  const result = await adapter.createTask(userId, {
    project_id: projectId,
    idempotency_key: idempotencyKey,
    creative: { text:"staging contract probe" },
  });

  assert.equal(result.taskId, taskId);
  assert.equal(result.status, "queued");
  assert.equal(requests.length, 2);
  assert.equal(requests[1].url, "https://agent.example.test/api/v1/production/tasks");
  assert.equal(new Headers(requests[1].init.headers).get("Idempotency-Key"), idempotencyKey);
  assert.deepEqual(JSON.parse(requests[1].init.body), {
    user_id: userId,
    project_id: projectId,
    creative: { text:"staging contract probe" },
  });
});

test("the App API verifies the Agent contract before starting an enabled integration", async () => {
  const calls = [];
  const server = { listening:true };
  const result = await startAppApi({
    environment,
    createAdapter: () => ({
      contract: async () => {
        calls.push("contract");
        return { realUserTrafficAllowed:false };
      },
    }),
    loadRuntime: async () => ({
      startServer: async () => {
        calls.push("server");
        return server;
      },
    }),
  });

  assert.deepEqual(calls, ["contract", "server"]);
  assert.equal(result, server);
});

test("the App API starts without an Agent dependency while the integration is disabled", async () => {
  let adapterCreated = false;
  const server = { listening:true };
  const result = await startAppApi({
    environment: { ...environment,AI_ENGINE_ENABLED:"false" },
    createAdapter: () => {
      adapterCreated = true;
      throw new Error("adapter must remain disabled");
    },
    loadRuntime: async () => ({ startServer:async () => server }),
  });
  assert.equal(adapterCreated, false);
  assert.equal(result, server);
});

test("the App API fails closed when real-user AI traffic is enabled", async () => {
  for (const gate of ["true", "1"]) {
    let runtimeLoaded = false;
    await assert.rejects(
      startAppApi({
        environment: { ...environment,AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED:gate },
        loadRuntime: async () => {
          runtimeLoaded = true;
          return { startServer:async () => ({}) };
        },
      }),
      error => error?.code === "AI_ENGINE_TRAFFIC_GATE_INVALID",
    );
    assert.equal(runtimeLoaded, false);
  }
});
