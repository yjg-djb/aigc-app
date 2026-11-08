/**
 * HTTP-boundary rules shared by the Agent display routes (wearable, vehicle product). The api layer may import only the
 * api layer (scripts/check-architecture.mjs), so these are boundary copies of context rules, as try-on-routes.ts already
 * keeps its own. The services re-validate everything in the domain layer. tests/unit/agent-display-boundary.test.ts pins
 * each copy to its context original (same codes, messages, statuses, accepted values and limits).
 */
const exposed = (message: string, statusCode: number, code: string): Error => Object.assign(new Error(message), { statusCode, code, expose: true });

/** = context/agent-app-task.ts agentAppError */
export const agentAppError = (code = "AI_AGENT_APP_INPUT_INVALID", status = 400) => exposed("Agent 任务需要刷新后核对", status, code);
/** = context/display-try-on.ts tryOnError */
export const tryOnError = (code = "AI_TRY_ON_INPUT_INVALID", statusCode = 400) => exposed("试穿素材需要刷新后重新选择", statusCode, code);

export type TryOnSource = "work" | "favorite" | "cart";
/** = context/display-try-on.ts tryOnSource */
export function tryOnSource(value: unknown): TryOnSource {
  if (value !== "work" && value !== "favorite" && value !== "cart") throw tryOnError(); return value;
}

/** = context/ai-private-result.ts AI_PRIVATE_RESULT_MAX_BYTES */
export const AI_PRIVATE_RESULT_MAX_BYTES = 8 * 1024 * 1024;
/** = context/ai-private-result.ts privateResultId (same code, status, message and expose; not the class instance) */
export function privateResultId(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(value))
    throw exposed("私有生成结果不可访问，请刷新后重试。", 400, "AI_PRIVATE_RESULT_INPUT_INVALID");
  return value;
}

/** = context/wearable-display.ts wearableSlots */
export const wearableSlots = ["top", "bottom", "outerwear", "one_piece", "outerwear_bottom", "hand", "ear", "neck"] as const;
export type WearableSlot = typeof wearableSlots[number];
/** Structural view of context/wearable-display.ts WearableSourceView. */
export interface WearableSourceView {
  readonly source: TryOnSource; readonly id: string; readonly productKey: string;
  readonly productId: string | null; readonly variantId: string | null; readonly title: string;
  readonly slot: WearableSlot | null; readonly contentPath: string | null; readonly unavailableReason: string | null;
}
/** The fields of context/vehicle-product-display.ts VehicleDisplaySource that the route reads. */
export interface VehicleDisplaySourceView {
  readonly source: TryOnSource; readonly id: string; readonly productKey: string;
  readonly productId: string | null; readonly variantId: string | null; readonly title: string;
}
