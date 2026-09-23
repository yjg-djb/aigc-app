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
it("accepts scanned work cursors with filtered rows, but rejects backward, duplicate and cross-source pages", () => {
  expect(decodeTryOnSourcePage({ items: [top], nextAfter: ids[2] }, "work").items).toEqual([top]);
  expect(decodeTryOnSourcePage({ items: [], nextAfter: ids[2] }, "work", ids[1]).nextAfter).toBe(ids[2]);
  expect(() => decodeTryOnSourcePage({ items: [], nextAfter: ids[0] }, "work", ids[1])).toThrow();
  expect(() => decodeTryOnSourcePage({ items: [top, top], nextAfter: null }, "work")).toThrow();
  expect(() => decodeTryOnSourcePage({ items: [bottom], nextAfter: null }, "work")).toThrow();
  expect(() => decodeTryOnSourcePage({ items: [bottom], nextAfter: ids[2] }, "favorite")).toThrow();
});
function fixture(read: (path: string, signal?: AbortSignal) => Promise<unknown> = async path =>
  path.includes("source=work") ? { items: [top], nextAfter: null } : path.includes("source=favorite") ? { items: [bottom], nextAfter: null }
    : path.includes("/sources?") ? { items: [], nextAfter: null } : path.includes(bottom.id) ? bottom : top) {
  const calls = vi.fn(read);
  const transport: AgentAppTransport = { async requestWithMetadata<T>(path, options) {
    const data = await calls(path, options?.signal);
    return { data: data as T, status: 200, requestId: null, traceId: null, idempotencyKey: null, idempotencyReplayed: null };
  } };
  const client = createAgentAppClient({ accountId: ids[7]!, transport, assertSessionBinding() {} });
  return { client, calls };
}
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
