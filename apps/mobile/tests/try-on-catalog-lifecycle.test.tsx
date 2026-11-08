import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { createAgentAppClient } from "../src/shared/ai/agentClient/client.ts";
import type { AgentAppTransport, TryOnSourceItem } from "../src/shared/ai/agentClient/index.ts";
import { useTryOnCatalog, visibleTryOnItems } from "../src/features/studio/useTryOnCatalog.ts";
import { useTryOnSourceImage } from "../src/features/studio/useTryOnSourceImage.ts";
import { agentWorkspaceError } from "../src/features/agents/useAgentWorkspace.ts";
import { agentWorkspaceCopy } from "../src/shared/messages/agentWorkspace.ts";
import { decodeTryOnSourcePage } from "../src/shared/ai/agentClient/tryOn.ts";

afterEach(cleanup);
it("distinguishes a read failure or removed source from an uncertain paid write", () => {
  expect(agentWorkspaceError(Error("decode failed"), "read")).toBe(agentWorkspaceCopy.error.read);
  expect(agentWorkspaceError(Error("receipt lost"))).toBe(agentWorkspaceCopy.error.generic);
  expect(agentWorkspaceError({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE" }, "read")).toBe(agentWorkspaceCopy.error.sourceUnavailable);
  expect(agentWorkspaceError({ code: "AI_SAFETY_ACCEPTANCE_REQUIRED" })).toBe(agentWorkspaceCopy.error.serviceNotReady);
});
it("removes expired or deleted works but retains unsupported shop items with their explanation", () => {
  const removed = { ...top, slot: null, contentPath: null, unavailableReason: "AI_TRY_ON_SOURCE_UNAVAILABLE" };
  const unsupported = { ...bottom, slot: null, contentPath: null, unavailableReason: "AI_TRY_ON_SLOT_UNAVAILABLE" };
  expect(visibleTryOnItems([removed, top, unsupported])).toEqual([top, unsupported]);
});
const ids = Array.from({ length: 8 }, (_, i) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`);
const garment = (source: TryOnSourceItem["source"], id: string, slot: TryOnSourceItem["slot"]): TryOnSourceItem => ({
  source, id, garmentKey: id, productId: null, variantId: null, title: id, slot,
  contentPath: `/api/ai/try-on/sources/${source}/${id}/content`, unavailableReason: null,
});
const top = garment("work", ids[0]!, "top"), bottom = garment("favorite", ids[1]!, "bottom");
it("accepts opaque work cursors with filtered rows, but rejects stationary, duplicate and cross-source pages", () => {
  expect(decodeTryOnSourcePage({ items: [top], nextAfter: ids[2] }, "work").items).toEqual([top]);
  expect(decodeTryOnSourcePage({ items: [], nextAfter: ids[2] }, "work", ids[1]).nextAfter).toBe(ids[2]);
  expect(decodeTryOnSourcePage({ items: [], nextAfter: ids[0] }, "work", ids[1]).nextAfter).toBe(ids[0]);
  expect(() => decodeTryOnSourcePage({ items: [], nextAfter: ids[1] }, "work", ids[1])).toThrow();
  expect(() => decodeTryOnSourcePage({ items: [top, top], nextAfter: null }, "work")).toThrow();
  expect(() => decodeTryOnSourcePage({ items: [bottom], nextAfter: null }, "work")).toThrow();
  expect(() => decodeTryOnSourcePage({ items: [bottom], nextAfter: ids[2] }, "favorite")).toThrow();
});
it("preserves the server's completion order without sorting work UUIDs in either direction", () => {
  const items = [garment("work", ids[5]!, "top"), top, garment("work", ids[4]!, "top")];
  expect(decodeTryOnSourcePage({ items, nextAfter: ids[4] }, "work").items).toEqual(items);
  expect(decodeTryOnSourcePage({ items: [items[2]], nextAfter: null }, "work", ids[0]).items).toEqual([items[2]]);
  expect(() => decodeTryOnSourcePage({ items: [items[0], top, items[0]], nextAfter: null }, "work")).toThrow();
  expect(() => decodeTryOnSourcePage({ items, nextAfter: ids[0] }, "work")).toThrow();
  expect(() => decodeTryOnSourcePage({ items: [top], nextAfter: null }, "work", ids[0])).toThrow();
});
it("requires a full work page cursor to match its final scanned row", () => {
  const items = Array.from({ length: 50 }, (_, i) => garment("work", `00000000-0000-4000-8000-${String(100 - i).padStart(12, "0")}`, "top"));
  expect(decodeTryOnSourcePage({ items, nextAfter: items.at(-1)!.id }, "work").items).toEqual(items);
  expect(() => decodeTryOnSourcePage({ items, nextAfter: ids[0] }, "work")).toThrow();
  expect(() => decodeTryOnSourcePage({ items: [...items, top], nextAfter: null }, "work")).toThrow();
});
it.each(["favorite", "cart"] as const)("retains UUID ordering and exact full-page cursors for %s", source => {
  const items = Array.from({ length: 50 }, (_, i) => garment(source, `00000000-0000-4000-8000-${String(100 + i).padStart(12, "0")}`, "top"));
  expect(decodeTryOnSourcePage({ items, nextAfter: items.at(-1)!.id }, source).items).toEqual(items);
  expect(() => decodeTryOnSourcePage({ items: [...items].reverse(), nextAfter: null }, source)).toThrow();
  expect(() => decodeTryOnSourcePage({ items, nextAfter: ids[0] }, source)).toThrow();
  expect(() => decodeTryOnSourcePage({ items: items.slice(0, 1), nextAfter: items[0]!.id }, source)).toThrow();
  expect(() => decodeTryOnSourcePage({ items: [items[0]], nextAfter: null }, source, items[1]!.id)).toThrow();
});
function fixture(read: (path: string, signal?: AbortSignal) => Promise<unknown> = async path =>
  path.includes("source=work") ? { items: [top], nextAfter: null } : path.includes("source=favorite") ? { items: [bottom], nextAfter: null }
    : path.includes("/sources?") ? { items: [], nextAfter: null } : path.includes(bottom.id) ? bottom : top) {
  const calls = vi.fn(read);
  const transport: AgentAppTransport = { async requestWithMetadata<T>(path: string, options: Parameters<AgentAppTransport["requestWithMetadata"]>[1]) {
    const data = await calls(path, options?.signal);
    return { data: data as T, status: 200, requestId: null, traceId: null, idempotencyKey: null, idempotencyReplayed: null };
  } };
  const client = createAgentAppClient({ accountId: ids[7]!, transport, assertSessionBinding() {} });
  return { client, calls };
}
it("rejects rapid conflicting additions against the latest selection before React rerenders", async () => {
  const f = fixture(), otherTop = garment("work", ids[2]!, "top");
  const hook = renderHook(() => useTryOnCatalog(f.client, "session"));
  await waitFor(() => expect(hook.result.current.pages.work.loading).toBe(false));
  let first: unknown, second: unknown;
  act(() => { first = hook.result.current.toggle(top); second = hook.result.current.toggle(otherTop); });
  expect(first).toBe("add"); expect(second).toBe("conflict");
  expect(hook.result.current.selectedItems).toEqual([top]);
});
it("refuses replacement after the candidate is changed or removed while confirmation is open", async () => {
  const candidate = garment("work", ids[2]!, "top");
  let workItems = [top, candidate];
  const f = fixture(async path => ({ items: path.includes("source=work") ? workItems : [], nextAfter: null }));
  const hook = renderHook(() => useTryOnCatalog(f.client, "session"));
  await waitFor(() => expect(hook.result.current.pages.work.loading).toBe(false));
  act(() => { hook.result.current.toggle(top); });
  const version = hook.result.current.selectionVersion();
  workItems = [top, { ...candidate, title: "changed source" }];
  act(() => hook.result.current.refresh());
  await waitFor(() => expect(hook.result.current.pages.work.items[1]?.title).toBe("changed source"));
  let outcome: unknown;
  act(() => { outcome = hook.result.current.replace(candidate, version); });
  expect(outcome).toBe("stale"); expect(hook.result.current.selectedItems).toEqual([top]);
  workItems = [top];
  act(() => hook.result.current.refresh());
  await waitFor(() => expect(hook.result.current.pages.work.items).toHaveLength(1));
  act(() => { outcome = hook.result.current.replace(candidate, version); });
  expect(outcome).toBe("stale"); expect(hook.result.current.selectedItems).toEqual([top]);
});
it("refuses a stale replacement after the account session changes", async () => {
  const candidate = garment("work", ids[2]!, "top");
  const f = fixture(async path => ({ items: path.includes("source=work") ? [top, candidate] : [], nextAfter: null }));
  const hook = renderHook(({ binding }) => useTryOnCatalog(f.client, binding), { initialProps: { binding: "account-a" } });
  await waitFor(() => expect(hook.result.current.pages.work.loading).toBe(false));
  act(() => { hook.result.current.toggle(top); });
  const version = hook.result.current.selectionVersion(), oldReplace = hook.result.current.replace;
  hook.rerender({ binding: "account-b" });
  let outcome: unknown;
  act(() => { outcome = oldReplace(candidate, version); });
  expect(outcome).toBe("inactive"); expect(hook.result.current.selectedItems).toEqual([]);
});
it("keeps one outfit across the three tabs and a focus return, then clears it for a different session", async () => {
  const f = fixture();
  const hook = renderHook(({ client, binding }) => useTryOnCatalog(client, binding), {
    initialProps: { client: f.client as typeof f.client | null, binding: "first-session" },
  });
  await waitFor(() => expect(hook.result.current.pages.work.loading).toBe(false));
  act(() => { hook.result.current.toggle(top); hook.result.current.changeSource("favorite"); });
  act(() => { hook.result.current.toggle(bottom); hook.result.current.changeSource("cart"); });
  expect(hook.result.current.selectedItems).toEqual([top, bottom]);
  hook.rerender({ client: null, binding: "first-session" });
  hook.rerender({ client: f.client, binding: "first-session" });
  await waitFor(() => expect(hook.result.current.pages.work.loading).toBe(false));
  expect(hook.result.current.selectedItems).toEqual([top, bottom]);
  hook.rerender({ client: fixture().client, binding: "second-session" });
  expect(hook.result.current.selectedItems).toEqual([]);
  expect(f.calls.mock.calls.every(([path]) => path.includes("/sources?"))).toBe(true);
});
it("does not replace a fresh user selection with a late task-recovery response", async () => {
  let finish!: (value: unknown) => void;
  const f = fixture(async path => path.includes("/sources?") ? { items: [], nextAfter: null } : new Promise(resolve => { finish = resolve; }));
  const hook = renderHook(() => useTryOnCatalog(f.client, "session"));
  await waitFor(() => expect(hook.result.current.pages.work.loading).toBe(false));
  let recovery!: Promise<void>;
  act(() => { recovery = hook.result.current.restore([{ source: top.source, id: top.id, slot: "top" }]); });
  act(() => { hook.result.current.toggle(bottom); });
  await act(async () => { finish(top); await recovery; });
  expect(hook.result.current.selectedItems).toEqual([bottom]);
});
it("drops source-list responses from a disposed account lease even when the transport ignores abort", async () => {
  let oldReply!: (value: unknown) => void;
  const old = fixture(async path => path.includes("source=work") ? new Promise(resolve => { oldReply = resolve; }) : { items: [], nextAfter: null });
  const current = fixture(async () => ({ items: [bottom], nextAfter: null }));
  const hook = renderHook(({ client, binding }) => useTryOnCatalog(client, binding), { initialProps: { client: old.client, binding: "old" } });
  hook.rerender({ client: current.client, binding: "current" });
  await act(async () => { oldReply({ items: [top], nextAfter: null }); });
  expect(hook.result.current.pages.work.items).toEqual([]);
  expect(old.calls.mock.calls[0]?.[1]?.aborted).toBe(true);
});
it("discards private preview bytes after leaving the canvas and never accepts its late reply", async () => {
  let finish!: (value: unknown) => void;
  const f = fixture(async () => new Promise(resolve => { finish = resolve; }));
  const hook = renderHook(({ client }) => useTryOnSourceImage(client, top), { initialProps: { client: f.client as typeof f.client | null } });
  await waitFor(() => expect(f.calls).toHaveBeenCalledTimes(1));
  hook.rerender({ client: null });
  await act(async () => { finish({ uri: "data:image/png;base64,iVBORw0KGgo=", contentType: "image/png", byteLength: 8,
    expiresAt: new Date(Date.now() + 60000).toISOString() }); });
  expect(hook.result.current.preview).toBeUndefined();
  expect(hook.result.current.error).toBeUndefined();
  expect(f.calls.mock.calls[0]?.[1]?.aborted).toBe(true);
});

it("loads recent works through filtered continuation pages while retaining the exact selection", async () => {
  const first = garment("work", ids[6]!, "top"), second = garment("work", ids[4]!, "bottom");
  const f = fixture(async path => {
    const params = new URL(path, "https://synthetic.invalid").searchParams;
    if (params.get("source") !== "work") return { items: [], nextAfter: null };
    if (params.get("after") === ids[3]) return { items: [], nextAfter: ids[1] };
    if (params.get("after") === ids[1]) return { items: [top], nextAfter: null };
    return { items: [first, second], nextAfter: ids[3] };
  });
  const hook = renderHook(() => useTryOnCatalog(f.client, "ordered-work-session"));
  await waitFor(() => expect(hook.result.current.pages.work.loading).toBe(false));
  expect(hook.result.current.pages.work).toMatchObject({ items: [first, second], error: null });
  act(() => hook.result.current.toggle(first));
  await act(() => hook.result.current.more("work"));
  expect(hook.result.current.pages.work).toMatchObject({ items: [first, second], nextAfter: ids[1], error: null });
  await act(() => hook.result.current.more("work"));
  expect(hook.result.current.pages.work).toMatchObject({ items: [first, second, top], nextAfter: null, error: null });
  expect(hook.result.current.selectedItems).toEqual([first]);
  const reads = f.calls.mock.calls.filter(([path]) => path.includes("source=work"));
  expect(reads.map(([path]) => new URL(path, "https://synthetic.invalid").searchParams.get("after"))).toEqual([null, ids[3], ids[1]]);
});
