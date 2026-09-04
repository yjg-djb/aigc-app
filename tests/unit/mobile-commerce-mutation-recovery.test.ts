import { describe, expect, it, vi } from "vitest";

import { MobileApiError } from "../../apps/mobile/src/platform/network/apiError.ts";
import { refreshCommerceMutationAuthority } from "../../apps/mobile/src/shared/commerce/commerceMutationRecovery.ts";

describe("mobile commerce mutation recovery", () => {
  it("preserves an authority-read error code and trace for visible recovery", async () => {
    const readAuthority = vi.fn().mockRejectedValue(new MobileApiError({
      kind: "network",
      code: "NETWORK_UNAVAILABLE",
      message: "authority offline",
      traceId: "trace-authority-read",
    }));

    await expect(refreshCommerceMutationAuthority(readAuthority)).resolves.toEqual({
      status: "failure",
      failure: {
        status: "offline",
        code: "NETWORK_UNAVAILABLE",
        message: "authority offline",
        retryable: true,
        traceId: "trace-authority-read",
      },
    });
    expect(readAuthority).toHaveBeenCalledTimes(1);
  });

  it("returns the exact authoritative value after a successful reread", async () => {
    const authority = { version: "server-version-2" };
    const readAuthority = vi.fn().mockResolvedValue(authority);

    await expect(refreshCommerceMutationAuthority(readAuthority)).resolves.toEqual({
      status: "success",
      authority,
    });
    expect(readAuthority).toHaveBeenCalledTimes(1);
  });
});
