import { describe, expect, it, vi } from "vitest";

import {
  AccountSignOutError,
  signOutCurrentAccount,
} from "../../src/app/orchestration/accountSignOut";

describe("account sign-out", () => {
  it("keeps the account signed in and gives a network-specific recovery message", async () => {
    const signOut = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch"));

    await expect(signOutCurrentAccount({
      signOut,
      isTransientFailure: error => error instanceof TypeError,
    })).rejects.toEqual(expect.objectContaining<AccountSignOutError>({
      name: "AccountSignOutError",
      message: "网络连接异常，当前账号仍保持登录，请检查网络后重试",
    }));
    expect(signOut).toHaveBeenCalledOnce();
  });

  it("does not expose unknown Supabase or server details", async () => {
    const signOut = vi.fn().mockRejectedValueOnce(
      new Error("database password leaked"),
    );

    await expect(signOutCurrentAccount({
      signOut,
      isTransientFailure: () => false,
    })).rejects.toThrow("暂时无法退出，当前账号仍保持登录，请稍后重试");
    await signOutCurrentAccount({
      signOut: vi.fn().mockResolvedValueOnce(undefined),
      isTransientFailure: () => false,
    });
  });
});
