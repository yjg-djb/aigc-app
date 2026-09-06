import { physicalPaymentAdapter } from "../../platform/payments/physicalPaymentAdapter.ts";
import type { PaymentConfirmationOptions } from "./paymentConfirmationController.ts";

/** Composition boundary remains closed until native admission and candidate environment acceptance. */
export const paymentRuntime: Pick<PaymentConfirmationOptions, "adapter" | "wechatpay" | "alipay"> = Object.freeze({ adapter: physicalPaymentAdapter });
