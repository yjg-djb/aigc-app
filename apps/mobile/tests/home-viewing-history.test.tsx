import { createElement, useEffect, type ReactNode } from "react";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus.tsx";

const boundary = vi.hoisted(() => ({
  session: { status: "authenticated", operation: null, sessionBinding: "synthetic-binding-A" as string | null, accountRead: { status: "ready" }, account: { profile: { accountStatus: "active" } } },
  list: null as null | { onViewableItemsChanged: (v: unknown) => void; onScrollBeginDrag: () => void; onMomentumScrollEnd: (v: unknown) => void },
  record: vi.fn(),
}));
const ids = ["47000000-0000-4000-8000-000000000001", "47000000-0000-4000-8000-000000000002"];
vi.mock("react-native", async original => {
  const native = await original<typeof import("./native-test-boundary.tsx")>();
  function View({ children, onLayout }: { children?: ReactNode; onLayout?: (event: unknown) => void }) {
    useEffect(() => { onLayout?.({ nativeEvent: { layout: { height: 640, width: 390 } } }); }, []);
    return createElement("div", null, children);
  }
  return { ...native, View, ScrollView: View, FlatList: (props: typeof boundary.list) => { boundary.list = props; return createElement("div"); } };
});
vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({ useMobileSession: () => boundary.session }));
vi.mock("../src/shared/api/mobileApi.ts", () => ({ mobileApi: { requestWithMetadata: (...args: unknown[]) => boundary.record(...args) } }));
vi.mock("../src/features/content/usePublicContentFeed.ts", () => ({ usePublicContentFeed: () => ({
  state: { status: "content", data: { items: ids.map(id => ({ id, relatedProductIds: [] })), nextCursor: null, capped: false } },
  retry: vi.fn(), acceptAuthoritative: vi.fn(), removeRecommendation: vi.fn(), loadMore: vi.fn(), loadingMore: false, loadMoreError: null, maxLoaded: 100,
}) }));
vi.mock("../src/features/discover/PublicStoryPage.tsx", () => ({ PublicStoryPage: () => null }));
import { PublicDiscoverScreen } from "../src/features/discover/PublicDiscoverScreen.tsx";

const screen = (focused = true) => <ScreenFocusContext.Provider value={focused}><PublicDiscoverScreen contentFeedRevision={0} onOpenContent={vi.fn()} onOpenProduct={vi.fn()} onOpenAccount={vi.fn()} onSearch={vi.fn()} onOpenPublishing={vi.fn()} /></ScreenFocusContext.Provider>;
function visible(index: number) { act(() => boundary.list!.onViewableItemsChanged({ viewableItems: [{ isViewable: true, index }] })); }
function swipeTo(index: number) {
  act(() => boundary.list!.onScrollBeginDrag());
  visible(index);
  act(() => boundary.list!.onMomentumScrollEnd({ nativeEvent: { contentOffset: { y: 640 * index } } }));
}
beforeEach(() => {
  boundary.session = { status: "authenticated", operation: null, sessionBinding: "synthetic-binding-A" as string | null, accountRead: { status: "ready" }, account: { profile: { accountStatus: "active" } } };
  boundary.list = null;
  boundary.record.mockReset().mockImplementation(async (path: string, options: { expectedSessionBinding?: string; assertSessionBinding?: () => void }) => {
    options.assertSessionBinding?.();
    return { status: 200, data: { type: "content", id: path.split("/").at(-1), recorded: true } };
  });
});
afterEach(cleanup);

it("records the visible settled work, ignores preloaded neighbours and updates on swipe", async () => {
  const view = render(screen());
  expect(boundary.record).not.toHaveBeenCalled();
  visible(0);
  await waitFor(() => expect(boundary.record).toHaveBeenCalledTimes(1));
  expect(boundary.record.mock.calls[0]?.[0]).toBe(`/api/me/viewing-history/content/${ids[0]}`);
  expect(boundary.record.mock.calls[0]?.[1]).toMatchObject({ method: "PUT", auth: "required", expectedSessionBinding: "synthetic-binding-A", replayPolicy: "never" });
  act(() => boundary.list!.onScrollBeginDrag());
  visible(1);
  expect(boundary.record).toHaveBeenCalledTimes(1);
  act(() => boundary.list!.onMomentumScrollEnd({ nativeEvent: { contentOffset: { y: 640 } } }));
  await waitFor(() => expect(boundary.record).toHaveBeenCalledTimes(2));
  expect(boundary.record.mock.calls[1]?.[0]).toBe(`/api/me/viewing-history/content/${ids[1]}`);
  swipeTo(0);
  await waitFor(() => expect(boundary.record).toHaveBeenCalledTimes(3));
  expect(boundary.record.mock.calls[2]?.[0]).toBe(`/api/me/viewing-history/content/${ids[0]}`);
  view.unmount();
});

it("does not write while signed out or the feed is not focused", async () => {
  boundary.session = { ...boundary.session, status: "signed-out", sessionBinding: null };
  const view = render(screen()); visible(0);
  expect(boundary.record).not.toHaveBeenCalled();
  view.unmount();
  boundary.session = { ...boundary.session, status: "authenticated", sessionBinding: "synthetic-binding-A" };
  const inactive = render(screen(false)); visible(0);
  expect(boundary.record).not.toHaveBeenCalled();
  inactive.rerender(screen(true));
  await waitFor(() => expect(boundary.record).toHaveBeenCalledTimes(1));
});
