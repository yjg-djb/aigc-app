import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { AgentTask } from "../src/shared/ai/agentClient";
import type { CreateTemplate } from "../src/features/create/CreatePanels";
const h = vi.hoisted(() => ({ detail: vi.fn(), active: true }));
vi.mock("../src/platform/navigation/ScreenFocus", () => {
  const client = {}, isActive = () => h.active;
  return { useScreenRequestGate: (enabled: boolean) => ({ client, active: enabled && h.active, revision: 0, isActive }) };
});
vi.mock("../src/shared/config/mobileRuntime", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://synthetic.invalid" } }));
vi.mock("../src/shared/catalog/publicCatalogRepository", () => ({ createPublicCatalogRepository: () => ({ getProductDetail: h.detail }) }));
import { useCreateViews } from "../src/features/create/useCreateViews";
import { isCanvasViewSwipe } from "../src/features/create/CreateViewSwipe";
const template = { id: "a", productId: "a", image: { uri: "https://synthetic.invalid/front.png" } } as CreateTemplate;
afterEach(() => { cleanup(); h.detail.mockReset(); h.active = true; });
const reply = (urls: string[]) => ({ value: { product: { coverUrl: urls[0], gallery: urls } } });

it("switches only real unique photos and wraps forward/back without a generation command", async () => {
  const front = template.image as { uri: string };
  h.detail.mockResolvedValue(reply([front.uri, "https://synthetic.invalid/back.png", front.uri]));
  const view = renderHook(() => useCreateViews(template, null, true));
  await act(async () => {});
  expect(view.result.current.count).toBe(2);
  act(() => view.result.current.select(-1)); expect(view.result.current.source).toEqual({ uri: "https://synthetic.invalid/back.png" });
  act(() => view.result.current.select(1)); expect(view.result.current.source).toEqual(front);
  expect(h.detail).toHaveBeenCalledOnce();
});
it("ignores stale galleries and exposes a retryable read failure without inventing views", async () => {
  let release!: (value: ReturnType<typeof reply>) => void;
  h.detail.mockImplementationOnce(() => new Promise(resolve => { release = resolve; })).mockRejectedValueOnce(Error("offline"));
  const view = renderHook(({ item }) => useCreateViews(item, null, true), { initialProps: { item: template } });
  view.rerender({ item: { ...template, id: "b", productId: "b", image: { uri: "https://synthetic.invalid/b.png" } } });
  await act(async () => release(reply(["https://synthetic.invalid/old.png"])));
  expect(view.result.current.source).toEqual({ uri: "https://synthetic.invalid/b.png" });
  expect(view.result.current.error).toBe(true); expect(view.result.current.count).toBe(1);
  h.detail.mockResolvedValue(reply(["https://synthetic.invalid/b.png", "https://synthetic.invalid/b-back.png"]));
  await act(async () => view.result.current.retry());
  expect(view.result.current.count).toBe(2); expect(view.result.current.error).toBe(false);
});
it("never uses template galleries as alternate views of a generated work", async () => {
  const task = { id: "work", taskVersion: 1, state: "completed", assets: [{ id: "design", kind: "design" }, { id: "poster", kind: "poster" }] } as AgentTask;
  const view = renderHook(() => useCreateViews(template, task, true));
  await act(async () => {});
  expect(view.result.current.count).toBe(1); expect(view.result.current.assetId).toBe("design");
  expect(h.detail).not.toHaveBeenCalled();
});
it.each([[2,0,150,1], [60,50,150,1], [60,0,8,1], [60,0,384,1], [60,0,150,2], [0,60,150,1]])("preserves taps, vertical scroll, system edges and multitouch (%s,%s)", (dx,dy,x,touches) => {
  expect(isCanvasViewSwipe(dx,dy,x,390,touches)).toBe(false);
});
it("recognizes deliberate horizontal intent in both directions", () => {
  expect(isCanvasViewSwipe(60,5,150,390,1)).toBe(true); expect(isCanvasViewSwipe(-60,5,150,390,1)).toBe(true);
});
