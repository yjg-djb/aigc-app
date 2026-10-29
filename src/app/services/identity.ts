import Keycloak, { type KeycloakTokenParsed } from "keycloak-js";

import { setApiAccessTokenProvider, setApiSessionRecoveryProvider } from "./httpClient";
import { identityConfiguration } from "./identityConfiguration";
import { phoneLoginHint } from "../../../clients/phone-registration/login-hint.ts";
import { completeManagementLogin, managementReturnUrl } from "./managementLoginTransition";

export type AuthRole = "consumer" | "merchant" | "admin";

export interface AuthUser {
  readonly id: string;
  readonly email?: string;
  readonly user_metadata: {
    readonly display_name?: string;
    readonly full_name?: string;
    readonly avatar_url?: string;
  };
  readonly app_metadata: { readonly role: AuthRole };
}

export interface AuthSession {
  readonly access_token: string;
  readonly assuranceLevel: "aal1" | "aal2";
  readonly authenticationMethods: readonly string[];
  readonly user: AuthUser;
}

type IdoToken = KeycloakTokenParsed & {
  readonly account_id?: string;
  readonly acr?: string | number;
  readonly amr?: readonly string[];
  readonly name?: string;
  readonly picture?: string;
  readonly preferred_username?: string;
  readonly realm_access?: { readonly roles?: readonly string[] };
};

const selectedIdentity = identityConfiguration(import.meta.env, window.location.pathname);
export const isIdentityConfigured = Boolean(selectedIdentity.configuration);
const client = selectedIdentity.configuration ? new Keycloak(selectedIdentity.configuration) : null;

const listeners = new Set<(session: AuthSession | null) => void>();
let initialization: Promise<boolean> | null = null;

function requireIdentity() {
  if (!client) throw new Error("OIDC 身份服务尚未配置");
  return client;
}

/**
 * Same rule as the API (engines/identity-provider.ts): a token from the dedicated store realm is a store manager
 * (merchant), one from the platform realm an administrator; only the consumer realm reads realm roles. The store
 * realm's own role is "store_manager", so reading realm roles there locked store accounts out of orders and after-sales.
 * The API stays the authority for every request.
 */
export function roleForDomain(token: Pick<IdoToken, "realm_access">, domain: "store" | "platform" | null): AuthRole {
  if (domain === "store") return "merchant";
  if (domain === "platform") return "admin";
  const roles = new Set(token.realm_access?.roles ?? []);
  if (roles.has("admin")) return "admin";
  if (roles.has("merchant")) return "merchant";
  return "consumer";
}

function roleFor(token: IdoToken): AuthRole {
  return roleForDomain(token, selectedIdentity.domain);
}

function methodsFor(token: IdoToken): readonly string[] {
  return Array.isArray(token.amr)
    ? token.amr.map(value => String(value).toLowerCase()).filter(Boolean)
    : [];
}

function assuranceFor(token: IdoToken, methods: readonly string[]): "aal1" | "aal2" {
  const acr = String(token.acr ?? "").toLowerCase();
  return ["2", "aal2", "gold"].includes(acr)
    || methods.some(method => ["otp", "totp", "mfa", "hwk"].includes(method))
    ? "aal2"
    : "aal1";
}

function sessionFromClient(): AuthSession | null {
  if (!client?.authenticated || !client.token || !client.tokenParsed?.sub) return null;
  const token = client.tokenParsed as IdoToken;
  const methods = methodsFor(token);
  const email = token.email ? String(token.email) : undefined;
  const displayName = String(token.name || token.preferred_username || email?.split("@")[0] || "用户");
  return {
    access_token: client.token,
    assuranceLevel: assuranceFor(token, methods),
    authenticationMethods: methods,
    user: {
      id: String(token.account_id || token.sub),
      ...(email ? { email } : {}),
      user_metadata: {
        display_name: displayName,
        full_name: displayName,
        ...(token.picture ? { avatar_url:String(token.picture) } : {}),
      },
      app_metadata: { role:roleFor(token) },
    },
  };
}

function emitSession() {
  const session = sessionFromClient();
  listeners.forEach(listener => listener(session));
  return session;
}

async function ensureInitialized(): Promise<boolean> {
  const identity = requireIdentity();
  initialization ??= identity.init({
    // Management enters one normal authorization request, which also resumes
    // existing SSO. Avoid a preceding top-level prompt=none round trip.
    ...(!selectedIdentity.management ? { onLoad: "check-sso" as const } : {}),
    checkLoginIframe: false,
    pkceMethod: "S256",
    silentCheckSsoFallback: false,
  }).then(authenticated => {
    if (authenticated && selectedIdentity.domain) completeManagementLogin(selectedIdentity.domain);
    identity.onAuthSuccess = emitSession;
    identity.onAuthRefreshSuccess = emitSession;
    identity.onAuthLogout = () => emitSession();
    identity.onAuthError = () => emitSession();
    identity.onTokenExpired = () => {
      void identity.updateToken(30).then(emitSession).catch(() => emitSession());
    };
    return authenticated;
  });
  return initialization;
}

export function initializeIdentityAuth() {
  setApiAccessTokenProvider(async () => {
    if (!client) return null;
    await ensureInitialized();
    if (!client.authenticated) return null;
    await client.updateToken(30);
    return client.token ?? null;
  });
  setApiSessionRecoveryProvider(client ? async () => {
    await ensureInitialized();
    if (!client.authenticated) return null;
    await client.updateToken(-1);
    emitSession();
    return client.token ?? null;
  } : null);
  return client ? ensureInitialized() : Promise.resolve(false);
}

export async function getCurrentSession(): Promise<AuthSession | null> {
  if (!client) return null;
  await ensureInitialized();
  if (client.authenticated) await client.updateToken(30);
  return sessionFromClient();
}

export async function signIn(loginHint?: string) {
  const hint = selectedIdentity.domain === "platform" ? loginHint?.trim() : phoneLoginHint(loginHint);
  const identity = requireIdentity();
  await ensureInitialized();
  return identity.login({
    redirectUri: selectedIdentity.management ? managementReturnUrl(window.location.href) : window.location.href,
    // Only the platform console asks for the one-time code; store accounts sign in with phone and password.
    ...(selectedIdentity.domain === "platform" ? { acr: { essential: true, values: ["2"] } } : {}),
    ...(hint ? { loginHint:hint } : {}),
  });
}

export async function signUp() {
  // Public registration is phone verification through the dedicated form. Never bypass it
  // through Keycloak's generic registration, including when a legacy caller invokes this helper.
  throw new Error("平台账号仅限内部授权，不开放自助注册；APP 和店铺请使用手机号注册入口。");
}

export async function startPasswordRecovery(loginHint?: string) {
  return signIn(loginHint);
}

/** Ask for the password again (a fresh sign-in, no one-time code) and come back to this page. Store money actions
 * require a password entered within the last 10 minutes. */
export async function reauthenticate() {
  const identity = requireIdentity();
  await ensureInitialized();
  return identity.login({ prompt: "login", redirectUri: window.location.href });
}

export async function requestMfa() {
  const identity = requireIdentity();
  await ensureInitialized();
  return identity.login({
    acr: { essential:true,values:["2"] },
    redirectUri: window.location.href,
  });
}

export async function manageIdentity() {
  const identity = requireIdentity();
  await ensureInitialized();
  return identity.accountManagement();
}

export async function signOut() {
  const identity = requireIdentity();
  await ensureInitialized();
  return identity.logout({ redirectUri:window.location.origin + (selectedIdentity.domain ? `/manage/${selectedIdentity.domain}?signed-out=1` : "") });
}

export function onAuthStateChange(callback: (session: AuthSession | null) => void) {
  listeners.add(callback);
  return () => listeners.delete(callback);
}
