import {
  isTransientAuthRecoveryError,
  signOut,
} from "../services/supabase";

type AccountSignOutServices = {
  signOut: typeof signOut;
  isTransientFailure: (error: unknown) => boolean;
};

const defaultServices: AccountSignOutServices = {
  signOut,
  isTransientFailure: isTransientAuthRecoveryError,
};

export class AccountSignOutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AccountSignOutError";
  }
}

export function formatAccountSignOutFailure(error: unknown): string {
  return error instanceof AccountSignOutError
    ? error.message
    : "暂时无法退出，当前账号仍保持登录，请稍后重试";
}

export async function signOutCurrentAccount(
  services: AccountSignOutServices = defaultServices,
): Promise<void> {
  try {
    await services.signOut();
  } catch (error) {
    throw new AccountSignOutError(
      services.isTransientFailure(error)
        ? "网络连接异常，当前账号仍保持登录，请检查网络后重试"
        : "暂时无法退出，当前账号仍保持登录，请稍后重试",
    );
  }
}
