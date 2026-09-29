import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { resolve } from "node:path";

/** Real loopback HTTP across processes. HTTPS origins are mapped only in this test transport; this is not TLS acceptance. */
export async function agentAppPythonTransport(python: string, schema: string, queues = true) {
  const databaseUrl = process.env.AGENT_APP_TEST_DATABASE_URL ?? "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app";
  if (!["postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app",
    "postgresql://agent_app_test:synthetic_only@127.0.0.1:25437/agent_app"].includes(databaseUrl)) throw Error("ISOLATED_AGENT_APP_DATABASE_REQUIRED");
  const child = spawn(python, ["-B", resolve("tests/fixtures/agent-app-python-server.py")], { windowsHide: true,
    env: { SYSTEMROOT: process.env.SYSTEMROOT ?? "C:\\Windows", PYTHONIOENCODING: "utf-8" }, stdio: ["pipe", "pipe", "pipe"] });
  const lines = createInterface({ input: child.stdout });
  const waiting = new Map<number, { resolve(value: Record<string, unknown>): void; reject(error: Error): void }>();
  let sequence = 0, stderr = "", ended = false;
  child.stderr.on("data", chunk => { stderr = (stderr + String(chunk)).slice(-5000); });
  lines.on("line", line => { try { const value = JSON.parse(line) as Record<string, unknown>; waiting.get(Number(value.id))?.resolve(value); } catch { fail(Error("invalid fixture output")); } });
  function fail(error: Error) { for (const item of waiting.values()) item.reject(error); }
  const exited = new Promise<number | null>((done, reject) => {
    child.on("error", error => { ended = true; fail(error); reject(error); });
    child.on("exit", code => { ended = true; fail(Error(`fixture exited: ${stderr}`)); done(code); });
  });
  // Observe early startup failure even before the caller can install its close handler.
  void exited.catch(() => undefined);
  function response(id: number) {
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => { child.kill(); reject(Error(`fixture timed out: ${stderr}`)); }, 30000);
      const finish = () => { clearTimeout(timer); waiting.delete(id); };
      waiting.set(id, { resolve(value) { finish(); resolve(value); }, reject(error) { finish(); reject(error); } });
    });
  }
  const ready = response(0); child.stdin.write(JSON.stringify({ schema, queues, database_url: databaseUrl }) + "\n");
  let port: number;
  try { const state = await ready; if (state.ready !== true || !Number.isInteger(state.port)) throw Error("fixture not ready"); port = Number(state.port); }
  catch (error) { child.kill(); await exited.catch(() => undefined); lines.close(); throw error; }
  const command = (input: Record<string, unknown>) => {
    if (ended) return Promise.reject(Error("fixture already stopped"));
    const id = ++sequence, result = response(id); child.stdin.write(JSON.stringify({ ...input, id }) + "\n"); return result;
  };
  const controls = { loseCreative: false, loseDisplay: false };
  const fetcher: typeof fetch = async (address, init) => {
    const url = new URL(String(address));
    if (url.origin !== "https://agents.synthetic.invalid" || !url.pathname.startsWith("/api/v1/")) throw Error("unapproved fixture origin");
    const result = await fetch(`http://127.0.0.1:${port}${url.pathname}${url.search}`, init);
    const kind = url.pathname === "/api/v1/production/tasks" ? "loseCreative" : url.pathname === "/api/v1/presentations" ? "loseDisplay" : null;
    if (init?.method === "POST" && kind && controls[kind] && result.ok) { controls[kind] = false; await result.arrayBuffer(); throw Error("synthetic receipt lost after durable POST"); }
    return result;
  };
  const download: typeof fetch = (address, init) => {
    const url = new URL(String(address)); if (url.origin !== "https://assets.example") throw Error("unapproved fixture artifact");
    return fetch(`http://127.0.0.1:${port}/_fixture/image?${new URLSearchParams({ url: url.toString() })}`, init);
  };
  let closing: Promise<void> | undefined;
  return { fetcher, download, controls, stats: () => command({}), queues: (enabled: boolean) => command({ queues: enabled }),
    mediaPort: (value: number) => command({ media_port: value }),
    reviewFaults: (faults: readonly ("reject" | "json" | "schema" | "truncated")[]) => command({ review_faults: faults }),
    close() { return closing ??= (async () => {
      if (!ended) child.stdin.end(JSON.stringify({ stop: true }) + "\n");
      const timer = setTimeout(() => child.kill(), 10000);
      try { const code = await exited; if (code !== 0) throw Error(`fixture cleanup failed: ${stderr}`); } finally { clearTimeout(timer); lines.close(); }
    })(); },
  };
}
