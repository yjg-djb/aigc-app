import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ComponentProps, ReactNode } from "react";

const scroll = vi.hoisted(() => ({ end: vi.fn(), props: {} as Record<string, (...args: unknown[]) => void> }));
vi.mock("react-native", async original => {
  const React = await import("react");
  return { ...await original<object>(), ScrollView: React.forwardRef((props: { children?: ReactNode }, ref) => {
    scroll.props = props as typeof scroll.props;
    React.useImperativeHandle(ref, () => ({ scrollToEnd: scroll.end }));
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
  onQuote: vi.fn(), onClearQuote: vi.fn(), onApply: vi.fn(), onReference: vi.fn(), onClearReference: vi.fn(), onVoice: vi.fn(), onIP: vi.fn(),
};
afterEach(() => { cleanup(); scroll.end.mockClear(); });
const user = { id: "user-1", role: "user" as const, content: "灰色外套" };
const answer = { id: "assistant-1", role: "assistant" as const, kind: "text" as const, content: "保留版型，调整颜色" };

it("reveals the submitted text after the keyboard closes and follows the final answer even after generation stops", () => {
  const view = render(<CreateConversation {...props} composing items={[user]} generating />);
  expect(scroll.end).not.toHaveBeenCalled();
  view.rerender(<CreateConversation {...props} items={[user]} generating />);
  expect(scroll.end).toHaveBeenCalled(); scroll.end.mockClear();
  view.rerender(<CreateConversation {...props} items={[user, answer]} generating={false} />);
  expect(scroll.end).toHaveBeenCalled(); scroll.end.mockClear();
  act(() => { scroll.props.onContentSizeChange?.(390, 960); scroll.props.onLayout?.(); });
  expect(scroll.end).toHaveBeenCalledTimes(2);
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

it("places the simple cost and zero balance after the latest designer role and opens drafts from its icon", () => {
  const drafts = vi.fn(), view = render(<CreateConversation {...props} onOpenDrafts={drafts} generationCredits={1} remainingCredits={0} items={[answer, user, { ...answer, id: "latest" }]} />);
  expect(view.getAllByText(/消耗 1 积分 · 剩余 0/)).toHaveLength(1);
  expect(view.getByText(/消耗 1 积分 · 剩余 0/).textContent).toContain("产品设计师（消耗 1 积分 · 剩余 0）");
  expect(view.queryByText("本次生成 1 积分")).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "创作草稿" })); expect(drafts).toHaveBeenCalledOnce();
});
