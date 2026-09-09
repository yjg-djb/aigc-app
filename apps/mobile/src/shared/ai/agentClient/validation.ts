export class AgentAppClientError extends Error {
  readonly kind = "protocol";
  readonly retryable = false;
  readonly code: string;
  constructor(code = "AI_AGENT_APP_RESPONSE_INVALID") {
    super("Agent 任务数据需要重新核对。");
    this.code = code;
    this.name = "AgentAppClientError";
  }
}
export function invalid(code?: string): never { throw new AgentAppClientError(code); }
export function record(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return invalid();
  const fields = Object.getOwnPropertyDescriptors(value);
  if (Object.getOwnPropertySymbols(value).length || Object.entries(fields).some(([key, descriptor]) =>
    !keys.includes(key) || !("value" in descriptor) || !descriptor.enumerable)) return invalid();
  return value as Record<string, unknown>;
}
export function array(value: unknown, max: number): readonly unknown[] {
  if (!Array.isArray(value) || value.length > max || Object.getOwnPropertySymbols(value).length) return invalid();
  const fields = Object.getOwnPropertyDescriptors(value);
  if (Object.keys(fields).length !== value.length + 1) return invalid();
  for (let i = 0; i < value.length; i++) if (!fields[String(i)] || !("value" in fields[String(i)]!) || !fields[String(i)]!.enumerable) return invalid();
  return value;
}
export function text(value: unknown, max: number): string {
  if (typeof value !== "string" || !value.trim() || Array.from(value).length > max) return invalid();
  return value;
}
export function uuid(value: unknown): string {
  const result = text(value, 36);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(result)) return invalid();
  return result;
}
export function integer(value: unknown, min = 1, max = Number.MAX_SAFE_INTEGER): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max ? value : invalid();
}
export function choice<const T extends readonly string[]>(value: unknown, choices: T): T[number] {
  return typeof value === "string" && choices.includes(value) ? value : invalid();
}
export function boolean(value: unknown): boolean { return typeof value === "boolean" ? value : invalid(); }
export function timestamp(value: unknown): string {
  const result = text(value, 24);
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(result) || !Number.isFinite(Date.parse(result))
    || new Date(result).toISOString() !== result) return invalid();
  return result;
}
export function priceVersion(value: unknown): string {
  const result = text(value, 100);
  return /^[A-Za-z0-9._:-]+$/u.test(result) ? result : invalid();
}
export function hash(value: unknown): string {
  const result = text(value, 64);
  return /^[a-f0-9]{64}$/u.test(result) ? result : invalid();
}
export function nullable<T>(value: unknown, decode: (value: unknown) => T): T | null { return value === null ? null : decode(value); }
