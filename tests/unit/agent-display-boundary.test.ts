// @vitest-environment node
// The api layer may import only the api layer, so the Agent display routes use boundary copies of context rules
// (server/api/routes/agent-display-boundary.ts). This pins every copy to its context original.
import { describe, expect, it } from "vitest";
import * as boundary from "../../server/api/routes/agent-display-boundary.ts";
import { agentAppError } from "../../server/context/agent-app-task.ts";
import { tryOnError, tryOnSource } from "../../server/context/display-try-on.ts";
import { AI_PRIVATE_RESULT_MAX_BYTES, privateResultId } from "../../server/context/ai-private-result.ts";
import { wearableSlots } from "../../server/context/wearable-display.ts";

const shape = (error: unknown) => {
  const value = error as { message: string; code: string; statusCode: number; expose: boolean };
  return { message: value.message, code: value.code, statusCode: value.statusCode, expose: value.expose };
};
const thrown = (run: () => unknown) => { try { run(); } catch (error) { return shape(error); } return null; };

describe("Agent display route boundary copies", () => {
  it("builds the same exposed errors as context", () => {
    expect(shape(boundary.agentAppError())).toEqual(shape(agentAppError()));
    expect(shape(boundary.tryOnError())).toEqual(shape(tryOnError()));
    for (const code of ["AI_WEARABLE_NOT_CONFIGURED", "AI_VEHICLE_PRODUCT_NOT_CONFIGURED", "AI_WEARABLE_SOURCE_MISMATCH"]) {
      for (const status of [400, 404, 502, 503]) {
        expect(shape(boundary.agentAppError(code, status))).toEqual(shape(agentAppError(code, status)));
        expect(shape(boundary.tryOnError(code, status))).toEqual(shape(tryOnError(code, status)));
      }
    }
  });
  it("accepts and rejects the same sources and private result ids", () => {
    for (const value of ["work", "favorite", "cart", "WORK", "", null, 1, "works"]) {
      expect(thrown(() => boundary.tryOnSource(value))).toEqual(thrown(() => tryOnSource(value)));
      if (thrown(() => tryOnSource(value)) === null) expect(boundary.tryOnSource(value)).toBe(tryOnSource(value));
    }
    for (const value of ["00000000-0000-4000-8000-000000000001", "00000000-0000-9000-8000-000000000001", "00000000-0000-4000-c000-000000000001",
      "00000000-0000-4000-8000-00000000000A", " 00000000-0000-4000-8000-000000000001", "", undefined, 7]) {
      expect(thrown(() => boundary.privateResultId(value))).toEqual(thrown(() => privateResultId(value)));
    }
  });
  it("uses the same size limit and wearable slots", () => {
    expect(boundary.AI_PRIVATE_RESULT_MAX_BYTES).toBe(AI_PRIVATE_RESULT_MAX_BYTES);
    expect(boundary.wearableSlots).toEqual(wearableSlots);
  });
});
