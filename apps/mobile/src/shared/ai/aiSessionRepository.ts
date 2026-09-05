import type { MobileApiClient, MobileApiRequestOptions } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { createAiRepository, type AiRepository } from "./aiRepository.ts";

/** Bind every leg of a mutation/receipt/GET chain to the originating session. */
export function createSessionBoundAiRepository(
  client: MobileApiClient,
  sessionBinding: string,
  currentSessionBinding: () => string | null,
): AiRepository {
  const assertSession = () => {
    if (sessionBinding.length < 16 || currentSessionBinding() !== sessionBinding) {
      throw new MobileApiError({ kind: "authentication", code: "AI_TASK_SESSION_CHANGED", message: "安全会话已变更，请重新验证账号后读取任务。" });
    }
  };
  const scoped = (options?: MobileApiRequestOptions): MobileApiRequestOptions => ({
    ...options,
    assertSessionBinding: () => { assertSession(); options?.assertSessionBinding?.(); },
  });
  return createAiRepository({
    async request<T>(path: string, options?: MobileApiRequestOptions) {
      assertSession();
      const result = await client.request<T>(path, scoped(options));
      assertSession();
      return result;
    },
    async requestWithMetadata<T>(path: string, options?: MobileApiRequestOptions) {
      assertSession();
      const result = await client.requestWithMetadata<T>(path, scoped(options));
      assertSession();
      return result;
    },
  });
}
