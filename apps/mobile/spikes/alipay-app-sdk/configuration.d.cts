export type AlipaySpikeConfiguration = {
  readonly environment: "development" | "release-evidence";
  readonly applicationId: string;
  readonly scheme: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly apiBaseUrl: string | null;
  readonly oidcIssuer: string | null;
  readonly oidcRegistrationVerified: boolean;
  readonly alipay: null | { readonly appId: string; readonly sellerId: string; readonly notifyUrl: string; readonly testPaymentAuthorized: boolean };
};
export function resolveSpikeConfiguration(input: unknown): AlipaySpikeConfiguration;
