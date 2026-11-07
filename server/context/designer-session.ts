import { materialIds } from "./creative-material.ts";
import { createHash } from "node:crypto";
import { agentAppError, agentAppObject } from "./agent-app-task.ts";
import { privateResultId } from "./ai-private-result.ts";
import type { AiGuideResult, AiGuideInput } from "./ai-guide.ts";

export interface DesignerTemplate {
  readonly id: string; readonly title: string; readonly productType: string;
  readonly productId: string | null; readonly storeId: string | null; readonly storeName: string | null;
}
export interface DesignerMessage { readonly id: string; readonly role: "user" | "assistant"; readonly content: string; readonly createdAt: string }
export interface DesignerGenerationIntent {
  readonly id: string; readonly state: "pending" | "admitted" | "rejected" | "needs_clarification";
  readonly failureCode: string | null; readonly taskId: string | null; readonly retryAt?: string | null;
}
export interface DesignerSession {
  readonly id: string; readonly projectId: string; readonly template: DesignerTemplate;
  readonly attributes: Readonly<Record<string, string>>; readonly version: number;
  readonly status: "idle" | "queued" | "running" | "failed" | "outcome_unknown";
  readonly messages: readonly DesignerMessage[]; readonly design: AiGuideResult | null;
  readonly failureCode: string | null; readonly updatedAt: string;
  readonly latestGeneration: { readonly id: string; readonly sessionVersion: number } | null;
  readonly generationContinuationEnabled?: boolean;
  readonly generationIntent?: DesignerGenerationIntent | null;
}
export interface DesignerAllowance {
  readonly id: string; readonly maximumCalls: number; readonly expiresAt: string; readonly dailyUserLimit: number;
}
export interface DesignerClaim {
  readonly id: string; readonly userId: string; readonly sessionId: string; readonly version: number;
  readonly input: AiGuideInput; readonly claimToken: string;
}
export const designerError = (code: string, status = 409) => agentAppError(`AI_DESIGNER_${code}`, status);
export function designerText(value: unknown, maximum: number): string {
  if (typeof value !== "string") throw designerError("INPUT_INVALID", 400);
  const text = value.trim();
  const controls=Array.from(text).some(character=>{const code=character.charCodeAt(0);return code===127 || code<32&&![9,10,13].includes(code);});
  if (!text || text.length > maximum || controls) throw designerError("INPUT_INVALID", 400);
  return text;
}
export function designerAttributes(value: unknown): Readonly<Record<string, string>> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw designerError("INPUT_INVALID", 400);
  const entries = Object.entries(value);
  if (entries.length > 20) throw designerError("INPUT_INVALID", 400);
  // An explicit empty value records that the user removed this requirement.
  const normalized=entries.map(([key, item]) => [designerText(key, 64), typeof item==="string"&&item.trim()===""?"":designerText(item, 300)]);
  if(new Set(normalized.map(([key])=>key)).size!==entries.length)throw designerError("INPUT_INVALID",400);
  return Object.freeze(Object.fromEntries(normalized));
}
export function designerVersion(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw designerError("VERSION_INVALID", 400);
  return value;
}
export function captureDesignerCreate(value: unknown) {
  const body = agentAppObject(value, ["idempotencyKey", "template", "attributes"]);
  const template = agentAppObject(body.template, ["id", "title", "productType", "productId"]);
  return { idempotencyKey: privateResultId(body.idempotencyKey), template: {
    id: designerText(template.id, 200), title: designerText(template.title, 160), productType: designerText(template.productType, 120),
    productId: template.productId === undefined ? null : privateResultId(template.productId),
  }, attributes: designerAttributes(body.attributes) };
}
export function captureDesignerTurn(value: unknown) {
  const body = agentAppObject(value, ["idempotencyKey", "expectedVersion", "message", "attributes", "generation", "referenceMaterialIds"]);
  const generation = body.generation === undefined ? undefined : agentAppObject(body.generation, ["expectedPriceVersion", "directions"]);
  // An APP that can show direction cards says so; older APPs keep one direction generated directly (2026-10-20).
  if (generation && generation.directions !== undefined && generation.directions !== true) throw designerError("INPUT_INVALID");
  return { idempotencyKey: privateResultId(body.idempotencyKey), expectedVersion: designerVersion(body.expectedVersion),
    message: designerText(body.message, 5000), attributes: designerAttributes(body.attributes),
    ...(body.referenceMaterialIds === undefined ? {} : { referenceMaterialIds: materialIds(body.referenceMaterialIds) }),
    ...(generation ? { generation: { expectedPriceVersion: designerText(generation.expectedPriceVersion, 100), ...(generation.directions === true ? { directions: true as const } : {}) } } : {}) };
}
export function captureDesignerGenerate(value: unknown) {
  const body = agentAppObject(value, ["idempotencyKey", "expectedVersion", "expectedPriceVersion", "conceptId"]);
  return { idempotencyKey: privateResultId(body.idempotencyKey), expectedVersion: designerVersion(body.expectedVersion),
    expectedPriceVersion: designerText(body.expectedPriceVersion, 100),
    ...(body.conceptId === undefined ? {} : { conceptId: designerText(body.conceptId, 64) }) };
}
export function designerFingerprint(value: unknown): string {
  const canonical = (item: unknown): unknown => Array.isArray(item) ? item.map(canonical) : item && typeof item === "object"
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => [key, canonical(child)])) : item;
  return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
}
export function captureDesignerAllowance(value: DesignerAllowance): DesignerAllowance {
  if (!value || !/^[a-zA-Z0-9._-]{1,100}$/u.test(value.id) || !Number.isSafeInteger(value.maximumCalls) || value.maximumCalls < 1
    || value.maximumCalls > 10000 || !Number.isSafeInteger(value.dailyUserLimit) || value.dailyUserLimit < 1 || value.dailyUserLimit > 100
    || !Number.isFinite(Date.parse(value.expiresAt))) throw designerError("ALLOWANCE_INVALID", 500);
  return Object.freeze({ ...value, expiresAt: new Date(value.expiresAt).toISOString() });
}
