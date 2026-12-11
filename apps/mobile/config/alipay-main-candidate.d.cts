export const candidate: Readonly<{
  id: string; acceptedAt: string; apiBaseUrl: string; issuer: string; expiresAt: string; bundleId: string; paymentScheme: string;
  alipay: Readonly<{ appId: string; sellerId: string; notifyUrl: string }>;
}>;
export const productionCandidate: Readonly<{
  id: string; acceptedAt: string; apiBaseUrl: string; issuer: string; expiresAt: null; bundleId: string; paymentScheme: string;
  alipay: Readonly<{ appId: string; sellerId: string; notifyUrl: string }>;
}>;
export function candidateRuntimeAllowed(native: unknown, platform: string, apiBaseUrl: string | null, now?: number): boolean;
