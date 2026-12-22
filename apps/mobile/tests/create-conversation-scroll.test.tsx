import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ComponentProps, ReactNode } from "react";

const scroll = vi.hoisted(() => ({ end: vi.fn(), to: vi.fn(), props: {} as Record<string, (...args: unknown[]) => void> }));
vi.mock("react-native", async original => {
  const React = await import("react");
  return { ...await original<object>(), ScrollView: React.forwardRef((props: { children?: ReactNode }, ref) => {
    scroll.props = props as typeof scroll.props;
    React.useImperativeHandle(ref, () => ({ scrollToEnd: scroll.end, scrollTo: scroll.to }));
    return <div>{props.children}</div>;
  }) };
});
vi.mock("../src/features/create/DesignerLogoLoading", () => ({ DesignerLogoLoading: () => null }));
vi.mock("../src/features/create/CreatePromptComposer", () => ({ CreatePromptComposer: () => null }));
vi.mock("../src/shared/ui/AppIcon", () => ({ AppIcon: () => null }));
vi.mock("../src/shared/ui/FigmaIcon", () => ({ FigmaIcon: () => null }));
import { CreateConversation } from "../src/features/create/CreateConversation";

const props: ComponentProps<typeof CreateConversation> = {
  designerName: "AI 设计师", designerAvatar: 1, designerRole: "产品设计师", prompt: "", items: [],
  quickStarts: [], selectedConceptId: "", appliedItemId: "", referenceName: "", generating: false, stageLabel: "",
  onEditDesigner: vi.fn(), onOpenDrafts: vi.fn(), onPromptChange: vi.fn(), onSubmit: vi.fn(), onSelectConcept: vi.fn(),
  onApply: vi.fn(), onReference: vi.fn(), onClearReference: vi.fn(), onVoice: vi.fn(), onIP: vi.fn(),
};
afterEach(() => { cleanup(); scroll.end.mockClear(); scroll.to.mockClear(); });
const user = { id: "user-1", role: "user" as const, content: "灰色外套" };
const answer = { id: "assistant-1", role: "assistant" as const, kind: "text" as const, content: "保留版型，调整颜色" };

// User, 2026-11-10: the reply opens at its first line; the view no longer jumps to the end of a long reply.
it("reveals the submitted text after the keyboard closes, then opens the reply at its start instead of its end", () => {
  const view = render(<CreateConversation {...props} composing items={[user]} generating />);
  expect(scroll.end).not.toHaveBeenCalled();
  view.rerender(<CreateConversation {...props} items={[user]} generating />);
  expect(scroll.end).toHaveBeenCalled(); scroll.end.mockClear();
  view.rerender(<CreateConversation {...props} items={[user, answer]} generating={false} />);
  expect(scroll.end).not.toHaveBeenCalled();
  act(() => { scroll.props.onContentSizeChange?.(390, 960); scroll.props.onLayout?.(); });
  expect(scroll.end).not.toHaveBeenCalled();
  view.rerender(<CreateConversation {...props} items={[user, answer, { ...user, id: "user-2", content: "袖口改蓝色" }]} generating />);
  expect(scroll.end).toHaveBeenCalled();
});

it("leaves a reader at their history position until they return to the bottom or send a new message", () => {
  const view = render(<CreateConversation {...props} items={[user]} generating />);
  act(() => scroll.props.onScroll?.({ nativeEvent: { contentOffset: { y: 100 }, contentSize: { height: 1400 }, layoutMeasurement: { height: 400 } } }));
  scroll.end.mockClear();
  view.rerender(<CreateConversation {...props} items={[user, answer]} />);
  act(() => scroll.props.onContentSizeChange?.(390, 1600));
  expect(scroll.end).not.toHaveBeenCalled();
  view.rerender(<CreateConversation {...props} items={[user, answer, { ...user, id: "user-2", content: "袖口改蓝色" }]} generating />);
  expect(scroll.end).toHaveBeenCalled();
});

it("keeps replies clean without credit hints, repeated role captions, draft button, or quote button", () => {
  const view = render(<CreateConversation {...props} generationCredits={1} remainingCredits={0} items={[answer, user, { ...answer, id: "latest" }]} />);
  expect(view.queryByText(/消耗.*积分/)).toBeNull();
  expect(view.queryByText(/产品设计师|我对你的理解|剩余 0/)).toBeNull();
  expect(view.queryByRole("button", { name: "创作草稿" })).toBeNull();
  expect(view.queryByText("告诉 AI 哪里不对")).toBeNull();
});

it("shows two inspiration cards in the integrated welcome row and cycles with shuffle", async () => {
  const { fireEvent } = await import("@testing-library/react");
  const view = render(<CreateConversation {...props} quickStarts={["灵感一", "灵感二", "灵感三"]} />);
  expect(view.getByText("灵感一")).toBeDefined();
  expect(view.getByText("灵感二")).toBeDefined();
  expect(view.queryByText("灵感三")).toBeNull();
  fireEvent.click(view.getByText("换一批"));
  expect(view.queryByText("灵感一")).toBeNull();
  expect(view.getByText("灵感二")).toBeDefined();
  expect(view.getByText("灵感三")).toBeDefined();
});


it("opens the initial guidance at the top instead of scrolling a large-text user past it", () => {
  render(<CreateConversation {...props} quickStarts={["参考灵感"]} />);
  act(() => { scroll.props.onContentSizeChange?.(390, 1200); scroll.props.onLayout?.(); });
  expect(scroll.end).not.toHaveBeenCalled();
});

it("highlights the product noun in the expandable spec pill, reveals a pure 2-row inline card on tap, and opens the spec sheet on change tap", async () => {
  const { fireEvent } = await import("@testing-library/react");
  const openSheet = vi.fn();
  const view = render(
    <CreateConversation
      {...props}
      specVault={{ productKind: "对戒", title: "素银极简对戒", summary: "925银 · 14号", chips: ["925银", "14号"], priceText: "¥168", hasSpecs: true, onOpenSheet: openSheet }}
    />,
  );
  const pill = view.getByRole("button", { name: "已定规格" });
  expect(pill.textContent).toContain("对戒");
  expect(pill.textContent).toContain("925银 · 14号");
  expect(view.queryByText("素银极简对戒")).toBeNull();
  fireEvent.click(pill);
  expect(view.getByText("素银极简对戒")).toBeDefined();
  expect(view.getByText("925银")).toBeDefined();
  expect(view.getByText("14号")).toBeDefined();
  expect(view.getByText("¥168")).toBeDefined();
  expect(view.queryByText(/长按/)).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "更换规格，素银极简对戒" }));
  expect(openSheet).toHaveBeenCalledTimes(1);
  expect(view.queryByText("素银极简对戒")).toBeNull();
});
