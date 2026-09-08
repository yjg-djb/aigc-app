import type { ReactNode } from "react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("react-native", async importOriginal => ({
  ...await importOriginal<Record<string, unknown>>(),
  Pressable: ({ children, onPress, accessibilityLabel, accessibilityState }: {
    children?: ReactNode;
    onPress?: () => void;
    accessibilityLabel?: string;
    accessibilityState?: { expanded?: boolean };
  }) => <button aria-label={accessibilityLabel} aria-expanded={accessibilityState?.expanded} onClick={onPress}>{children}</button>,
}));

import { zhCN } from "../src/shared/messages/zh-CN";
import { LocalPreviewNotice } from "../src/shared/ui/LocalPreviewNotice";

afterEach(cleanup);

it.each(["light", "dark"] as const)("keeps the full %s explanation hidden until opened and hides it again", tone => {
  const message = `${"展示素材用于浏览与搭配，账号操作仍会读取当前登录状态。".repeat(12)}\n最后一段说明也必须完整保留。`;
  const view = render(<LocalPreviewNotice message={message} tone={tone} />);
  const toggle = view.getByRole("button", { name: zhCN.boundaries.experienceInfo, expanded: false });
  expect(view.queryByText(message, { normalizer: value => value })).toBeNull();
  expect(view.queryByText(zhCN.boundaries.localPreviewTitle)).toBeNull();

  fireEvent.click(toggle);
  expect(view.getByRole("button", { name: zhCN.boundaries.hideExperienceInfo, expanded: true })).toBeDefined();
  expect(view.getByText(zhCN.boundaries.localPreviewTitle)).toBeDefined();
  expect(view.getByText(message, { normalizer: value => value }).textContent).toBe(message);

  fireEvent.click(view.getByRole("button", { name: zhCN.boundaries.hideExperienceInfo }));
  expect(view.getByRole("button", { name: zhCN.boundaries.experienceInfo, expanded: false })).toBeDefined();
  expect(view.queryByText(message, { normalizer: value => value })).toBeNull();
});

it("shows the current complete message when the caller updates an open explanation", () => {
  const view = render(<LocalPreviewNotice message="原说明" />);
  fireEvent.click(view.getByRole("button", { name: zhCN.boundaries.experienceInfo }));
  view.rerender(<LocalPreviewNotice message="更新后的说明：保存失败时保留输入，并允许重新尝试。" />);
  expect(view.queryByText("原说明")).toBeNull();
  expect(view.getByText("更新后的说明：保存失败时保留输入，并允许重新尝试。")).toBeDefined();
  expect(view.getByRole("button", { name: zhCN.boundaries.hideExperienceInfo, expanded: true })).toBeDefined();
});
