import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AppErrorBoundary } from "../../src/app/components/AppErrorBoundary";
import { recordClientError } from "../../src/app/services/telemetry";

vi.mock("../../src/app/services/telemetry", () => ({
  recordClientError:vi.fn(),
}));

function BrokenApplication():never {
  throw new Error("private render details");
}

function preventExpectedRenderError(event:ErrorEvent) {
  if (event.error instanceof Error && event.error.message === "private render details") {
    event.preventDefault();
  }
}

describe("AppErrorBoundary", () => {
  beforeEach(() => {
    vi.mocked(recordClientError).mockClear();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    window.addEventListener("error", preventExpectedRenderError);
  });

  afterEach(() => {
    window.removeEventListener("error", preventExpectedRenderError);
    vi.restoreAllMocks();
  });

  it("offers one safe recovery action and records only an error category", () => {
    render(
      <AppErrorBoundary>
        <BrokenApplication />
      </AppErrorBoundary>,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("应用需要重新载入");
    expect(screen.getByRole("button", { name:"重新载入应用" })).toBeInTheDocument();
    expect(screen.getByText("诊断只记录错误类别和页面区域，不记录账号内容或设计素材。")).toBeInTheDocument();
    expect(recordClientError).toHaveBeenCalledWith("frontend_error");
    expect(recordClientError).toHaveBeenCalledTimes(1);
  });
});
