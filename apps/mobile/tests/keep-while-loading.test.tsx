import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { useKeepWhileLoading } from "../src/shared/api/useKeepWhileLoading.ts";

type State = { readonly status: "loading" } | { readonly status: "content"; readonly items: readonly string[] } | { readonly status: "error" };
const loading: State = { status: "loading" };
const run = (initial: { state: State; identity: string }) => renderHook(({ state, identity }) => useKeepWhileLoading(state, identity,
  value => value.status === "loading", value => value.status === "content"), { initialProps: initial });

it("keeps the last result on screen while the same request is read again, then shows the fresh one", () => {
  const first: State = { status: "content", items: ["a"] };
  const hook = run({ state: first, identity: "store-1" });
  expect(hook.result.current).toEqual({ state: first, revalidating: false });
  act(() => hook.rerender({ state: loading, identity: "store-1" }));  // Back from a product: re-read.
  expect(hook.result.current).toEqual({ state: first, revalidating: true });
  const fresh: State = { status: "content", items: ["b"] };
  act(() => hook.rerender({ state: fresh, identity: "store-1" }));
  expect(hook.result.current).toEqual({ state: fresh, revalidating: false });
});

it("never reuses a result for another request, after an error, or before any result", () => {
  const hook = run({ state: loading, identity: "store-1" });
  expect(hook.result.current).toEqual({ state: loading, revalidating: false });  // Nothing shown yet: loading.
  act(() => hook.rerender({ state: { status: "content", items: ["a"] }, identity: "store-1" }));
  act(() => hook.rerender({ state: loading, identity: "store-2" }));          // Another store: no stale rows.
  expect(hook.result.current).toEqual({ state: loading, revalidating: false });
  act(() => hook.rerender({ state: { status: "content", items: ["c"] }, identity: "store-2" }));
  const failed: State = { status: "error" };
  act(() => hook.rerender({ state: failed, identity: "store-2" }));
  expect(hook.result.current.state).toBe(failed);                             // A failure is shown, not hidden.
  act(() => hook.rerender({ state: loading, identity: "store-2" }));
  expect(hook.result.current).toEqual({ state: loading, revalidating: false });
});
