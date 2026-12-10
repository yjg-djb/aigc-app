import crypto from "node:crypto";
import { normalizeErrorPayload, normalizeThrownError } from "./errors.mjs";

const TRACE_ID_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;

export function initializeRequestContext(req, res) {
  const requestedTraceId = String(req.headers["x-request-id"] || res.getHeader?.("X-Request-Id") || "").trim();
  const traceId = TRACE_ID_PATTERN.test(requestedTraceId) ? requestedTraceId : crypto.randomUUID();
  res.traceId = traceId;
  return { traceId };
}

export async function readJsonBody(req, maxBytes = 12 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw Object.assign(new Error("请求内容过大"), { statusCode: 413 });
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export function send(res, status, payload) {
  const traceId = res.traceId || crypto.randomUUID();
  const responsePayload = status >= 400 ? normalizeErrorPayload(status, payload, traceId) : payload;
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, Idempotency-Key, X-Request-Id, X-File-Name, X-File-Purpose, X-Zdy-Presentation-Demo, X-IDO-Identity-Scope, X-IDO-Agent-Billing",
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Expose-Headers": "X-Request-Id, X-Trace-Id, X-Idempotency-Key, X-Idempotency-Replayed",
    "X-Trace-Id": traceId,
  });
  res.end(JSON.stringify(responsePayload));
}

export function sendError(res, error) {
  const normalized = normalizeThrownError(error, res.traceId || crypto.randomUUID());
  return send(res, normalized.status, normalized.payload);
}
