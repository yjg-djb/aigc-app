export function createUnconfiguredPaymentGateway() {
  return Object.freeze({
    configured: false,
    async createPayment() {
      throw Object.assign(new Error("支付网关尚未配置，订单仅可保持待支付状态"), {
        code:"PAYMENT_NOT_CONFIGURED",
        retryable:false,
        statusCode:503,
      });
    },
  });
}
