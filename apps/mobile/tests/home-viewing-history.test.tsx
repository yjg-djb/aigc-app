import { createElement, forwardRef, useEffect, type ReactNode } from "react";
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus.tsx";
import { AppState, nativeEvents } from "./native-test-boundary.tsx";

const boundary = vi.hoisted(() => ({
  session: { status: "authenticated", operation: null, sessionBinding: "synthetic-binding-A" as string | null, accountRead: { status: "ready" }, account: { profile: { accountStatus: "active" } } },
  list: null as null | { onViewableItemsChanged: (v: unknown) => void; onScrollBeginDrag: () => void; onMomentumScrollEnd: (v: unknown) => void },
  panelChange: null as null | ((id: string, open: boolean) => void),
  record: vi.fn(),
}));
const ids = ["47000000-0000-4000-8000-000000000001", "47000000-0000-4000-8000-000000000002"];
vi.mock("react-native", async original => {
  const native = await original<typeof import("./native-test-boundary.tsx")>();
  function View({ children, onLayout }: { children?: ReactNode; onLayout?: (event: unknown) => void }) {
    useEffect(() => { onLayout?.({ nativeEvent: { layout: { height: 640, width: 390 } } }); }, []);
    return createElement("div", null, children);
  }
  // Takes a ref like the real list (the feed re-anchors it on return).
  const FlatList = forwardRef(function FlatList(props: NonNullable<typeof boundary.list> & { data: readonly unknown[]; renderItem: (v: { item: unknown; index: number }) => ReactNode }, _ref) {
    boundary.list = props;
    return createElement("div", null, props.data.map((item, index) => createElement("div", { key: index }, props.renderItem({ item, index }))));
  });
  return { ...native, View, ScrollView: View, FlatList };
});
vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({ useMobileSession: () => boundary.session }));
vi.mock("../src/shared/api/mobileApi.ts", () => ({ mobileApi: { requestWithMetadata: (...args: unknown[]) => boundary.record(...args) } }));
vi.mock("../src/features/content/usePublicContentFeed.ts", () => ({ usePublicContentFeed: () => ({
  state: { status: "content", data: { items: ids.map(id => ({ id, relatedProductIds: [] })), nextCursor: null, capped: false } },
  retry: vi.fn(), acceptAuthoritative: vi.fn(), removeRecommendation: vi.fn(), loadMore: vi.fn(), loadingMore: false, loadMoreError: null, maxLoaded: 100,
}) }));
vi.mock("../src/features/discover/PublicStoryPage.tsx", () => ({ PublicStoryPage: ({ onPanelChange }: { onPanelChange: typeof boundary.panelChange }) => { boundary.panelChange = onPanelChange; return null; } }));
import { PublicDiscoverScreen } from "../src/features/discover/PublicDiscoverScreen.tsx";
import { useRecordViewing } from "../src/features/history/useRecordViewing.ts";

const screen = (focused = true) => <ScreenFocusContext.Provider value={focused}><PublicDiscoverScreen contentFeedRevision={0} onOpenContent={vi.fn()} onOpenProduct={vi.fn()} onOpenAccount={vi.fn()} onSearch={vi.fn()} onOpenPublishing={vi.fn()} /></ScreenFocusContext.Provider>;
function visible(index: number | null) { act(() => boundary.list!.onViewableItemsChanged({ viewableItems: index === null ? [] : [{ isViewable: true, index }] })); }
function swipeTo(index: number) {
  act(() => boundary.list!.onScrollBeginDrag());
  visible(index);
  act(() => boundary.list!.onMomentumScrollEnd({ nativeEvent: { contentOffset: { y: 640 * index } } }));
}
function advance(ms: number) { act(() => vi.advanceTimersByTime(ms)); }
function activity(state: string) { act(() => { AppState.currentState = state; nativeEvents.activity.forEach(listener => listener(state)); }); }
beforeEach(() => {
  vi.useFakeTimers();
  AppState.currentState = "active";
  boundary.session = { status: "authenticated", operation: null, sessionBinding: "synthetic-binding-A", accountRead: { status: "ready" }, account: { profile: { accountStatus: "active" } } };
  boundary.list = null; boundary.panelChange = null;
  boundary.record.mockReset().mockImplementation(async (path: string, options: { assertSessionBinding?: () => void }) => {
    options.assertSessionBinding?.();
    return { status: 200, data: { type: path.split("/").at(-2), id: path.split("/").at(-1), recorded: true } };
  });
});
afterEach(() => { cleanup(); vi.useRealTimers(); AppState.currentState = "active"; });

it("records only after two continuous seconds and resets for swipes and loss of 80% visibility", async () => {
  render(screen()); visible(0);
  advance(1999); expect(boundary.record).not.toHaveBeenCalled();
  advance(1); expect(boundary.record).toHaveBeenCalledTimes(1);
  expect(boundary.record.mock.calls[0]?.[0]).toBe(`/api/me/viewing-history/content/${ids[0]}`);
  expect(boundary.record.mock.calls[0]?.[1]).toMatchObject({ method: "PUT", auth: "required", expectedSessionBinding: "synthetic-binding-A", replayPolicy: "never" });
  swipeTo(1); advance(1000); swipeTo(0); advance(1000);
  expect(boundary.record).toHaveBeenCalledTimes(1);
  visible(null); advance(3000); expect(boundary.record).toHaveBeenCalledTimes(1);
  visible(0); advance(1999); expect(boundary.record).toHaveBeenCalledTimes(1);
  advance(1); expect(boundary.record).toHaveBeenCalledTimes(2);
  await act(async () => {});
});

it("restarts the dwell after a panel, background, or screen focus interruption", async () => {
  const view = render(screen()); visible(0); advance(1500);
  act(() => boundary.panelChange!(ids[0]!, true)); advance(4000); expect(boundary.record).not.toHaveBeenCalled();
  act(() => boundary.panelChange!(ids[0]!, false)); advance(1500);
  activity("background"); advance(4000); expect(boundary.record).not.toHaveBeenCalled();
  activity("active"); advance(1500);
  view.rerender(screen(false)); advance(4000); expect(boundary.record).not.toHaveBeenCalled();
  view.rerender(screen(true)); advance(1999); expect(boundary.record).not.toHaveBeenCalled();
  advance(1); expect(boundary.record).toHaveBeenCalledTimes(1);
  await act(async () => {});
});

it("does not record signed-out browsing or carry a timer across account changes", async () => {
  boundary.session = { ...boundary.session, status: "signed-out", sessionBinding: null };
  const view = render(screen()); visible(0); advance(3000); expect(boundary.record).not.toHaveBeenCalled();
  boundary.session = { ...boundary.session, status: "authenticated", sessionBinding: "synthetic-binding-A" };
  view.rerender(screen()); visible(0); advance(1500);
  boundary.session = { ...boundary.session, sessionBinding: "synthetic-binding-B" };
  view.rerender(screen()); visible(0); advance(1999); expect(boundary.record).not.toHaveBeenCalled();
  advance(1); expect(boundary.record).toHaveBeenCalledTimes(1);
  expect(boundary.record.mock.calls[0]?.[1]).toMatchObject({ expectedSessionBinding: "synthetic-binding-B" });
  await act(async () => {});
});

it("retains immediate recording when an existing product detail is opened", async () => {
  renderHook(() => useRecordViewing("product", ids[0]!));
  expect(boundary.record.mock.calls[0]?.[0]).toBe(`/api/me/viewing-history/product/${ids[0]}`);
  await act(async () => {});
});
