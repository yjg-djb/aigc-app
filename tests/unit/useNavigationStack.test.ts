import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useNavigationStack } from "../../src/app/navigation/useNavigationStack";

type TestRoute =
  | { view: "product"; data: { id: number } }
  | { view: "checkout"; data: { itemIds: number[] } };

describe("useNavigationStack", () => {
  it("pushes routes and restores the previous route when popping", () => {
    const { result } = renderHook(() => useNavigationStack<TestRoute>());

    act(() => result.current.push({ view: "product", data: { id: 7 } }));
    expect(result.current.route).toEqual({ view: "product", data: { id: 7 } });
    expect(result.current.historyDepth).toBe(0);

    act(() => result.current.push({ view: "checkout", data: { itemIds: [7] } }));
    expect(result.current.route?.view).toBe("checkout");
    expect(result.current.historyDepth).toBe(1);

    act(() => result.current.pop());
    expect(result.current.route).toEqual({ view: "product", data: { id: 7 } });
    expect(result.current.historyDepth).toBe(0);
  });

  it("replaces the current route without adding history and can clear the stack", () => {
    const { result } = renderHook(() => useNavigationStack<TestRoute>());

    act(() => result.current.push({ view: "product", data: { id: 3 } }));
    act(() => result.current.replace({ view: "checkout", data: { itemIds: [3] } }));

    expect(result.current.route?.view).toBe("checkout");
    expect(result.current.historyDepth).toBe(0);

    act(() => result.current.clear());
    expect(result.current.route).toBeNull();
    expect(result.current.historyDepth).toBe(0);
  });
});
