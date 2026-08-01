import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SwipeRevealAction } from "../../src/app/components/SwipeRevealAction";

afterEach(cleanup);

describe("SwipeRevealAction", () => {
  it("reveals the action after a horizontal left swipe and runs it once", async () => {
    const onAction = vi.fn();
    const user = userEvent.setup();
    render(
      <SwipeRevealAction
        actionLabel="移除展示"
        onAction={onAction}
        testId="swipe-row"
      >
        <span>展示商品</span>
      </SwipeRevealAction>,
    );

    const row = screen.getByTestId("swipe-row");
    const content = row.querySelector("[data-swipe-revealed]");
    expect(content).toHaveAttribute("data-swipe-revealed", "false");

    fireEvent.touchStart(content!, {
      touches:[{ clientX:220, clientY:80 }],
    });
    fireEvent.touchEnd(content!, {
      changedTouches:[{ clientX:150, clientY:84 }],
    });

    expect(content).toHaveAttribute("data-swipe-revealed", "true");
    await user.click(screen.getByRole("button", { name:"移除展示" }));
    expect(onAction).toHaveBeenCalledOnce();
  });

  it("ignores a mostly vertical gesture so the sheet can still scroll", () => {
    render(
      <SwipeRevealAction actionLabel="移除展示" onAction={vi.fn()} testId="swipe-row">
        <span>展示商品</span>
      </SwipeRevealAction>,
    );

    const content = screen.getByTestId("swipe-row")
      .querySelector("[data-swipe-revealed]");
    fireEvent.touchStart(content!, {
      touches:[{ clientX:220, clientY:80 }],
    });
    fireEvent.touchEnd(content!, {
      changedTouches:[{ clientX:170, clientY:160 }],
    });

    expect(content).toHaveAttribute("data-swipe-revealed", "false");
  });

  it("keeps removal closed while the related generation is active", () => {
    const onAction = vi.fn();
    render(
      <SwipeRevealAction
        actionLabel="移除展示"
        disabled
        onAction={onAction}
        testId="swipe-row"
      >
        <span>展示商品</span>
      </SwipeRevealAction>,
    );

    const row = screen.getByTestId("swipe-row");
    const content = row.querySelector("[data-swipe-revealed]");
    fireEvent.touchStart(content!, {
      touches: [{ clientX: 220, clientY: 80 }],
    });
    fireEvent.touchEnd(content!, {
      changedTouches: [{ clientX: 150, clientY: 84 }],
    });

    expect(content).toHaveAttribute("data-swipe-revealed", "false");
    expect(screen.getByRole("button", { name: "移除展示" })).toBeDisabled();
    expect(onAction).not.toHaveBeenCalled();
  });
});
