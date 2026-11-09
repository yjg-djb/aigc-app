import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
vi.hoisted(() => { Object.assign(globalThis, { require: () => 1, __DEV__: false }); });

vi.mock("../src/features/content/usePublicContentDetail.ts", () => ({ usePublicContentDetail: () => ({ state: { status: "loading" }, retry: vi.fn(), acceptAuthoritative: vi.fn() }) }));
vi.mock("../src/features/history/useRecordViewing.ts", () => ({ useRecordViewing: () => undefined }));
vi.mock("../src/shared/ui/ShareSheet.tsx", () => ({ ShareSheet: () => null }));
vi.mock("../src/features/content/PublicEntityDetailScreen.tsx", () => ({ PublicEntityDetailScreen: () => null, contentAuthorSummary: (value: unknown) => value }));
vi.mock("../src/features/content/PublicContentCommentsSheet.tsx", () => ({ PublicContentCommentsSheet: () => null }));
vi.mock("../src/features/content/ContentRelatedProducts.tsx", () => ({ ContentRelatedProducts: () => null }));
vi.mock("../src/features/content/usePublicContentActions.ts", () => ({ usePublicContentActions: () => ({}) }));
vi.mock("../src/features/content/ContentMutationFeedbackView.tsx", () => ({ ContentMutationFeedbackView: () => null }));
vi.mock("../src/shared/ui/RemoteImage.tsx", () => ({ RemoteImage: ({ label }: { label: string }) => <img alt={label} /> }));
import { PublicContentDetailScreen } from "../src/features/content/PublicContentDetailScreen.tsx";
import { clearContentPreviews, rememberContentPreview } from "../src/shared/content/contentPreviews.ts";

const props = () => ({ contentId: "c-1", onBack: vi.fn(), onContentChange: vi.fn(), onOpenProduct: vi.fn(), onOpenContent: vi.fn() });
afterEach(() => { cleanup(); clearContentPreviews(); });

it("opens a work on its own hero with the cover, title and author the list showed (loading plan, 2026-11-09)", () => {
  rememberContentPreview({ id: "c-1", title: "暮蓝云边家居睡衣", coverUrl: "https://synthetic.invalid/c-1.jpg", kind: "video", author: { name: "雪线户外" } });
  const p = props(), view = render(<PublicContentDetailScreen {...p} />);
  expect(view.getByText("暮蓝云边家居睡衣")).toBeDefined();
  expect(view.getByText("雪线户外")).toBeDefined();
  expect(view.getByAltText("暮蓝云边家居睡衣作品封面")).toBeDefined();
  expect(view.queryByText("正在加载作品…")).toBeNull();  // No page-wide "loading" screen.
  expect(view.getByRole("progressbar", { name: "正在加载作品详情" })).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "返回" })); expect(p.onBack).toHaveBeenCalledOnce();
});

it("without a known preview the caption waits as a placeholder", () => {
  const view = render(<PublicContentDetailScreen {...props()} />);
  expect(view.getByRole("progressbar", { name: "正在加载作品…" })).toBeDefined();
  expect(view.queryByAltText(/作品封面/)).toBeNull();
});
