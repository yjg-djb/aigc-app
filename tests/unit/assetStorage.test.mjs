import { describe, expect, it } from "vitest";
import {
  canonicalAssetReference,
  parsePrivateAssetReference,
  storageAssetUri,
} from "../../server/services/asset-storage.mjs";
import {
  isGenerationRetryable,
  isRetryableGenerationFailure,
  normalizeGenerationAdmissionError,
  publicGenerationJob,
} from "../../server/services/generation-jobs.mjs";

describe("private AI asset references", () => {
  it("keeps a stable storage URI instead of persisting a signed URL", () => {
    const reference = storageAssetUri("ai-assets", "products/job-1.webp");

    expect(reference).toBe("storage://ai-assets/products/job-1.webp");
    expect(parsePrivateAssetReference(reference)).toEqual({
      bucket: "ai-assets",
      path: "products/job-1.webp",
    });
    expect(canonicalAssetReference(reference)).toBe(reference);
  });

  it("does not treat another bucket as a private AI working asset", () => {
    expect(parsePrivateAssetReference(
      "storage://product-assets/products/public.webp",
    )).toBeNull();
  });
});

describe("generation task exposure", () => {
  it("only marks failed tasks as retryable and hides stored input", () => {
    const publicJob = publicGenerationJob({
      id: "job-1",
      user_id: "user-1",
      status: "failed",
      mode: "live",
      model: "image-model",
      prompt: "private prompt",
      input: { referenceImage:"private data" },
      image_url: null,
      error_message: "provider timeout",
      created_at: "2026-07-25T00:00:00.000Z",
      completed_at: "2026-07-25T00:01:00.000Z",
    });

    expect(isGenerationRetryable("failed")).toBe(true);
    expect(isGenerationRetryable("processing")).toBe(false);
    expect(isRetryableGenerationFailure({ statusCode:503 })).toBe(true);
    expect(isRetryableGenerationFailure({ statusCode:415 })).toBe(false);
    expect(publicJob).toEqual({
      generationId: "job-1",
      status: "failed",
      mode: "live",
      model: "image-model",
      imageUrl: null,
      errorMessage: "图像服务暂时未完成，请重试",
      retryable: true,
      createdAt: "2026-07-25T00:00:00.000Z",
      updatedAt: "2026-07-25T00:00:00.000Z",
      startedAt: undefined,
      cancelRequestedAt: undefined,
      attemptCount: 0,
      completedAt: "2026-07-25T00:01:00.000Z",
    });
    expect(publicJob).not.toHaveProperty("input");
    expect(publicJob).not.toHaveProperty("prompt");
  });

  it("maps database admission failures to safe client errors", () => {
    const throttled = normalizeGenerationAdmissionError({
      message: "AI_REQUEST_TOO_FAST",
      details: "2",
    });
    expect(throttled.statusCode).toBe(429);
    expect(throttled.code).toBe("AI_REQUEST_TOO_FAST");
    expect(throttled.retryAfterSeconds).toBe(2);
    expect(throttled.message).toBe("操作过快，请稍后再试");

    const conflict = normalizeGenerationAdmissionError({
      message: "AI_RETRY_NOT_ALLOWED",
    });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.code).toBe("AI_RETRY_NOT_ALLOWED");
  });
});
