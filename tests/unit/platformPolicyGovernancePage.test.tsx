import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PlatformPolicyGovernancePage } from "../../src/app/components/PlatformPolicyGovernancePage";

afterEach(cleanup);

describe("platform policy governance page", () => {
  it("shows brand, private license evidence, and scoped rules in presentation mode", async () => {
    const user = userEvent.setup();
    render(<PlatformPolicyGovernancePage onBack={vi.fn()} presentationDemo canManage />);
    expect(screen.getByRole("heading",{name:"品牌、授权与规则中心"})).toBeInTheDocument();
    expect(screen.getByText("IDO")).toBeInTheDocument();
    await user.click(screen.getByRole("button",{name:/IP 授权/}));
    expect(screen.getByText(/私有凭证已归档/)).toBeInTheDocument();
    expect(screen.queryByText(/ip-license-evidence\/52000000/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button",{name:/敏感规则/}));
    expect(screen.getByText("一比一复刻")).toBeInTheDocument();
    expect(screen.getByText("处置：拦截")).toBeInTheDocument();
  });
});
