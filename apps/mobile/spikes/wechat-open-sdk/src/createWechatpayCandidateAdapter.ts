import { MobileApiError } from "../../../src/platform/network/apiError.ts";
import type { PhysicalPaymentAdapter, PhysicalPaymentLaunch, PhysicalPaymentReturn } from "../../../src/platform/payments/physicalPaymentAdapter.ts";
import type { WechatpayAppAction } from "../../../src/platform/payments/wechatpayAppAction.ts";
import { unavailableCapability } from "../../../src/platform/runtime/capabilityResult.ts";

export interface WechatNativeBridge {
  pay(parameters: WechatpayAppAction["parameters"], expiresAt: number, privacyAccepted: boolean): Promise<unknown>;
}
export type WechatCandidateOptions = {
  readonly module: WechatNativeBridge | null;
  readonly appId: string;
  readonly sessionBinding: string;
  readonly currentSessionBinding: () => string | null;
  readonly privacyAccepted: () => boolean;
  readonly now?: () => number;
  readonly candidateAllowed: () => boolean;
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const failure = (code: string) => new MobileApiError({ kind: "protocol", code, message: "微信支付调起未完成，请重新核对服务端订单。", retryable: false });
const nativeCodes = new Set(["WECHAT_NOT_FOREGROUND", "WECHAT_CANDIDATE_DENIED", "WECHAT_PRIVACY_REQUIRED", "WECHAT_ACTION_INVALID", "WECHAT_NATIVE_BUSY", "WECHAT_NATIVE_EXECUTION_FAILED"]);

/** Isolated spike. Authenticated server actions remain authoritative; a native return is only an observation. */
export function createWechatpayCandidateAdapter(options: WechatCandidateOptions): PhysicalPaymentAdapter {
  const { module, appId, sessionBinding, currentSessionBinding, privacyAccepted, candidateAllowed } = options;
  const now = options.now ?? Date.now;
  if (typeof sessionBinding !== "string" || sessionBinding.length < 16 || !/^wx[0-9a-f]{16}$/u.test(appId) || typeof currentSessionBinding !== "function"
    || typeof candidateAllowed !== "function" || typeof privacyAccepted !== "function" || typeof now !== "function"
    || (module !== null && typeof module?.pay !== "function")) throw failure("WECHAT_CANDIDATE_CONFIGURATION_INVALID");
  let busy = false;
  const assertSession = () => {
    if (currentSessionBinding() !== sessionBinding) throw new MobileApiError({ kind: "authentication", code: "PAYMENT_SESSION_CHANGED", message: "账号已变更，请重新读取订单。" });
  };
  return Object.freeze({
    availability(provider: string) {
      return candidateAllowed() === true && provider === "wechatpay" && module !== null && privacyAccepted() === true && currentSessionBinding() === sessionBinding
        ? { status: "available" as const } : unavailableCapability("payment", "provider-unavailable");
    },
    async launch() { return unavailableCapability("payment", "provider-unavailable"); },
    async launchWechatpay(input: PhysicalPaymentLaunch & { readonly provider: "wechatpay"; readonly action: WechatpayAppAction }): Promise<PhysicalPaymentReturn> {
      assertSession();
      if (!module || candidateAllowed() !== true) return unavailableCapability("payment", "provider-unavailable");
      if (privacyAccepted() !== true) throw failure("WECHAT_PRIVACY_REQUIRED");
      if (busy) throw failure("WECHAT_NATIVE_BUSY");
      const action = input?.action, at = now(), expires = Date.parse(action?.expiresAt), issued = Date.parse(action?.issuedAt);
      const p = action?.parameters;
      if (input?.provider !== "wechatpay" || input.productKind !== "physical-order" || !uuid.test(input.orderId) || !uuid.test(input.attemptId)
        || action?.type !== "wechatpay_app" || action.version !== 1 || action.orderId !== input.orderId || action.localPaymentId !== input.attemptId
        || !Number.isSafeInteger(at) || at < 0 || !Number.isFinite(issued) || issued > at || !Number.isFinite(expires) || expires - at < 5000 || expires - issued > 60_000
        || !p || p.appId !== appId || p.packageValue !== "Sign=WXPay" || action.providerPaymentId !== `${p.partnerId}:${input.attemptId.replaceAll("-", "")}`) throw failure("WECHAT_ACTION_INVALID");
      // Capture immutable values before crossing the native bridge; never persist these parameters.
      const parameters = Object.freeze({ appId: p.appId, partnerId: p.partnerId, prepayId: p.prepayId, packageValue: p.packageValue,
        nonceStr: p.nonceStr, timeStamp: p.timeStamp, sign: p.sign });
      busy = true;
      let result: unknown;
      try { result = await module.pay(parameters, expires, true); }
      catch (error) {
        assertSession();
        const code = error && typeof error === "object" && "code" in error && typeof error.code === "string" && nativeCodes.has(error.code)
          ? error.code : "WECHAT_NATIVE_EXECUTION_FAILED";
        throw failure(code); // Raw vendor errors can carry signed payment data.
      } finally { busy = false; }
      assertSession();
      if (!result || typeof result !== "object" || Array.isArray(result)) throw failure("WECHAT_NATIVE_RESPONSE_INVALID");
      const record = result as Readonly<Record<string, unknown>>;
      if (Object.keys(record).length !== 2 || !["returned", "cancelled", "unknown", "not-installed"].includes(String(record.status))
        || typeof record.providerCode !== "string" || !/^(?:-?[0-9]{1,3}|unknown)$/u.test(record.providerCode)) throw failure("WECHAT_NATIVE_RESPONSE_INVALID");
      const expected = record.status === "not-installed" ? (record.providerCode === "unknown" ? "not-installed" : null)
        : record.providerCode === "0" ? "returned" : record.providerCode === "-2" ? "cancelled" : "unknown";
      if (record.status !== expected) throw failure("WECHAT_NATIVE_RESPONSE_INVALID");
      return Object.freeze({ status: expected }); // Even errCode 0 is only a handoff observation.
    },
  });
}
