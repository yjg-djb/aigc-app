import type { CapabilityUnavailable } from "../runtime/capabilityResult.ts";
import { unavailableCapability } from "../runtime/capabilityResult.ts";
import type { WechatpayAppAction } from "./wechatpayAppAction.ts";
import type { AlipayAppAction } from "./alipayAppAction.ts";

/** A server-owned physical order reference. Digital credits/membership need a separate strategy. */
export type PhysicalPaymentLaunch = {
  readonly productKind: "physical-order";
  readonly orderId: string;
  readonly attemptId: string;
  readonly provider: string;
};

/** These are observations of the native handoff, never evidence that money was collected. */
export type PhysicalPaymentReturn =
  | CapabilityUnavailable
  | { readonly status: "returned" | "cancelled" | "not-installed" | "unknown" };

export interface PhysicalPaymentAdapter {
  availability(provider: string): CapabilityUnavailable | { readonly status: "available" };
  launch(reference: PhysicalPaymentLaunch): Promise<PhysicalPaymentReturn>;
  /** A reference-only adapter cannot authorize WeChat handoff. Implement only after SDK admission. */
  launchWechatpay?(input: PhysicalPaymentLaunch & { readonly provider: "wechatpay"; readonly action: WechatpayAppAction }): Promise<PhysicalPaymentReturn>;
  /** Implement only after Alipay SDK admission; never use the reference-only fallback. */
  launchAlipay?(input: PhysicalPaymentLaunch & { readonly provider: "alipay"; readonly action: AlipayAppAction }): Promise<PhysicalPaymentReturn>;
}

/** SDK registry is spike-required. No SDK imports, fallback deep links or success simulation. */
export const physicalPaymentAdapter: PhysicalPaymentAdapter = {
  availability: () => unavailableCapability("payment", "registry-not-approved"),
  async launch() {
    return unavailableCapability("payment", "registry-not-approved");
  },
};
