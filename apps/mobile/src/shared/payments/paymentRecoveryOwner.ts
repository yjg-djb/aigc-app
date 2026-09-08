import type { PaymentRecoveryReference } from "./paymentConfirmationController.ts";

/** In-memory references only. This owner never retains action parameters or payment facts. */
export function createPaymentRecoveryOwner(binding: string | null) {
  const references = new Map<string, PaymentRecoveryReference>();
  let active = true;
  const copy = (value: PaymentRecoveryReference): PaymentRecoveryReference => ({ sessionBinding: value.sessionBinding,
    intent: { orderId: value.intent.orderId, provider: value.intent.provider, idempotencyKey: value.intent.idempotencyKey },
    creationUnconfirmed: value.creationUnconfirmed });
  return {
    matches(value: string | null) { return active && binding !== null && binding === value; },
    read(orderId: string) { const value = active ? references.get(orderId) : undefined; return value ? copy(value) : null; },
    save(orderId: string, value: PaymentRecoveryReference | null) {
      if (!active || !binding || !value || value.sessionBinding !== binding || value.intent.orderId !== orderId) return;
      references.set(orderId, copy(value));
    },
    dispose() { active = false; references.clear(); },
  };
}
export type PaymentRecoveryOwner = ReturnType<typeof createPaymentRecoveryOwner>;
