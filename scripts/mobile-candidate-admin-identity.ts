import { randomBytes, randomUUID } from "node:crypto";
import { candidateNames } from "./mobile-candidate-package.ts";
import { createTlsCandidatePackage } from "./mobile-candidate-tls-policy.ts";

export const CANDIDATE_ADMIN_CLIENT = "ido-candidate-admin" as const;
export type CandidateBaseRealm = ReturnType<typeof createTlsCandidatePackage>["realm"];
export interface CandidateAdminIdentity {
  subject: string;
  username: string;
  /** Process memory only: never serialize this frame with the realm/report. */
  password: string;
  clientId: typeof CANDIDATE_ADMIN_CLIENT;
  redirectUri: string;
}

export function candidateAdminCallback(origin: string): string {
  // The administrator extension is only accepted by the reviewed TLS candidate runtime.
  if (!/^https:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/u.test(origin)) throw Error("CANDIDATE_ADMIN_ORIGIN_INVALID");
  let url: URL;
  try { url = new URL(origin); } catch { throw Error("CANDIDATE_ADMIN_ORIGIN_INVALID"); }
  if (url.origin !== origin) throw Error("CANDIDATE_ADMIN_ORIGIN_INVALID");
  return `${origin}/mobile-candidate/admin/callback`;
}

/** Same LoA1 password / LoA2 REQUIRED OTP structure as ops/local/keycloak/ido-realm.json.
 * Reference: https://www.keycloak.org/docs/26.7.0/server_admin/#_step-up-flow
 * No hardcoded aal/acr/amr mapper: ACR comes from completed authentication executions.
 */
function stepUp() {
  const execution = (authenticator: string, priority: number, authenticatorConfig?: string) => ({
    authenticator, priority, authenticatorFlow: false, requirement: "REQUIRED", userSetupAllowed: false,
    ...(authenticatorConfig ? { authenticatorConfig } : {}),
  });
  const subflow = (flowAlias: string, priority: number, requirement: string) => ({
    flowAlias, priority, requirement, authenticatorFlow: true, userSetupAllowed: false,
  });
  const flow = (alias: string, topLevel: boolean, authenticationExecutions: object[]) => ({
    alias, providerId: "basic-flow", topLevel, builtIn: false, authenticationExecutions,
  });
  return {
    browserFlow: "ido-browser-step-up",
    authenticatorConfig: [1, 2].map(level => ({ alias: `ido-loa-${level}-config`,
      config: { "loa-condition-level": String(level), "loa-max-age": level === 1 ? "36000" : "0" } })),
    authenticationFlows: [
      flow("ido-browser-step-up", true, [
        { ...execution("auth-cookie", 0), requirement: "ALTERNATIVE" }, subflow("ido-auth-flow", 1, "ALTERNATIVE"),
      ]),
      flow("ido-auth-flow", false, [subflow("ido-loa-1", 0, "CONDITIONAL"), subflow("ido-loa-2", 1, "CONDITIONAL")]),
      flow("ido-loa-1", false, [execution("conditional-level-of-authentication", 0, "ido-loa-1-config"), execution("auth-username-password-form", 1)]),
      flow("ido-loa-2", false, [execution("conditional-level-of-authentication", 0, "ido-loa-2-config"), execution("auth-otp-form", 1)]),
    ],
  };
}

/** Returns an extension for writePackage({realmExtension}). Only result.realm is a disk artifact.
 * Pass result.identityEnvironment to the identity container through the existing stdin secret frame.
 * Keep result.admin, password and all later TOTP/token values in the caller's process memory.
 */
export function createCandidateAdminRealmExtension(options: { password?: string } = {}) {
  return (baseRealm: CandidateBaseRealm, context: { id: string; origin: string }) => {
    const names = candidateNames(context.id), redirectUri = candidateAdminCallback(context.origin);
    // Compare the complete reviewed TLS baseline, preserving sslRequired=all and role boundaries.
    if (JSON.stringify(baseRealm) !== JSON.stringify(createTlsCandidatePackage(context.id, context.origin).realm)) throw Error("CANDIDATE_ADMIN_BASE_REALM_REJECTED");
    const password = options.password ?? randomBytes(32).toString("hex");
    if (!/^[a-f0-9]{64}$/u.test(password)) throw Error("CANDIDATE_ADMIN_PASSWORD_INVALID");
    const subject = randomUUID(), username = `candidate-admin-${subject}`;
    const base = structuredClone(baseRealm);
    const mapper = (name: string, protocolMapper: string, config: Record<string, string>) => ({
      name, protocol: "openid-connect", protocolMapper, consentRequired: false, config,
    });
    const realm = {
      ...base, realm: names.realm, ...stepUp(),
      otpPolicyType: "totp", otpPolicyAlgorithm: "HmacSHA256", otpPolicyDigits: 6, otpPolicyPeriod: 30,
      otpPolicyLookAheadWindow: 1,
      // Configure only the synthetic administrator; consumer accounts retain no required actions.
      requiredActions: [{ alias: "CONFIGURE_TOTP", name: "Configure OTP", providerId: "CONFIGURE_TOTP", enabled: true, defaultAction: false, priority: 10 }],
      roles: { realm: [...base.roles.realm, { name: "admin" }] },
      users: [...base.users, { id: subject, username, enabled: true, emailVerified: true,
        email: `${username}@candidate.invalid`, firstName: "Synthetic", lastName: "Administrator",
        realmRoles: ["admin"], requiredActions: ["CONFIGURE_TOTP"],
        credentials: [{ type: "password", temporary: false, value: "${CANDIDATE_ADMIN_PASSWORD}" }],
      }],
      clients: [...base.clients, {
        clientId: CANDIDATE_ADMIN_CLIENT, protocol: "openid-connect", publicClient: true, enabled: true,
        standardFlowEnabled: true, implicitFlowEnabled: false, directAccessGrantsEnabled: false, serviceAccountsEnabled: false,
        redirectUris: [redirectUri], webOrigins: [context.origin], fullScopeAllowed: false,
        defaultClientScopes: ["basic", "profile", "email"], optionalClientScopes: [],
        attributes: { "pkce.code.challenge.method": "S256", "minimum.acr.value": "2", "default.acr.values": "2",
          "acr.loa.map": JSON.stringify({ "1": 1, "2": 2 }), "post.logout.redirect.uris": redirectUri,
          "oauth2.device.authorization.grant.enabled": "false", "oidc.ciba.grant.enabled": "false" },
        protocolMappers: [
          mapper("app-api-audience", "oidc-audience-mapper", { "included.custom.audience": "ido-app-api", "access.token.claim": "true", "id.token.claim": "false" }),
          mapper("flow-authentication-level", "oidc-acr-mapper", { "access.token.claim": "true", "id.token.claim": "true" }),
          mapper("application-realm-roles", "oidc-usermodel-realm-role-mapper", { "claim.name": "realm_access.roles", "jsonType.label": "String", multivalued: "true", "access.token.claim": "true", "id.token.claim": "false" }),
        ],
      }],
      // Restrict this client's role scope to the application role, not Keycloak management roles.
      scopeMappings: [{ client: CANDIDATE_ADMIN_CLIENT, roles: ["admin"] }],
    };
    const admin: CandidateAdminIdentity = { subject, username, password, clientId: CANDIDATE_ADMIN_CLIENT, redirectUri };
    return { realm, identityEnvironment: { CANDIDATE_ADMIN_PASSWORD: password }, admin };
  };
}

export type CandidateAdminRealmExtension = ReturnType<typeof createCandidateAdminRealmExtension>;
export type CandidateAdminRealm = ReturnType<CandidateAdminRealmExtension>["realm"];
