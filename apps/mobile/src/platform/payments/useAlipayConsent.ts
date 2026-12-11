import { createContext, useContext } from "react";
export type AlipayConsent = {
  readonly enabled: boolean;
  readonly accepted: boolean;
  readonly remembered?: boolean;
  readonly setAccepted: (accepted: boolean) => void;
};
export const AlipayConsentContext = createContext<AlipayConsent | null>(null);
export function useAlipayConsent() { return useContext(AlipayConsentContext); }
