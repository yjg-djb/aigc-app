import { it, expect, vi } from "vitest";
import { createDesignerSessionController } from "../../../../apps/mobile/src/features/create/designerSessionController.ts";
import { designerSession, designerTemplate, readyDesign } from "../../../../apps/mobile/tests/designer-fixtures.ts";
import { compileDesignerGeneration } from "../../../../server/context/designer-generation.ts";
import { assessGenerationSafety } from "../../../../server/context/ai-generation.ts";

it("diagnostic: initial designer command has no template image reference", () => {
  const session = designerSession({ design: readyDesign() });
  const command = compileDesignerGeneration(session, { idempotencyKey: "80000000-0000-4000-8000-000000000001", expectedVersion: 1, expectedPriceVersion: "creative-v1" });
  const upstream = command.input.creative_agent as Record<string, unknown>;
  expect(upstream.image).toBeUndefined();
  expect((upstream.creative as Record<string, unknown>).images).toBeUndefined();
  expect(upstream.skip_presentation).toBe(true);
});

it("diagnostic: an ordinary geometric logo description is routed to local review", () => {
  expect(assessGenerationSafety({ prompt: "Add a small original white circle logo on the left chest." }).decision).toBe("review");
  expect(assessGenerationSafety({ prompt: "Add a small original white circle on the left chest." }).decision).toBe("allow");
});

it("diagnostic: a definite pre-admission review rejection stays uncertain after reload", async () => {
  vi.useFakeTimers();
  let session = designerSession();
  const client = {
    latest: vi.fn(async () => session), get: vi.fn(async () => session),
    create: vi.fn(async () => session),
    turn: vi.fn(async (_session, input) => {
      session = { ...session, version: 2, design: readyDesign(), messages: [{ id: input.idempotencyKey, role: "user", content: input.message, createdAt: new Date().toISOString() }] };
      return session;
    }),
    generate: vi.fn(async () => { throw Object.assign(Error("definite rejection before admission"), { code: "AI_AGENT_INPUT_REVIEW_REQUIRED", statusCode: 422 }); }),
    generation: vi.fn(async () => { throw Object.assign(Error("no admitted task"), { code: "AI_AGENT_APP_NOT_FOUND", statusCode: 404 }); }),
  };
  const controller = createDesignerSessionController("diagnostic-only-account", designerTemplate, {});
  try {
    controller.activate(client);
    for (let i = 0; i < 30; i++) await Promise.resolve();
    await controller.submit("creative-v1", "Add a white circle");
    expect(controller.snapshot().uncertain).toBe(true);
    await controller.refresh();
    expect(controller.snapshot().uncertain).toBe(true);
    expect(controller.snapshot().generationTaskId).not.toBeNull();
    expect(client.generate).toHaveBeenCalledTimes(1);
    expect(client.generation).toHaveBeenCalledTimes(1);
    console.log("DIAGNOSTIC_CONFIRMED: explicit 422 rejection is displayed as uncertain; GET recovery cannot find an uncreated task.");
  } finally { controller.suspend(); vi.useRealTimers(); }
});
