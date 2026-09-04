import { classifyCommerceReadFailure, type CommerceReadFailure } from "./commerceReadState.ts";

export type CommerceAuthorityRefreshResult<T> =
  | { readonly status: "success"; readonly authority: T }
  | { readonly status: "failure"; readonly failure: CommerceReadFailure };

export async function refreshCommerceMutationAuthority<T>(readAuthority: () => Promise<T>): Promise<CommerceAuthorityRefreshResult<T>> {
  try {
    return { status: "success", authority: await readAuthority() };
  } catch (error) {
    return { status: "failure", failure: classifyCommerceReadFailure(error) };
  }
}
