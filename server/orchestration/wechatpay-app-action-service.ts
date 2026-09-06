import type { ProviderIntentRequest } from "../context/payment.ts";
import type { WechatpayAppActionReadResult, WechatpayAppActionRepository } from "../context/wechatpay-app-action.ts";
import { wechatpayPrepayContextHash } from "../context/wechatpay-prepay.ts";
import { createWechatpayAppActionSigner, type WechatpayAppActionSignerOptions } from "../integrations/wechatpay-app-action.ts";

export interface WechatpayAppActionServiceOptions extends WechatpayAppActionSignerOptions {
  readonly notifyUrl: string;
}
/** Candidate server read contract. Caller supplies the original server-owned order context.
 * No route/gateway registration, stored client_action, provider HTTP, or native launch is added. */
export function createWechatpayAppActionService(repository: WechatpayAppActionRepository, options: WechatpayAppActionServiceOptions) {
  const signer = createWechatpayAppActionSigner(options);
  const { merchantId, appId, notifyUrl } = options;
  return Object.freeze({
    async read(userId: string, fingerprint: string, input: ProviderIntentRequest, description: string): Promise<WechatpayAppActionReadResult> {
      const request = Object.freeze({ ...input });
      const scope = Object.freeze({ userId, fingerprint, request, merchantId,
        contextHash: wechatpayPrepayContextHash(merchantId, appId, notifyUrl, description) });
      const action = await repository.readAction(scope, receipt => signer.issue(receipt));
      return action ? { status: "ready", action } : { status: "reconciliation_required", action: null };
    },
  });
}
