import { createServer } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const productId = "10000000-0000-4000-8000-000000000001";
let apiProcess;
let temporaryDirectory;

async function availablePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(error => error ? reject(error) : resolve(address.port));
    });
  });
}

async function waitForHealth(baseUrl) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
    } catch {
      // The child process is still starting.
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error("测试 API 未能按时启动");
}

async function postOrder(baseUrl, key, quantity) {
  return fetch(`${baseUrl}/api/orders`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": key,
    },
    body: JSON.stringify({ items:[{ product_id:productId, quantity }] }),
  });
}

afterEach(async () => {
  if (apiProcess && !apiProcess.killed) apiProcess.kill();
  apiProcess = undefined;
  if (temporaryDirectory) await rm(temporaryDirectory, { recursive:true, force:true });
  temporaryDirectory = undefined;
});

describe("POST /api/orders idempotency", () => {
  it("returns the original order for a retry and rejects key reuse with a different payload", async () => {
    const port = await availablePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    temporaryDirectory = await mkdtemp(path.join(tmpdir(), "aigc-order-test-"));
    apiProcess = spawn(process.execPath, ["server/index.mjs"], {
      cwd: projectRoot,
      env: {
        ...process.env,
        API_PORT: String(port),
        APP_RUNTIME_MODE: "development",
        NODE_ENV: "test",
        SUPABASE_URL: " ",
        SUPABASE_SECRET_KEY: " ",
        SUPABASE_SERVICE_ROLE_KEY: " ",
        LOCAL_DB_PATH: path.join(temporaryDirectory, "local-db.json"),
      },
      stdio: "ignore",
    });
    await waitForHealth(baseUrl);

    const preflightResponse = await fetch(`${baseUrl}/api/orders`, { method:"OPTIONS" });
    expect(preflightResponse.status).toBe(204);
    expect(preflightResponse.headers.get("access-control-allow-headers")).toContain("Idempotency-Key");

    const key = "f4a04a9b-6728-4f34-977f-259be94d8956";
    const [firstResponse, retryResponse] = await Promise.all([
      postOrder(baseUrl, key, 1),
      postOrder(baseUrl, key, 1),
    ]);
    const firstOrder = await firstResponse.json();
    const retriedOrder = await retryResponse.json();
    const conflictResponse = await postOrder(baseUrl, key, 2);
    const conflict = await conflictResponse.json();
    const ordersResponse = await fetch(`${baseUrl}/api/orders`);
    const orders = await ordersResponse.json();

    expect([firstResponse.status, retryResponse.status].sort()).toEqual([200, 201]);
    expect(retriedOrder.id).toBe(firstOrder.id);
    expect(conflictResponse.status).toBe(409);
    expect(conflict.code).toBe("CONFLICT");
    expect(conflict.message).toBe("该幂等键已用于不同的订单请求");
    expect(conflict.traceId).toBe(conflictResponse.headers.get("x-trace-id"));
    expect(conflict.retryable).toBe(false);
    expect(orders.items).toHaveLength(1);
  }, 20_000);
});
