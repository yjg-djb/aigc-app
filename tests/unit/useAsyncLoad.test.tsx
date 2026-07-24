import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useAsyncLoad } from "../../src/app/hooks/useAsyncLoad";

describe("useAsyncLoad", () => {
  it("runs an enabled loader after the effect is established", async () => {
    const load = vi.fn();

    renderHook(() => useAsyncLoad(load));

    await waitFor(() => expect(load).toHaveBeenCalledOnce());
  });

  it("waits for enablement and reloads when the key changes", async () => {
    const load = vi.fn();
    const { rerender } = renderHook(
      ({ enabled, reloadKey }) => useAsyncLoad(load, enabled, reloadKey),
      { initialProps: { enabled: false, reloadKey: "anonymous" } },
    );

    expect(load).not.toHaveBeenCalled();

    rerender({ enabled: true, reloadKey: "user-a" });
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1));

    rerender({ enabled: true, reloadKey: "user-b" });
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  });
});
