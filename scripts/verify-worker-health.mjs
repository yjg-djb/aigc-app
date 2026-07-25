const baseUrl = String(
  process.env.AI_HEALTH_BASE_URL || "http://127.0.0.1:8787",
).replace(/\/+$/, "");
const timeoutMs = Math.min(
  30000,
  Math.max(1000, Number(process.env.AI_HEALTH_TIMEOUT_MS || 5000)),
);

const controller = new AbortController();
const timeout = setTimeout(() => controller.abort(), timeoutMs);

try {
  const response = await fetch(`${baseUrl}/api/health/worker`, {
    headers:{ Accept:"application/json" },
    signal:controller.signal,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.ok !== true) {
    console.error(JSON.stringify({
      ok:false,
      statusCode:response.status,
      status:payload.status || "worker_probe_failed",
      reasons:payload.reasons || [],
    }));
    process.exitCode = 1;
  } else {
    console.log(JSON.stringify(payload, null, 2));
  }
} catch (error) {
  console.error(JSON.stringify({
    ok:false,
    status:"worker_probe_unreachable",
    message:error instanceof Error ? error.message : String(error),
  }));
  process.exitCode = 1;
} finally {
  clearTimeout(timeout);
}
