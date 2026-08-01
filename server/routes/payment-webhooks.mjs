import { readRawBody, send } from "../http.mjs";
import { verifyStripeWebhook } from "../services/refund-provider.mjs";
import { applyRefundProviderResult } from "../services/refund-results.mjs";

export async function handlePaymentWebhookRoutes(req, res, url) {
  if (url.pathname !== "/api/payments/webhooks/stripe" || req.method !== "POST") return false;
  const rawBody = await readRawBody(req, 1024 * 1024);
  const result = verifyStripeWebhook({
    rawBody,
    signatureHeader:req.headers["stripe-signature"],
  });
  if (result.ignored) return send(res, 200, { received:true, ignored:true });
  await applyRefundProviderResult(result, { signatureVerified:true });
  return send(res, 200, { received:true });
}
