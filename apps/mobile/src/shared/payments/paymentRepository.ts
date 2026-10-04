import type { MobileApiClient, MobileApiRequestOptions } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { decodePaymentAttempt, decodePaymentAuthority, decodePaymentAuthorityRead } from "./paymentDecoder.ts";
import type { PaymentAttempt, PaymentAuthority, PaymentAuthorityRead, PaymentIntentReference, RecoveredPaymentIntent } from "./paymentTypes.ts";

export interface PaymentRepository {
  getAuthority(orderId: string): Promise<PaymentAuthorityRead>;
  createIntent(reference: PaymentIntentReference): Promise<RecoveredPaymentIntent>;
  recoverIntent(reference: PaymentIntentReference): Promise<RecoveredPaymentIntent>;
  refresh(orderId: string): Promise<PaymentAuthorityRead>;
}

/** Only the original-key GET may produce this marker; creation still requires a complete attempt receipt. */
export class PaymentIntentLookupNotFoundError extends MobileApiError {
  constructor(source: MobileApiError) {
    super({ kind: source.kind, status: source.status, code: source.code, message: source.message,
      traceId: source.traceId, requestId: source.requestId, retryable: source.retryable, details: source.details, cause: source });
  }
}

function protocol(code: string, traceId: string | null = null): never {
  throw new MobileApiError({ kind: "protocol", code, message: "支付结果尚未确认，请保留原支付意图并重新读取订单。", traceId });
}
function uuid(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(normalized)) {
    throw new MobileApiError({ kind: "configuration", code: "PAYMENT_REFERENCE_INVALID", message: "订单或支付意图标识无效。" });
  }
  return normalized;
}
function normalizeReference(input: PaymentIntentReference): PaymentIntentReference {
  if (!/^[a-z0-9][a-z0-9_-]{0,39}$/u.test(input.provider)) {
    throw new MobileApiError({ kind: "configuration", code: "PAYMENT_PROVIDER_INVALID", message: "支付渠道标识无效。" });
  }
  return { orderId: uuid(input.orderId), provider: input.provider, idempotencyKey: uuid(input.idempotencyKey) };
}
function sameOrder(left: PaymentAuthority, right: PaymentAuthority): void {
  if (left.order.id !== right.order.id || left.order.orderNo !== right.order.orderNo || left.order.totalMinor !== right.order.totalMinor || left.order.currency !== right.order.currency) protocol("PAYMENT_ORDER_AUTHORITY_MISMATCH");
}
function sameAttempt(left: PaymentAttempt, right: PaymentAttempt): void {
  if (left.id !== right.id || left.orderId !== right.orderId || left.provider !== right.provider || left.amountMinor !== right.amountMinor || left.currency !== right.currency || left.createdAt !== right.createdAt || (left.providerPaymentId !== null && left.providerPaymentId !== right.providerPaymentId)) protocol("PAYMENT_INTENT_AUTHORITY_MISMATCH");
}
function bindAttempt(attempt: PaymentAttempt, authority: PaymentAuthority): void {
  if (attempt.orderId !== authority.order.id || attempt.amountMinor !== authority.order.totalMinor || attempt.currency !== authority.order.currency) protocol("PAYMENT_INTENT_ORDER_MISMATCH");
  const listed = authority.attempts.find(item => item.id === attempt.id);
  if (listed) sameAttempt(attempt, listed);
  else if (!authority.hasMoreAttempts) protocol("PAYMENT_INTENT_MISSING_FROM_AUTHORITY");
}

/** Every request in the POST / exact-key GET / order GET chain belongs to one verified session. */
export function createPaymentRepository(
  client: MobileApiClient,
  sessionBinding: string,
  currentSessionBinding: () => string | null,
): PaymentRepository {
  const assertSession = () => {
    if (sessionBinding.length < 16 || currentSessionBinding() !== sessionBinding) {
      throw new MobileApiError({ kind: "authentication", code: "PAYMENT_SESSION_CHANGED", message: "安全会话已变更，请重新验证账号后读取订单。" });
    }
  };
  async function read(path: string, options?: MobileApiRequestOptions): Promise<unknown> {
    assertSession();
    const result = await client.request<unknown>(path, { ...options, auth: "required", assertSessionBinding: assertSession, expectedSessionBinding: sessionBinding });
    assertSession();
    return result;
  }
  async function getAuthority(orderIdInput: string): Promise<PaymentAuthorityRead> {
    const orderId = uuid(orderIdInput);
    const authority = decodePaymentAuthorityRead(await read(`/api/orders/${orderId}/payment`));
    if (authority.order.id !== orderId) protocol("PAYMENT_ORDER_TARGET_MISMATCH");
    return authority;
  }
  async function recover(reference: PaymentIntentReference): Promise<RecoveredPaymentIntent> {
    let original: unknown;
    try {
      original = await read(`/api/orders/${reference.orderId}/payment-intents/by-idempotency/${reference.idempotencyKey}`);
    } catch (error) {
      if (error instanceof MobileApiError && error.kind === "server" && error.status === 404 && error.code === "PAYMENT_INTENT_NOT_FOUND") {
        throw new PaymentIntentLookupNotFoundError(error);
      }
      throw error;
    }
    const attempt = decodePaymentAttempt(original);
    if (attempt.orderId !== reference.orderId || attempt.provider !== reference.provider) protocol("PAYMENT_INTENT_TARGET_MISMATCH");
    const authority = await getAuthority(reference.orderId);
    bindAttempt(attempt, authority);
    const listed = authority.attempts.find(item => item.id === attempt.id);
    if (listed && Date.parse(listed.updatedAt) < Date.parse(attempt.updatedAt)) protocol("PAYMENT_INTENT_STALE_AUTHORITY");
    // The list may contain a newer provider fact; retain its verified state when present.
    return { attempt: listed ?? attempt, authority };
  }
  return {
    getAuthority,
    recoverIntent: reference => recover(normalizeReference(reference)),
    async createIntent(input) {
      const reference = normalizeReference(input);
      assertSession();
      const response = await client.requestWithMetadata<unknown>(`/api/orders/${reference.orderId}/payment-intents`, {
        method: "POST", auth: "required", body: { provider: reference.provider },
        idempotencyKey: reference.idempotencyKey, assertSessionBinding: assertSession, expectedSessionBinding: sessionBinding,
      });
      assertSession();
      if (response.idempotencyKey !== reference.idempotencyKey || typeof response.idempotencyReplayed !== "boolean"
        || response.status !== (response.idempotencyReplayed ? 200 : 201)) protocol("PAYMENT_IDEMPOTENCY_RECEIPT_INVALID", response.traceId);
      const receipt = decodePaymentAuthority(response.data);
      if (receipt.order.id !== reference.orderId) protocol("PAYMENT_ORDER_TARGET_MISMATCH", response.traceId);
      const recovered = await recover(reference);
      sameOrder(receipt, recovered.authority);
      bindAttempt(recovered.attempt, receipt);
      return recovered;
    },
    async refresh(orderIdInput) {
      const orderId = uuid(orderIdInput);
      // This endpoint queries the provider and can apply facts. It has no idempotency receipt contract.
      // An uncertain response is recovered through GET, never an automatic write replay.
      const refreshed = decodePaymentAuthorityRead(await read(`/api/orders/${orderId}/payment/refresh`, { method: "POST", replayPolicy: "never" }));
      if (refreshed.order.id !== orderId) protocol("PAYMENT_ORDER_TARGET_MISMATCH");
      const authority = await getAuthority(orderId);
      sameOrder(refreshed, authority);
      return authority;
    },
  };
}
