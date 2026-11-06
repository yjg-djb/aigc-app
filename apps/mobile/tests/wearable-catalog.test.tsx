import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useWearableCatalog } from "../src/features/studio/useWearableCatalog.ts";
import type { AgentWorkspaceClient } from "../src/features/agents/useAgentWorkspace.ts";
import type { WearableSourceItem } from "../src/shared/ai/agentClient/wearable.ts";

afterEach(cleanup);
const item = (id: string, slot: WearableSourceItem["slot"]): WearableSourceItem => ({ source: "favorite", id,
  productKey: id, productId: id, variantId: null, title: id, slot, contentPath: `/private/${id}`, unavailableReason: null });
function mockClient(items: readonly WearableSourceItem[]) {
  return { wearableSources: vi.fn(async (source: string) => ({ items: source === "favorite" ? items : [], nextAfter: null })),
    wearableSource: vi.fn(async (_source: string, id: string) => items.find(item => item.id === id)!) } as unknown as AgentWorkspaceClient;
}
describe("wearable catalog account and selection lifecycle", () => {
  it("keeps first selection, blocks overlapping items, and confirms a versioned replacement", async () => {
    const shirt = item("shirt", "top"), ring = item("ring", "hand"), other = item("other", "hand"), client = mockClient([shirt, ring, other]);
    const hook = renderHook(() => useWearableCatalog(client, "owner-a", true));
    await waitFor(() => expect(hook.result.current.pages.favorite.loading).toBe(false));
    act(() => { expect(hook.result.current.toggle(shirt)).toBe("add"); expect(hook.result.current.toggle(ring)).toBe("add"); });
    expect(hook.result.current.selectedItems.map(value => value.id)).toEqual(["shirt", "ring"]);
    const version = hook.result.current.selectionVersion();
    act(() => { expect(hook.result.current.toggle(other)).toBe("conflict"); });
    act(() => { expect(hook.result.current.replace(other, version + 1)).toBe("stale"); });
    act(() => { expect(hook.result.current.replace(other, version)).toBe("replaced"); });
    expect(hook.result.current.selectedItems.map(value => value.id)).toEqual(["shirt", "other"]);
    act(() => hook.result.current.remove("shirt"));
    expect(hook.result.current.selectedItems.map(value => value.id)).toEqual(["other"]);
  });
  it("does not allow stale page objects to change selection after refresh", async () => {
    const ring = item("ring", "hand"), client = mockClient([ring]);
    const hook = renderHook(() => useWearableCatalog(client, "owner-a", true));
    await waitFor(() => expect(hook.result.current.pages.favorite.loading).toBe(false));
    act(() => { expect(hook.result.current.toggle({ ...ring, title: "changed" })).toBe("stale"); });
    expect(hook.result.current.selectedItems).toEqual([]);
  });
  it("discards a prior account's late pages and clears selection immediately", async () => {
    let finish!: (value: { items: readonly WearableSourceItem[]; nextAfter: null }) => void;
    const delayed = new Promise<{ items: readonly WearableSourceItem[]; nextAfter: null }>(resolve => { finish = resolve; });
    const first = { wearableSources: vi.fn(() => delayed) } as unknown as AgentWorkspaceClient;
    const second = mockClient([item("new", "ear")]);
    const hook = renderHook(({ client, binding }) => useWearableCatalog(client, binding, true),
      { initialProps: { client: first, binding: "owner-a" } });
    hook.rerender({ client: second, binding: "owner-b" });
    await waitFor(() => expect(hook.result.current.pages.favorite.loading).toBe(false));
    await act(async () => finish({ items: [item("old", "hand")], nextAfter: null }));
    expect(hook.result.current.pages.favorite.items.map(value => value.id)).toEqual(["new"]);
    expect(hook.result.current.selectedItems).toEqual([]);
  });
});
