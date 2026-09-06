import { createPaymentRoutes } from "./payment-routes.ts";
import { createWechatpayAppActionRoutes } from "./wechatpay-app-action-routes.ts";

type PaymentDependencies = Parameters<typeof createPaymentRoutes>[0];
type Principal = Awaited<ReturnType<PaymentDependencies["authenticate"]>>;
type Dependencies = Omit<PaymentDependencies, "service"> & {
  readonly candidate: {
    readonly service: PaymentDependencies["service"];
    readonly actions: { read(principal: Principal, orderId: unknown, key: unknown): Promise<unknown> };
  };
};

/** Explicit candidate API assembly only. Main router and API manifest remain unchanged. */
export function createWechatpayPaymentCandidateRoutes(dependencies: Dependencies) {
  const payments = createPaymentRoutes({ ...dependencies, service: dependencies.candidate.service });
  const actions = createWechatpayAppActionRoutes({ ...dependencies, service: dependencies.candidate.actions });
  return async (context: Parameters<typeof payments>[0]): Promise<boolean> => {
    context.res.setHeader("Cache-Control", "no-store, private"); context.res.setHeader("Pragma", "no-cache");
    return await actions(context) || await payments(context);
  };
}
