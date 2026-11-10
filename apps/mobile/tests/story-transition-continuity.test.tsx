import { createElement, forwardRef, useEffect, useImperativeHandle, type ReactNode } from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PublicContent } from "../src/shared/content/publicContentTypes";

const boundary = vi.hoisted(() => ({
  sheet: null as null | { visible: boolean; onClose: () => void; onClosed: () => void },
  graph: null as unknown, mounts: 0,
}));
vi.mock("react-native", async importOriginal => {
  const native = await importOriginal<typeof import("react-native")>();
  const View = forwardRef(function View({ children, testID }: { children?: ReactNode; testID?: string }, ref) {
    useImperativeHandle(ref, () => ({ measureInWindow: (callback: (x: number, y: number, width: number, height: number) => void) => callback(0, 59, 390, 700) }), []);
    return createElement("div", { "data-testid": testID }, children);
  });
  // Unlike the synchronous shared boundary, interpolations remain distinct native graph objects.
  class Value {
    constructor(public current: number) {}
    setValue(value: number) { this.current = value; }
    interpolate(config: { inputRange: number[]; outputRange: number[] }) { return { parent: this, config }; }
  }
  return { ...native, View, Animated: { ...native.Animated, Value,
    View: ({ children, testID, style }: { children?: ReactNode; testID?: string; style?: unknown[] }) => {
      if (testID === "story-media-frame") boundary.graph = style?.[1];
      return createElement("div", { "data-testid": testID }, children);
    },
  } };
});
vi.mock("../src/features/content/PublicContentCommentsSheet", () => ({ PublicContentCommentsSheet: (props: NonNullable<typeof boundary.sheet>) => {
  boundary.sheet = props;
  return props.visible ? <button onClick={props.onClose}>close panel</button> : null;
} }));
vi.mock("../src/features/discover/StoryMedia", () => ({ StoryMedia: () => {
  useEffect(() => { boundary.mounts++; }, []);
  return <span>same media</span>;
} }));
vi.mock("../src/features/discover/useRecommendationFeedback", () => ({ useRecommendationFeedback: () => ({ onProgress: vi.fn(), onProductOpened: vi.fn() }) }));
vi.mock("../src/features/content/usePublicContentActions", () => ({ usePublicContentActions: () => ({
  sessionStatus: "authenticated", sessionBusy: false, mutation: { busy: false, feedback: { status: "idle" } },
}) }));
vi.mock("../src/features/discover/RelatedProductsSheet", () => ({ RelatedProductsSheet: () => null }));
vi.mock("../src/features/content/PublicEntityDetailScreen", () => ({ PublicEntityDetailScreen: () => null, contentAuthorSummary: vi.fn() }));
vi.mock("../src/shared/ui/ShareSheet", () => ({ ShareSheet: () => null }));
vi.mock("../src/shared/ui/AppModal", () => ({ AppModal: () => null }));
vi.mock("../src/shared/ui/AppIcon", () => ({ AppIcon: () => null }));
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => false }));

import { PublicStoryPage } from "../src/features/discover/PublicStoryPage";
const content: PublicContent = { id: "work", kind: "video", title: "测试视频", body: "", coverUrl: null,
  videoUrl: "https://synthetic.invalid/video.mp4", author: { id: "author", name: "作者", avatarUrl: null },
  relatedProductIds: [], publicationVersion: 1, publishedAt: "2026-11-10T00:00:00Z",
  metrics: { likes: 0, comments: 0, shares: 0, saves: 0 }, viewer: { liked: false, saved: false, followingAuthor: false } };
beforeEach(() => { boundary.sheet = null; boundary.graph = null; boundary.mounts = 0; });
afterEach(cleanup);

it("keeps the same native animation graph and media through close, completion and unrelated updates", () => {
  const panel = vi.fn();
  const tree = (value = content) => <PublicStoryPage content={value} height={700} active inWindow current onPanelChange={panel}
    onContentChange={vi.fn()} onOpenContent={vi.fn()} onOpenAccount={vi.fn()} relatedProductsMode={null}
    onChangeRelatedMode={vi.fn()} onCloseRelatedProducts={vi.fn()} onOpenProduct={vi.fn()} />;
  const view = render(tree());
  fireEvent.click(view.getByRole("button", { name: "评论，0" }));
  const graph = boundary.graph;
  const media = view.getByText("same media");
  fireEvent.click(view.getByRole("button", { name: "close panel" }));
  expect(boundary.graph).toBe(graph);
  expect(panel).toHaveBeenLastCalledWith("work", true); // Closing still owns the layout until the native exit ends.
  act(() => boundary.sheet?.onClosed());
  expect(boundary.graph).toBe(graph);
  expect(panel).toHaveBeenLastCalledWith("work", false);
  view.rerender(tree({ ...content, metrics: { ...content.metrics, likes: 1 } }));
  expect(boundary.graph).toBe(graph);
  expect(view.getByText("same media")).toBe(media);
  expect(boundary.mounts).toBe(1);
});
