import { createContext, useContext } from "react";
import type { PaymentRuntime } from "./paymentRuntime.ts";
import type { PaymentRecoveryOwner } from "./paymentRecoveryOwner.ts";

export const PaymentSessionContext = createContext<{ readonly runtime: PaymentRuntime; readonly owner: PaymentRecoveryOwner } | null>(null);
export function usePaymentSession() { return useContext(PaymentSessionContext); }
