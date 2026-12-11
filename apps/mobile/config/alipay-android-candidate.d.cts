export const candidate: Readonly<{
  id: string; acceptedAt: string; apiBaseUrl: string; issuer: string; expiresAt: string; applicationId: string;
  alipay: Readonly<{ appId: string; sellerId: string; notifyUrl: string }>;
}>;
export const productionCandidate: Readonly<{
  id: string; acceptedAt: string; apiBaseUrl: string; issuer: string; expiresAt: null; applicationId: string;
  alipay: Readonly<{ appId: string; sellerId: string; notifyUrl: string }>;
}>;
export function androidCandidateRuntimeAllowed(native: unknown, platform: string, apiBaseUrl: string | null, now?: number): boolean;
