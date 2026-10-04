export type ManagementIdentityDomain = "store" | "platform";
export interface ManagementIdentityPackageOptions {
  readonly identityBaseUrl: string;
  readonly managementOrigin: string;
  readonly consumerIssuer: string;
}
export interface ManagementProtocolMapper {
  readonly name: string;
  readonly protocol: "openid-connect";
  readonly protocolMapper: "oidc-audience-mapper" | "oidc-amr-mapper" | "oidc-acr-mapper";
  readonly consentRequired: false;
  readonly config: Readonly<Record<string, string>>;
}
export interface ManagementIdentityClient {
  readonly clientId: `ido-${ManagementIdentityDomain}`;
  readonly name: string;
  readonly description: string;
  readonly enabled: true;
  readonly protocol: "openid-connect";
  readonly publicClient: true;
  readonly standardFlowEnabled: true;
  readonly implicitFlowEnabled: false;
  readonly directAccessGrantsEnabled: false;
  readonly serviceAccountsEnabled: false;
  readonly frontchannelLogout: true;
  readonly redirectUris: readonly [string, string];
  readonly webOrigins: readonly [string];
  readonly attributes: Readonly<Record<string, string>>;
  readonly defaultClientScopes: readonly string[];
  readonly optionalClientScopes: readonly [];
  readonly protocolMappers: readonly ManagementProtocolMapper[];
}
export interface ManagementAuthenticationExecution {
  readonly authenticator?: string;
  readonly authenticatorConfig?: string;
  readonly flowAlias?: string;
  readonly authenticatorFlow: boolean;
  readonly requirement: "ALTERNATIVE" | "CONDITIONAL" | "REQUIRED";
  readonly priority: number;
  readonly userSetupAllowed: false;
}
/** Public shape from the two checked-in realm templates after the package's safety overrides. */
export interface ManagementIdentityRealm {
  readonly realm: `ido-${ManagementIdentityDomain}`;
  readonly displayName: string;
  readonly enabled: true;
  readonly sslRequired: "all";
  readonly registrationAllowed: false;
  readonly registrationEmailAsUsername: false;
  readonly rememberMe: false;
  readonly verifyEmail: true;
  readonly resetPasswordAllowed: false;
  readonly loginWithEmailAllowed: true;
  readonly duplicateEmailsAllowed: false;
  readonly bruteForceProtected: true;
  readonly permanentLockout: false;
  readonly failureFactor: number;
  readonly waitIncrementSeconds: number;
  readonly maxFailureWaitSeconds: number;
  readonly maxDeltaTimeSeconds: number;
  readonly passwordPolicy: string;
  readonly otpPolicyType: "totp";
  readonly otpPolicyAlgorithm: "HmacSHA256";
  readonly otpPolicyDigits: 6;
  readonly otpPolicyPeriod: 30;
  readonly revokeRefreshToken: true;
  readonly refreshTokenMaxReuse: 0;
  readonly users?: never;
  readonly smtpServer?: never;
  readonly roles: { readonly realm: readonly { readonly name: string; readonly description: string }[] };
  readonly requiredActions: readonly { readonly alias: string; readonly name: string; readonly providerId: string; readonly enabled: boolean; readonly defaultAction: boolean; readonly priority: number }[];
  readonly browserFlow: string;
  readonly authenticatorConfig: readonly { readonly alias: string; readonly config: Readonly<Record<string, string>> }[];
  readonly authenticationFlows: readonly { readonly alias: string; readonly description: string; readonly providerId: "basic-flow"; readonly topLevel: boolean; readonly builtIn: false; readonly authenticationExecutions: readonly ManagementAuthenticationExecution[] }[];
  readonly clients: readonly [ManagementIdentityClient];
}
export interface ManagementIdentityPackage {
  readonly scope: "public-management-identity-configuration";
  readonly deploymentReady: false;
  readonly consumerIssuer: string;
  readonly realms: readonly [ManagementIdentityRealm, ManagementIdentityRealm];
  readonly apiEnvironment: Readonly<Record<string, string | undefined>> & Readonly<Record<`${Uppercase<ManagementIdentityDomain>}_OIDC_${"ISSUER_URL" | "CLIENT_ID" | "AUDIENCE" | "JWKS_URL"}`, string>>;
  readonly webEnvironment: Readonly<Record<string, string | undefined>> & Readonly<Record<`VITE_${Uppercase<ManagementIdentityDomain>}_OIDC_${"URL" | "REALM" | "CLIENT_ID"}`, string>>;
  readonly activationEnvironment: {
    readonly MANAGEMENT_SUPERVISION_ENABLED: "true";
    readonly MANAGEMENT_ACCOUNTS_ENABLED: "true";
    readonly APP_SCHEMA_VERSION: "0123_management_account_domains";
  };
  readonly requiredBeforeActivation: readonly string[];
}
export interface ManagementIdentityProbeResult {
  readonly scope: "public-discovery-only";
  readonly ready: boolean;
  readonly authenticatedAcceptance: false;
  readonly results: readonly { readonly domain: ManagementIdentityDomain; readonly status: number | null; readonly ready: boolean; readonly error?: "DISCOVERY_UNAVAILABLE_OR_INVALID" }[];
}
export function createManagementIdentityPackage(options: ManagementIdentityPackageOptions): Promise<ManagementIdentityPackage>;
export function probeManagementIdentityPackage(pack: Pick<ManagementIdentityPackage, "apiEnvironment">,
  fetcher?: (url: string, init: RequestInit & { readonly redirect: "error"; readonly signal: AbortSignal }) => Promise<Response>): Promise<ManagementIdentityProbeResult>;
