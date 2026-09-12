import { MobileApiError } from "../network/apiError.ts";
import type { PhysicalPaymentAdapter, PhysicalPaymentLaunch, PhysicalPaymentReturn } from "./physicalPaymentAdapter.ts";
import type { AlipayAppAction } from "./alipayAppAction.ts";
import { unavailableCapability } from "../runtime/capabilityResult.ts";

export interface AlipayNativeBridge {
  pay(orderString: string, expiresAt: number, privacyAccepted: boolean): Promise<unknown>;
}
export type AlipayCandidateOptions = {
  readonly module: AlipayNativeBridge | null;
  readonly sessionBinding: string;
  readonly currentSessionBinding: () => string | null;
  readonly privacyAccepted: () => boolean;
  readonly now?: () => number;
  readonly candidateAllowed: () => boolean;
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const failure = (code: string) => new MobileApiError({ kind: "protocol", code, message: "支付宝调起未完成，请重新核对服务端订单。", retryable: false });
const nativeCodes = new Set(["ALIPAY_NOT_FOREGROUND", "ALIPAY_CANDIDATE_DENIED", "ALIPAY_PRIVACY_REQUIRED", "ALIPAY_ACTION_INVALID", "ALIPAY_NATIVE_BUSY", "ALIPAY_NATIVE_EXECUTION_FAILED"]);

/** ADR-0005 internal candidate only. Authenticated server actions remain authoritative. */
export function createAlipayCandidateAdapter(options: AlipayCandidateOptions): PhysicalPaymentAdapter {
  const { module, sessionBinding, currentSessionBinding, privacyAccepted, candidateAllowed } = options;
  const now = options.now ?? Date.now;
  if (typeof sessionBinding !== "string" || sessionBinding.length < 16 || typeof currentSessionBinding !== "function"
    || typeof candidateAllowed !== "function" || typeof privacyAccepted !== "function" || typeof now !== "function" || (module !== null && typeof module?.pay !== "function")) throw failure("ALIPAY_CANDIDATE_CONFIGURATION_INVALID");
  let busy = false;
  const assertSession = () => {
    if (currentSessionBinding() !== sessionBinding) throw new MobileApiError({ kind: "authentication", code: "PAYMENT_SESSION_CHANGED", message: "账号已变更，请重新读取订单。" });
  };
  return Object.freeze({
    availability(provider: string) {
      return candidateAllowed() === true && provider === "alipay" && module !== null && privacyAccepted() === true && currentSessionBinding() === sessionBinding
        ? { status: "available" as const } : unavailableCapability("payment", "provider-unavailable");
    },
    async launch() { return unavailableCapability("payment", "provider-unavailable"); },
    async launchAlipay(input: PhysicalPaymentLaunch & { readonly provider: "alipay"; readonly action: AlipayAppAction }): Promise<PhysicalPaymentReturn> {
      assertSession();
      if (!module || candidateAllowed() !== true) return unavailableCapability("payment", "provider-unavailable");
      if (privacyAccepted() !== true) throw failure("ALIPAY_PRIVACY_REQUIRED");
      if (busy) throw failure("ALIPAY_NATIVE_BUSY");
      const action = input?.action, at = now();
      const expires = Date.parse(action?.expiresAt), issued = Date.parse(action?.issuedAt);
      if (input?.provider !== "alipay" || input.productKind !== "physical-order" || !uuid.test(input.orderId) || !uuid.test(input.attemptId)
        || action?.type !== "alipay_app" || action.version !== 1 || action.orderId !== input.orderId || action.localPaymentId !== input.attemptId
        || !uuid.test(action.idempotencyKey) || typeof action.providerPaymentId !== "string" || !action.providerPaymentId.endsWith(`:${input.attemptId.replaceAll("-", "")}`)
        || !Number.isSafeInteger(at) || at < 0 || !Number.isFinite(issued) || issued > at || !Number.isFinite(expires) || expires - at < 5000 || expires - issued > 86_400_000
        || new Date(issued).toISOString() !== action.issuedAt || new Date(expires).toISOString() !== action.expiresAt
        || typeof action.parameters?.orderString !== "string" || !action.parameters.orderString || action.parameters.orderString.length > 8192
        || !/^[\x20-\x7e]+$/u.test(action.parameters.orderString)) throw failure("ALIPAY_ACTION_INVALID");
      // Capture immutable bytes before crossing the native bridge; never persist these parameters.
      const orderString = action.parameters.orderString;
      busy = true;
      let result: unknown;
      try { result = await module.pay(orderString, expires, true); }
      catch (error) {
        assertSession();
        const code = error && typeof error === "object" && "code" in error && typeof error.code === "string" && nativeCodes.has(error.code)
          ? error.code : "ALIPAY_NATIVE_EXECUTION_FAILED";
        throw failure(code); // Raw vendor error/cause can contain signed payment data.
      } finally { busy = false; }
      assertSession();
      if (!result || typeof result !== "object" || Array.isArray(result)) throw failure("ALIPAY_NATIVE_RESPONSE_INVALID");
      const record = result as Readonly<Record<string, unknown>>;
      if (Object.keys(record).length !== 2 || !["returned", "cancelled", "unknown"].includes(String(record.status))
        || typeof record.providerCode !== "string" || !/^(?:[0-9]{4}|unknown)$/u.test(record.providerCode)) throw failure("ALIPAY_NATIVE_RESPONSE_INVALID");
      const expected = record.providerCode === "6001" ? "cancelled" : ["8000", "6002", "6004", "unknown"].includes(record.providerCode) ? "unknown" : "returned";
      if (record.status !== expected) throw failure("ALIPAY_NATIVE_RESPONSE_INVALID");
      return Object.freeze({ status: expected }); // Even 9000 is only a handoff observation.
    },
  });
}
