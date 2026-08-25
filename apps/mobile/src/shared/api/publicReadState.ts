import { MobileApiError, isMobileApiError } from "../../platform/network/apiError.ts";

export type PublicReadState<T> =
  | { readonly status: "loading" }
  | { readonly status: "content"; readonly data: T }
  | { readonly status: "empty"; readonly data: T }
  | { readonly status: "error"; readonly error: MobileApiError };

export const publicReadLoading = { status: "loading" } as const;

export async function settlePublicRead<T>(
  loader: () => Promise<T>,
  isEmpty: (data: T) => boolean,
): Promise<Exclude<PublicReadState<T>, { readonly status: "loading" }>> {
  try {
    const data = await loader();
    return isEmpty(data) ? { status: "empty", data } : { status: "content", data };
  } catch (error) {
    return {
      status: "error",
      error: isMobileApiError(error)
        ? error
        : new MobileApiError({
            kind: "protocol",
            code: "PUBLIC_READ_FAILED",
            message: "公开数据读取失败，请稍后重试。",
            cause: error,
          }),
    };
  }
}
