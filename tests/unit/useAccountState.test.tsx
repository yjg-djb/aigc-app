import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useAccountState } from "../../src/app/features/shared/useAccountState";

const EMPTY_ITEMS: string[] = [];

describe("useAccountState", () => {
  it("hides the previous account value immediately when the account changes", () => {
    const { result, rerender } = renderHook(
      ({ accountKey }) => useAccountState(accountKey, () => EMPTY_ITEMS, EMPTY_ITEMS),
      { initialProps: { accountKey:"user-a" } },
    );

    act(() => result.current[1](["user-a-order"]));
    expect(result.current[0]).toEqual(["user-a-order"]);

    rerender({ accountKey:"user-b" });
    expect(result.current[0]).toEqual([]);

    act(() => result.current[1](["user-b-order"]));
    expect(result.current[0]).toEqual(["user-b-order"]);

    rerender({ accountKey:"user-a" });
    expect(result.current[0]).toEqual([]);
  });
});
