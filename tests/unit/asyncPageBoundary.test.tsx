import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { lazy } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  AsyncPageBoundary,
  isStalePageResourceError,
} from "../../src/app/components/AsyncPageBoundary";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function BrokenPage(): never {
  throw new Error("Failed to fetch dynamically imported module");
}

function preventExpectedBoundaryError(event: ErrorEvent) {
  if (event.error instanceof Error && (
    event.error.message.includes("dynamically imported module")
    || event.error.message.includes("Request failed with status 503")
  )) {
    event.preventDefault();
  }
}

beforeEach(() => {
  window.addEventListener("error", preventExpectedBoundaryError);
});

describe("AsyncPageBoundary", () => {
  it("keeps the existing loading state while a page chunk is pending", () => {
    const PendingPage = lazy(() => new Promise(() => undefined));

    render(
      <AsyncPageBoundary resetKey="pending" loadingLabel="正在载入测试页面">
        <PendingPage />
      </AsyncPageBoundary>,
    );

    expect(screen.getByText("正在载入测试页面")).toBeInTheDocument();
  });

  it("identifies stale async resources without treating ordinary page errors as a version update", () => {
    expect(isStalePageResourceError(new Error("Failed to fetch dynamically imported module"))).toBe(true);
    expect(isStalePageResourceError(new Error("ChunkLoadError: Loading chunk 42 failed"))).toBe(true);
    expect(isStalePageResourceError(new Error("Request failed with status 500"))).toBe(false);
  });

  it("shows version-aware reload and safe-return actions when a chunk is stale", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const onReload = vi.fn();
    const onRecover = vi.fn();

    render(
      <AsyncPageBoundary
        resetKey="failed"
        onReload={onReload}
        onRecover={onRecover}
        recoverLabel="返回首页"
      >
        <BrokenPage />
      </AsyncPageBoundary>,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("应用已更新，需要重新载入");
    await waitFor(() => expect(screen.getByRole("heading", {
      name:"应用已更新，需要重新载入",
    })).toHaveFocus());
    fireEvent.click(screen.getByRole("button", { name: "更新并恢复当前页面" }));
    fireEvent.click(screen.getByRole("button", { name: "返回首页" }));

    expect(onReload).toHaveBeenCalledTimes(1);
    expect(onRecover).toHaveBeenCalledTimes(1);
  });

  it("keeps a generic network-safe recovery message for non-chunk errors", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    function FailedPage(): never {
      throw new Error("Request failed with status 503");
    }

    render(
      <AsyncPageBoundary resetKey="service-failed" onReload={vi.fn()}>
        <FailedPage />
      </AsyncPageBoundary>,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("页面暂时无法载入");
    expect(screen.getByRole("button", { name:"重新载入当前页面" })).toBeInTheDocument();
  });

  it("clears the failed state when navigation changes the reset key", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { rerender } = render(
      <AsyncPageBoundary resetKey="failed">
        <BrokenPage />
      </AsyncPageBoundary>,
    );

    rerender(
      <AsyncPageBoundary resetKey="healthy">
        <div>已进入安全页面</div>
      </AsyncPageBoundary>,
    );

    expect(screen.getByText("已进入安全页面")).toBeInTheDocument();
  });
});

afterEach(() => {
  window.removeEventListener("error", preventExpectedBoundaryError);
});
