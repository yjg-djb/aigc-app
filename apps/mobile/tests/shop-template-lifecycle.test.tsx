import { StrictMode, Suspense, startTransition, useLayoutEffect, type ReactNode } from "react";
import { act, cleanup, render, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus";
import { resetShopTemplatesCacheForTest, useShopTemplates } from "../src/features/create/useShopTemplates";
import { AppState } from "./native-test-boundary";

const requests = vi.hoisted(() => ({ templates: vi.fn(), products: vi.fn() }));
vi.mock("../src/shared/catalog/publicCatalogRepository", () => ({ createPublicCatalogRepository: () => ({ listProductPage: requests.products }) }));
vi.mock("../src/shared/ai/designerWorkspaceClient", () => ({ createDesignerWorkspaceClient: () => ({ templates: requests.templates }) }));
vi.mock("../src/shared/config/mobileRuntime", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://synthetic.invalid" } }));

const accountA = "synthetic-template-account-A", accountB = "synthetic-template-account-B";
const item = (number: number) => ({ id: `80000000-0000-4000-8000-${String(number).padStart(12, "0")}`,
  title: `template ${number}`, productType: "服装", storeName: "synthetic store", coverUrl: `https://synthetic.invalid/${number}.png` });
const page = (numbers: number[], nextCursor: string | null = null) => ({ items: numbers.map(item), nextCursor });
type Page = ReturnType<typeof page>;
function deferred() {
  let resolve!: (value: Page) => void, reject!: (error: Error) => void;
  const promise = new Promise<Page>((accept, fail) => { resolve = accept; reject = fail; });
  return { promise, resolve, reject };
}
const flush = async () => { await act(async () => { for (let turn = 0; turn < 20; turn++) await Promise.resolve(); }); };
let focused = true;
function Focus({ children }: { children: ReactNode }) { return <ScreenFocusContext.Provider value={focused}>{children}</ScreenFocusContext.Provider>; }
beforeEach(() => { resetShopTemplatesCacheForTest(); focused = true; AppState.currentState = "active"; requests.templates.mockReset(); requests.products.mockReset(); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

it.each(["filter", "search"] as const)("fences retained pagination after a committed %s change", async change => {
  requests.templates.mockResolvedValueOnce(page([1], "old-cursor")).mockResolvedValueOnce(page([2], "new-cursor")).mockResolvedValue(page([3]));
  const hook = renderHook(() => useShopTemplates(true, accountA));
  await waitFor(() => expect(hook.result.current.items.map(row => row.id)).toEqual([item(1).id]));
  const oldMore = hook.result.current.more;
  if (change === "filter") act(() => hook.result.current.setMode("saved"));
  else {
    vi.useFakeTimers();
    act(() => hook.result.current.setQuery("new search"));
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    vi.useRealTimers();
  }
  await waitFor(() => expect(hook.result.current.items.map(row => row.id)).toEqual([item(2).id]));
  await act(async () => { await oldMore(); });
  expect(requests.templates).toHaveBeenCalledTimes(2);
  expect(hook.result.current.items.map(row => row.id)).toEqual([item(2).id]);
  expect(hook.result.current.nextCursor).toBe("new-cursor");
});

it("fences retained retry and shuffle callbacks from previous filters", async () => {
  vi.spyOn(Math, "random").mockReturnValue(0);
  requests.templates.mockRejectedValueOnce(Error("synthetic first read failed")).mockResolvedValue(page([2, 3, 4]));
  const hook = renderHook(() => useShopTemplates(true, accountA));
  await waitFor(() => expect(hook.result.current.error).not.toBeNull());
  const old = hook.result.current;
  act(() => hook.result.current.setMode("saved"));
  await waitFor(() => expect(hook.result.current.items).toHaveLength(3));
  const expected = hook.result.current.items.map(row => row.id);
  act(() => old.shuffle());
  expect(hook.result.current.items.map(row => row.id)).toEqual(expected);
  act(() => old.retry()); await flush();
  expect(requests.templates).toHaveBeenCalledTimes(2);
  expect(hook.result.current.items.map(row => row.id)).toEqual(expected);
});

it("does not let an old failed page or finally unlock a new scope's in-flight page", async () => {
  const oldPage = deferred(), newPage = deferred();
  requests.templates.mockResolvedValueOnce(page([1], "old-cursor")).mockImplementationOnce(() => oldPage.promise)
    .mockResolvedValueOnce(page([2], "new-cursor")).mockImplementationOnce(() => newPage.promise);
  const hook = renderHook(() => useShopTemplates(true, accountA));
  await waitFor(() => expect(hook.result.current.items).toHaveLength(1));
  let oldPending!: Promise<void>, newPending!: Promise<void>;
  act(() => { oldPending = hook.result.current.more(); });
  act(() => hook.result.current.setMode("saved"));
  await waitFor(() => expect(hook.result.current.items.map(row => row.id)).toEqual([item(2).id]));
  act(() => { newPending = hook.result.current.more(); });
  await act(async () => { oldPage.reject(Error("synthetic old failure")); await oldPending; });
  expect(hook.result.current.loading).toBe(true); expect(hook.result.current.error).toBeNull();
  await act(async () => { await hook.result.current.more(); });
  expect(requests.templates).toHaveBeenCalledTimes(4);
  await act(async () => { newPage.resolve(page([3])); await newPending; });
  expect(hook.result.current.items.map(row => row.id)).toEqual([item(2).id, item(3).id]);
  expect(hook.result.current.loading).toBe(false); expect(hook.result.current.error).toBeNull();
});

it.each(["background", "disabled"] as const)("returns no old private templates when the account changes while %s", async inactive => {
  requests.templates.mockResolvedValue(page([1], "private-cursor"));
  const hook = renderHook(({ owner, enabled }) => useShopTemplates(enabled, owner), { initialProps: { owner: accountA, enabled: true }, wrapper: Focus });
  act(() => hook.result.current.setMode("saved"));
  await waitFor(() => expect(hook.result.current.items).toHaveLength(1));
  const old = hook.result.current;
  if (inactive === "background") focused = false;
  hook.rerender({ owner: accountB, enabled: inactive !== "disabled" });
  expect(hook.result.current.items).toEqual([]); expect(hook.result.current.nextCursor).toBeNull();
  expect(hook.result.current.loading).toBe(false);
  const calls = requests.templates.mock.calls.length;
  act(() => { old.retry(); old.shuffle(); });
  await act(async () => { await old.more(); });
  expect(requests.templates).toHaveBeenCalledTimes(calls);
  requests.templates.mockResolvedValueOnce(page([2])); focused = true;
  hook.rerender({ owner: accountB, enabled: true });
  await waitFor(() => expect(hook.result.current.items.map(row => row.id)).toEqual([item(2).id]));
});

it("drops private templates immediately on visitor replacement without reading private filters", async () => {
  requests.templates.mockResolvedValue(page([1]));
  const hook = renderHook<ReturnType<typeof useShopTemplates>, { owner: string | undefined }>(({ owner }) => useShopTemplates(true, owner), { initialProps: { owner: accountA }, wrapper: Focus });
  act(() => hook.result.current.setMode("following"));
  await waitFor(() => expect(hook.result.current.items).toHaveLength(1));
  focused = false; hook.rerender({ owner: undefined });
  expect(hook.result.current.requiresLogin).toBe(true); expect(hook.result.current.items).toEqual([]);
  const calls = requests.templates.mock.calls.length;
  focused = true; hook.rerender({ owner: undefined }); await flush();
  expect(requests.templates).toHaveBeenCalledTimes(calls); expect(hook.result.current.loading).toBe(false);
});

it("does not revive old local or network callbacks after the same account becomes active again", async () => {
  vi.spyOn(Math, "random").mockReturnValue(0);
  requests.templates.mockResolvedValueOnce(page([1], "old-cursor")).mockResolvedValue(page([2, 3], "new-cursor"));
  const hook = renderHook(({ enabled }) => useShopTemplates(enabled, accountA), { initialProps: { enabled: true } });
  await waitFor(() => expect(hook.result.current.items).toHaveLength(1));
  const old = hook.result.current;
  hook.rerender({ enabled: false });
  act(() => { old.shuffle(); old.retry(); });
  expect(hook.result.current.items).toEqual([]); expect(requests.templates).toHaveBeenCalledTimes(1);
  hook.rerender({ enabled: true });
  await waitFor(() => expect(hook.result.current.items).toHaveLength(2));
  act(() => { old.shuffle(); old.retry(); });
  await act(async () => { await old.more(); });
  expect(hook.result.current.items.map(row => row.id)).toEqual([item(2).id, item(3).id]);
  expect(requests.templates).toHaveBeenCalledTimes(2);
});

it("keeps only the live StrictMode effect owner and accepts its later pages", async () => {
  const reads: ReturnType<typeof deferred>[] = [];
  requests.templates.mockImplementation(() => { const read = deferred(); reads.push(read); return read.promise; });
  const hook = renderHook(() => useShopTemplates(true, accountA), { wrapper: ({ children }) => <StrictMode>{children}</StrictMode> });
  expect(reads).toHaveLength(2);
  await act(async () => reads[1]!.resolve(page([2], "live-cursor")));
  await act(async () => reads[0]!.resolve(page([1], "obsolete-cursor")));
  expect(hook.result.current.items.map(row => row.id)).toEqual([item(2).id]);
  let pending!: Promise<void>;
  act(() => { pending = hook.result.current.more(); });
  expect(requests.templates.mock.calls[2]).toEqual(["recommended", "", "live-cursor"]);
  await act(async () => { reads[2]!.resolve(page([3])); await pending; });
  expect(hook.result.current.items.map(row => row.id)).toEqual([item(2).id, item(3).id]);
});

it("does not revive callbacks captured by the first StrictMode consumer layout effect", async () => {
  vi.spyOn(Math, "random").mockReturnValue(0);
  const firstRead = deferred(), liveRead = deferred();
  const observed = vi.fn<(value: ReturnType<typeof useShopTemplates>) => void>();
  requests.templates.mockImplementationOnce(() => firstRead.promise).mockImplementationOnce(() => liveRead.promise).mockResolvedValue(page([4]));
  const hook = renderHook(() => {
    const catalog = useShopTemplates(true, accountA);
    useLayoutEffect(() => { observed(catalog); }, [catalog]);
    return catalog;
  }, { wrapper: ({ children }) => <StrictMode>{children}</StrictMode> });
  const firstEffect = observed.mock.calls[0]![0];
  expect(requests.templates).toHaveBeenCalledTimes(2);
  await act(async () => liveRead.resolve(page([2, 3], "live-cursor")));
  await act(async () => { await firstEffect.more(); });
  expect(requests.templates).toHaveBeenCalledTimes(2);
  act(() => { firstEffect.shuffle(); firstEffect.retry(); }); await flush();
  expect(requests.templates).toHaveBeenCalledTimes(2);
  expect(hook.result.current.items.map(row => row.id)).toEqual([item(2).id, item(3).id]);
  await act(async () => firstRead.resolve(page([1])));
  expect(hook.result.current.items.map(row => row.id)).toEqual([item(2).id, item(3).id]);
});

it("does not let a suspended, uncommitted filter replace the visible request owner", async () => {
  const blocked = new Promise<never>(() => undefined);
  const observed = vi.fn<(value: ReturnType<typeof useShopTemplates>) => void>();
  const committed = () => observed.mock.calls.findLast(([value]) => value.mode === "recommended")![0];
  const suspended = () => observed.mock.calls.findLast(([value]) => value.mode === "saved")![0];
  requests.templates.mockResolvedValueOnce(page([1], "visible-cursor")).mockResolvedValue(page([2]));
  function Probe() {
    const catalog = useShopTemplates(true, accountA);
    observed(catalog);
    if (catalog.mode === "saved") throw blocked;
    return <div data-testid="visible-items">{catalog.items.map(row => row.id).join(",")}</div>;
  }
  const view = render(<Suspense fallback={<div>pending filter</div>}><Probe /></Suspense>);
  await waitFor(() => expect(committed().items).toHaveLength(1));
  act(() => startTransition(() => committed().setMode("saved")));
  expect(suspended().mode).toBe("saved"); expect(view.getByTestId("visible-items").textContent).toBe(item(1).id);
  expect(requests.templates).toHaveBeenCalledTimes(1);
  await act(async () => { await suspended().more(); });
  expect(requests.templates).toHaveBeenCalledTimes(1);
  await act(async () => { await committed().more(); });
  expect(requests.templates.mock.calls[1]).toEqual(["recommended", "", "visible-cursor"]);
  expect(view.getByTestId("visible-items").textContent).toBe(`${item(1).id},${item(2).id}`);
  act(() => startTransition(() => committed().setMode("recommended"))); await flush();
  expect(requests.templates).toHaveBeenCalledTimes(2);
  expect(committed().items.map(row => row.id)).toEqual([item(1).id, item(2).id]);
});

// User decision 2026-11-09 (flash on tab return): the same account and query keep their templates on screen while the
// fresh read runs, instead of blanking and replaying the loading state. Another account never sees them (tests above).
it("keeps the same account's templates while Suspense reconnects the same query, then shows the fresh read", async () => {
  const blocked = new Promise<never>(() => undefined), freshRead = deferred();
  requests.templates.mockResolvedValueOnce(page([1], "closed-cursor")).mockImplementationOnce(() => freshRead.promise);
  function Probe({ hidden }: { hidden: boolean }) {
    const catalog = useShopTemplates(true, accountA);
    if (hidden) throw blocked;
    return <><div data-testid="items">{catalog.items.map(row => row.id).join(",")}</div><div data-testid="loading">{String(catalog.loading)}</div></>;
  }
  const tree = (hidden: boolean) => <Suspense fallback={<div>hidden template screen</div>}><Probe hidden={hidden} /></Suspense>;
  const view = render(tree(false));
  await waitFor(() => expect(view.getByTestId("items").textContent).toBe(item(1).id));
  view.rerender(tree(true));
  expect(view.getByText("hidden template screen")).toBeDefined();
  view.rerender(tree(false));
  expect(requests.templates).toHaveBeenCalledTimes(2);
  expect(view.getByTestId("items").textContent).toBe(item(1).id);
  expect(view.getByTestId("loading").textContent).toBe("false");
  await act(async () => freshRead.resolve(page([2])));
  expect(view.getByTestId("items").textContent).toBe(item(2).id);
  expect(view.getByTestId("loading").textContent).toBe("false");
});

it("hydrates synchronously from warm cache on tab revisit remount while silently refreshing in the background", async () => {
  const freshRead = deferred();
  requests.templates.mockResolvedValueOnce(page([1], "warm-cursor")).mockImplementationOnce(() => freshRead.promise);
  const firstVisit = renderHook(() => useShopTemplates(true, accountA));
  await waitFor(() => expect(firstVisit.result.current.items.map(row => row.id)).toEqual([item(1).id]));
  firstVisit.unmount();

  // Remount for the same account: Frame 0 has cached items with loading=false, while still triggering a silent refresh.
  const revisit = renderHook(() => useShopTemplates(true, accountA));
  expect(revisit.result.current.items.map(row => row.id)).toEqual([item(1).id]);
  expect(revisit.result.current.nextCursor).toBe("warm-cursor");
  expect(revisit.result.current.loading).toBe(false);
  expect(revisit.result.current.error).toBeNull();
  expect(requests.templates).toHaveBeenCalledTimes(2);

  // Fresh data replaces smoothly without ever emptying or showing a spinner.
  await act(async () => freshRead.resolve(page([2], "next-cursor")));
  expect(revisit.result.current.items.map(row => row.id)).toEqual([item(2).id]);
  expect(revisit.result.current.nextCursor).toBe("next-cursor");
  expect(revisit.result.current.loading).toBe(false);
  revisit.unmount();

  // A silent background refresh failure keeps warm items intact instead of blanking.
  requests.templates.mockRejectedValueOnce(Error("transient offline"));
  const offlineRevisit = renderHook(() => useShopTemplates(true, accountA));
  expect(offlineRevisit.result.current.items.map(row => row.id)).toEqual([item(2).id]);
  await flush();
  expect(offlineRevisit.result.current.items.map(row => row.id)).toEqual([item(2).id]);
  expect(offlineRevisit.result.current.error).toBeNull();
  offlineRevisit.unmount();

  // Another account never hits accountA's warm cache.
  const otherPending = deferred();
  requests.templates.mockImplementationOnce(() => otherPending.promise);
  const otherAccount = renderHook(() => useShopTemplates(true, accountB));
  expect(otherAccount.result.current.items).toEqual([]);
  expect(otherAccount.result.current.loading).toBe(true);
});
