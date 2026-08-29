export function createUnconfiguredPaymentGateway() {
  const unavailable = async () => {
    throw Object.assign(new Error("支付网关尚未配置，订单仅可保持待支付状态"), {
      code:"PAYMENT_NOT_CONFIGURED",
      retryable:false,
      statusCode:503,
    });
  };
  return Object.freeze({
    configured: false,
    state: Object.freeze({ configured:false,providers:Object.freeze([]) }),
    supports() { return false; },
    createPayment: unavailable,
    createIntent: unavailable,
    queryPayment: unavailable,
    verifyWebhook: unavailable,
  });
}
