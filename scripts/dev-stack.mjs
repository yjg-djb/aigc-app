import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import path from "node:path";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const webPort = Number(process.env.DEV_STACK_WEB_PORT || 5173);
const apiPort = Number(process.env.DEV_STACK_API_PORT || 8787);
if (![webPort, apiPort].every(port => Number.isInteger(port) && port >= 1 && port <= 65535)) {
  throw new Error("DEV_STACK_WEB_PORT 和 DEV_STACK_API_PORT 必须是有效端口");
}
const services = [
  {
    name:"API",
    entry:path.join(projectRoot, "server", "index.mjs"),
    args:[],
    env:{
      API_HOST:"127.0.0.1",
      API_PORT:String(apiPort),
      APP_ORIGIN:process.env.DEV_STACK_APP_ORIGIN
        || `http://127.0.0.1:${webPort},http://localhost:${webPort}`,
    },
  },
  {
    name:"Worker",
    entry:path.join(projectRoot, "server", "worker.mjs"),
    args:[],
    env:{},
  },
  {
    name:"Web",
    entry:path.join(projectRoot, "node_modules", "vite", "bin", "vite.js"),
    args:["--host", "127.0.0.1", "--port", String(webPort), "--strictPort"],
    env:{ VITE_API_PROXY_TARGET:`http://127.0.0.1:${apiPort}` },
  },
];

const children = new Map();
let shuttingDown = false;

function pipeLines(stream, prefix) {
  if (!stream) return;
  const lines = createInterface({ input:stream });
  lines.on("line", line => process.stdout.write(`[${prefix}] ${line}\n`));
}

function stopChildren() {
  for (const child of children.values()) {
    if (!child.killed) child.kill("SIGTERM");
  }
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  process.stdout.write("[Stack] 正在关闭本地开发服务…\n");
  stopChildren();
  setTimeout(() => process.exit(exitCode), 400).unref();
}

function startService(service) {
  const child = spawn(process.execPath, [service.entry, ...service.args], {
    cwd:projectRoot,
    env:{ ...process.env, ...service.env },
    stdio:["inherit", "pipe", "pipe"],
  });
  children.set(service.name, child);
  pipeLines(child.stdout, service.name);
  pipeLines(child.stderr, service.name);
  child.once("exit", (code, signal) => {
    children.delete(service.name);
    if (shuttingDown) return;
    process.stderr.write(`[Stack] ${service.name} 意外退出（${signal || code || 0}）\n`);
    shutdown(1);
  });
}

async function waitForJson(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let lastStatus = 0;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal:AbortSignal.timeout(1500) });
      lastStatus = response.status;
      const payload = await response.json().catch(() => ({}));
      if (response.ok) return { response, payload };
    } catch {
      // The process may still be starting; retry until the bounded deadline.
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`${url} 未在 15 秒内就绪${lastStatus ? `（HTTP ${lastStatus}）` : ""}`);
}

async function waitForWeb(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal:AbortSignal.timeout(1500) });
      if (response.ok) return;
    } catch {
      // The process may still be starting; retry until the bounded deadline.
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`${url} 未在 15 秒内就绪`);
}

process.once("SIGINT", () => shutdown(0));
process.once("SIGTERM", () => shutdown(0));

for (const service of services) startService(service);

try {
  const [, apiHealth, workerHealth] = await Promise.all([
    waitForWeb(`http://127.0.0.1:${webPort}/?demo=1`),
    waitForJson(`http://127.0.0.1:${apiPort}/api/health/ready`),
    waitForJson(`http://127.0.0.1:${apiPort}/api/health/worker`),
  ]);
  process.stdout.write("\n[Stack] 本地完整环境已就绪\n");
  process.stdout.write(`[Stack] 前端   http://127.0.0.1:${webPort}/?demo=1\n`);
  process.stdout.write(`[Stack] API    http://127.0.0.1:${apiPort}/api/health/ready · ${apiHealth.payload.status || "ready"}\n`);
  process.stdout.write(`[Stack] Worker http://127.0.0.1:${apiPort}/api/health/worker · ${workerHealth.payload.status || "healthy"}\n`);
  process.stdout.write("[Stack] 按 Ctrl+C 一次关闭全部服务\n\n");
  if (process.env.DEV_STACK_EXIT_AFTER_READY === "true") shutdown(0);
} catch (error) {
  process.stderr.write(`[Stack] 启动失败：${error instanceof Error ? error.message : String(error)}\n`);
  shutdown(1);
}
