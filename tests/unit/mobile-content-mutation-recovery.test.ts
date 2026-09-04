import { describe, expect, it, vi } from "vitest";

import { MobileApiError } from "../../apps/mobile/src/platform/network/apiError.ts";
import { refreshContentMutationAuthority } from "../../apps/mobile/src/shared/content/contentMutationRecovery.ts";
import { classifyContentMutationFailure } from "../../apps/mobile/src/shared/content/contentMutationState.ts";

describe("mobile content mutation recovery", () => {
  it("treats an overtaken interaction authority as a refresh conflict", () => {
    expect(classifyContentMutationFailure(new MobileApiError({
      kind: "protocol",
      code: "CONTENT_AUTHORITY_MISMATCH",
      message: "viewer state changed",
    }))).toMatchObject({ kind: "conflict", retryPolicy: "refresh" });

    expect(classifyContentMutationFailure(new MobileApiError({
      kind: "protocol",
      code: "CONTENT_COMMENT_AUTHORITY_MISMATCH",
      message: "comment is not visible yet",
    }))).toMatchObject({ kind: "error", retryPolicy: "same-key" });
  });

  it("preserves a failed content authority reread and its trace", async () => {
    const readAuthority = vi.fn().mockRejectedValue(new MobileApiError({
      kind: "authentication",
      status: 401,
      code: "SESSION_EXPIRED",
      message: "session expired",
      traceId: "trace-content-reread",
    }));
    await expect(refreshContentMutationAuthority(readAuthority)).resolves.toEqual({
      status: "failure",
      failure: {
        status: "authentication-required",
        code: "SESSION_EXPIRED",
        message: "session expired",
        retryable: false,
        traceId: "trace-content-reread",
      },
    });
  });

  it("returns the exact current content authority after a successful reread", async () => {
    const authority = { id: "content-1", viewer: { liked: false } };
    await expect(refreshContentMutationAuthority(vi.fn().mockResolvedValue(authority))).resolves.toEqual({ status: "success", authority });
  });
});
