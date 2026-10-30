import { createAccountRightsRepository } from "./accountRightsRepository.ts";
import type { MobileApiClient, MobileApiRequestOptions } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { createAccountSessionRepository } from "./accountSessionRepository.ts";

type Summary = { readonly present: boolean; readonly sessionBinding: string | null };

/** One mounted account lifetime owns every PATCH, receipt read and conflict reconciliation. */
export function createAccountWriteScope(options: {
  readonly client: MobileApiClient;
  readonly sessionBinding: string;
  readonly readSummary: () => Promise<Summary>;
}) {
  let active = options.sessionBinding.length >= 16;
  const abort = new AbortController();
  function dispose() { active = false; abort.abort(); }
  function assertActive() {
    if (!active) throw new MobileApiError({ kind: "authentication", code: "ACCOUNT_SESSION_CHANGED", message: "账号保存所属的会话已结束，请重新验证账号。" });
  }
  async function assertSession() {
    assertActive();
    let currentSummary: Summary;
    try { currentSummary = await options.readSummary(); }
    catch (cause) {
      dispose();
      throw new MobileApiError({ kind: "authentication", code: "ACCOUNT_SESSION_RECHECK_FAILED", message: "无法复核账号保存所属的安全会话，请重新验证。", cause });
    }
    assertActive();
    const expectedSessionBinding = options.sessionBinding;
    if (!currentSummary.present || currentSummary.sessionBinding !== expectedSessionBinding) { dispose(); assertActive(); }
  }
  function scoped(request?: MobileApiRequestOptions): MobileApiRequestOptions {
    return { ...request, expectedSessionBinding: options.sessionBinding, signal: abort.signal, assertSessionBinding: () => { assertActive(); request?.assertSessionBinding?.(); } };
  }
  const client: MobileApiClient = {
    async request<T>(path: string, request?: MobileApiRequestOptions) {
      await assertSession();
      const result = await options.client.request<T>(path, scoped(request));
      await assertSession(); return result;
    },
    async requestWithMetadata<T>(path: string, request?: MobileApiRequestOptions) {
      await assertSession();
      const result = await options.client.requestWithMetadata<T>(path, scoped(request));
      await assertSession(); return result;
    },
  };
  const repository = createAccountSessionRepository(client, { signal: abort.signal });
  return { repository, rights: createAccountRightsRepository(client, () => repository.verify(), abort.signal), assertSession, isActive: () => active, dispose };
}
