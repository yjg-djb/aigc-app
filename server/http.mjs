export async function readRawBody(req, maxBytes = 12 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw Object.assign(new Error("请求内容过大"), { statusCode: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function readJsonBody(req, maxBytes = 12 * 1024 * 1024) {
  const rawBody = await readRawBody(req, maxBytes);
  if (!rawBody.length) return {};
  try {
    return JSON.parse(rawBody.toString("utf8"));
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw Object.assign(new Error("请求内容不是有效的 JSON"), {
        statusCode: 400,
        code: "INVALID_JSON",
      });
    }
    throw error;
  }
}

export function send(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Request-Id, X-Zdy-Presentation-Demo",
    "Access-Control-Expose-Headers": "X-Request-Id, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, Retry-After",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
  });
  res.end(JSON.stringify(payload));
}

export function sendCsv(res, filename, csv) {
  const safeFilename = String(filename || "export.csv").replace(/[^a-zA-Z0-9._-]/gu, "_");
  res.writeHead(200, {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="${safeFilename}"`,
    "Cache-Control": "no-store",
    "Access-Control-Expose-Headers": "Content-Disposition, X-Request-Id",
  });
  res.end(csv);
}

export function pathId(pathname, prefix) {
  return decodeURIComponent(pathname.slice(prefix.length)).replace(/^\/+/, "");
}

export function normalizeQuantity(value) {
  const quantity = Number(value || 1);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
    throw Object.assign(new Error("商品数量必须在 1 到 99 之间"), { statusCode: 400 });
  }
  return quantity;
}
