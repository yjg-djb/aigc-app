import { spawn } from "node:child_process";
import net from "node:net";

import { describe, expect, it } from "vitest";

async function reservePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function waitUntil(predicate, timeoutMs = 8_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error("Timed out waiting for isolated API runtime");
}

async function stopChild(child) {
  if (child.exitCode === null) child.kill();
  await Promise.race([
    new Promise(resolve => child.once("exit", resolve)),
    new Promise(resolve => setTimeout(resolve, 2_000)),
  ]);
  if (child.exitCode === null) child.kill("SIGKILL");
}

describe("isolated TypeScript API shell", () => {
  it("fails closed when staging has no PostgreSQL connection", async () => {
    const port=await reservePort();
    let stderr="";
    const child=spawn(process.execPath,["server/index.mjs"],{
      cwd:process.cwd(),
      env:{...process.env,API_PORT:String(port),APP_RUNTIME_MODE:"staging",DATABASE_URL:"",NODE_ENV:"test",SKIP_LOCAL_ENV_FILE:"true",OIDC_CLIENT_SECRET:"test-only-secret"},
      stdio:["ignore","ignore","pipe"],
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data",chunk=>{stderr+=chunk;});
    const exitCode=await new Promise(resolve=>child.once("exit",resolve));
    expect(exitCode).not.toBe(0);
    expect(stderr).toContain("必须配置 DATABASE_URL");
    expect(stderr).not.toContain("test-only-secret");
  });

  it("starts without local secrets and enforces runtime contracts", async () => {
    const port = await reservePort();
    const records = [];
    const unstructured = [];
    const buffers = { stdout:"",stderr:"" };
    const child = spawn(process.execPath, ["server/index.mjs"], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        API_HOST: "0.0.0.0",
        API_PORT: String(port),
        API_RATE_LIMIT_MAX: "10",
        API_WRITE_RATE_LIMIT_MAX: "1",
        APP_ENV: "staging",
        APP_ORIGIN: "https://app.example.test",
        APP_RUNTIME_MODE: "development",
        DATABASE_URL: "",
        DOUBAO_API_KEY: "",
        IMAGE_AI_PROVIDER: "doubao",
        NODE_ENV: "test",
        OPENAI_API_KEY: "",
        SKIP_LOCAL_ENV_FILE: "true",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const collect = (stream, chunk) => {
      buffers[stream] += chunk;
      const lines = buffers[stream].split(/\r?\n/u);
      buffers[stream] = lines.pop() || "";
      for (const line of lines.filter(Boolean)) {
        try { records.push(JSON.parse(line)); }
        catch { unstructured.push(line); }
      }
    };
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", chunk => collect("stdout", chunk));
    child.stderr.on("data", chunk => collect("stderr", chunk));

    try {
      await waitUntil(() => records.some(record => record.event === "server_started"));
      const baseUrl = `http://127.0.0.1:${port}`;
      const health = await fetch(`${baseUrl}/api/health`, {
        headers: { Origin:"https://app.example.test","X-Request-Id":"shell-test-0001" },
      });
      const healthPayload = await health.json();
      const readiness = await fetch(`${baseUrl}/api/health/ready`, {
        headers: { Origin:"https://app.example.test" },
      });
      const denied = await fetch(`${baseUrl}/api/health`, {
        headers: { Origin:"https://evil.example.test" },
      });
      const firstWrite = await fetch(`${baseUrl}/api/not-found`, { method:"POST" });
      const secondWrite = await fetch(`${baseUrl}/api/not-found`, { method:"POST" });

      expect(health.status).toBe(200);
      expect(health.headers.get("x-request-id")).toBe("shell-test-0001");
      expect(healthPayload).toMatchObject({
        ok: true,
        runtimeMode: "development",
        paymentConfigured: false,
        apiContractVersion: "2026-09-03-b46",
      });
      expect(healthPayload.apiContractCount).toBeGreaterThanOrEqual(40);
      await expect(readiness.json()).resolves.toMatchObject({ ok:true,status:"ready" });
      expect(denied.status).toBe(403);
      expect(firstWrite.status).toBe(404);
      expect(secondWrite.status).toBe(429);
      expect(unstructured).toEqual([]);
      expect(JSON.stringify(records)).not.toContain("test-only-not-a-real-secret");
      expect(records).toContainEqual(expect.objectContaining({
        event: "server_started",
        host: "0.0.0.0",
      }));
    } finally {
      await stopChild(child);
    }
  }, 15_000);
});
