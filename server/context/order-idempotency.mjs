import crypto from "node:crypto";

const IDEMPOTENCY_KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function requireIdempotencyKey(value) {
  const key = typeof value === "string" ? value.trim() : "";
  if (!IDEMPOTENCY_KEY_PATTERN.test(key)) {
    throw Object.assign(new Error("提交订单需要有效的 UUID 幂等键"), { statusCode: 400 });
  }
  return key;
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => [key, canonicalize(item)]),
  );
}

export function orderRequestFingerprint(input) {
  const payload = canonicalize({
    items: input?.items ?? [],
    addressId: input?.addressId ?? null,
    note: input?.note ?? "",
  });
  return crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}
