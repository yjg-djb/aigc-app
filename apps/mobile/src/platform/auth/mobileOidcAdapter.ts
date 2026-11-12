import { phoneLoginHint } from "../../../../../clients/phone-registration/login-hint.ts";
import {
  AuthRequest,
  CodeChallengeMethod,
  ResponseType,
  TokenError,
  TokenTypeHint,
  exchangeCodeAsync,
  fetchDiscoveryAsync,
  fetchUserInfoAsync,
  makeRedirectUri,
  refreshAsync,
  type DiscoveryDocument,
  type TokenResponse,
} from "expo-auth-session";
import * as WebBrowser from "expo-web-browser";

import { MobileApiError } from "../network/apiError.ts";
import { revokeMobileRefreshToken } from "../network/oidcRevocation.ts";
import {
  clearStoredMobileSession,
  isCredentialStoreAvailable,
  readStoredMobileSession,
  readStoredMobileSessionSummary,
  writeStoredMobileSession,
  StoredSessionConflictError,
  StoredSessionInvalidError,
  type StoredMobileSession,
  type StoredMobileSessionSummary,
  type StoredSessionMatch,
} from "./credentialStore.ts";
import type { OidcAdapterConfiguration, OidcCredentialStore } from "./oidcAdapterContract.ts";
import { mobileOidcConfiguration } from "./oidcContract.ts";
import { createCredentialOperationCoordinator } from "./credentialOperationCoordinator.ts";
import type { MobileApiAccessSession, MobileApiSessionProvider, MobileSessionRecoveryFailureKind } from "./sessionContract.ts";

WebBrowser.maybeCompleteAuthSession();

const OIDC_SCOPES = ["openid", "profile", "email"] as const;

export type PasswordAccount = { readonly sessionBinding: string; readonly phone: string | null };

type VerifiedDiscovery = DiscoveryDocument & {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  revocationEndpoint: string;
  endSessionEndpoint: string;
};

export type MobileSessionOperationResult = {
  readonly summary: StoredMobileSessionSummary;
  readonly browserSessionEnded: boolean | null;
  readonly refreshTokenRevoked: boolean;
};

export type MobileSessionErrorCode =
  | "AUTH_CONFIGURATION_UNAVAILABLE"
  | "CREDENTIAL_STORAGE_UNAVAILABLE"
  | "DISCOVERY_INVALID"
  | "USER_CANCELLED"
  | "AUTHORIZATION_FAILED"
  | "TOKEN_EXCHANGE_FAILED"
  | "SESSION_MISSING"
  | "SESSION_READ_FAILED"
  | "SESSION_SUPERSEDED"
  | "SESSION_OPERATION_IN_PROGRESS"
  | "REFRESH_FAILED"
  | "REFRESH_REJECTED"
  | "CREDENTIAL_WRITE_FAILED"
  | "LOGOUT_FAILED"
  | "PASSWORD_SESSION_CLEANUP_FAILED"
  | "PASSWORD_RESULT_UNCONFIRMED"
  | "PASSWORD_CHANGE_FAILED"
  | "PASSWORD_ACCOUNT_MISMATCH";

type MobileSessionErrorOptions = {
  readonly cause?: unknown;
  readonly kind: MobileSessionRecoveryFailureKind;
  readonly retryable?: boolean;
  readonly sessionInvalidated?: boolean;
};

export class MobileSessionError extends Error {
  readonly code: MobileSessionErrorCode;
  readonly kind: MobileSessionRecoveryFailureKind;
  readonly retryable: boolean;
  readonly sessionInvalidated: boolean;

  constructor(code: MobileSessionErrorCode, message: string, options: MobileSessionErrorOptions) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "MobileSessionError";
    this.code = code;
    this.kind = options.kind;
    this.retryable = options.retryable ?? false;
    this.sessionInvalidated = options.sessionInvalidated ?? false;
  }
}

function configuredOidc(configuration: OidcAdapterConfiguration) {
  if (configuration.status === "unavailable") {
    throw new MobileSessionError("AUTH_CONFIGURATION_UNAVAILABLE", configuration.message, { kind: "configuration" });
  }
  return configuration;
}

function supersededSession(cause?: StoredSessionConflictError): MobileSessionError {
  return new MobileSessionError("SESSION_SUPERSEDED", "本机会话已发生变化，旧操作未修改当前凭据，请重新读取账号状态。", {
    cause,
    kind: "authentication",
    sessionInvalidated: false,
  });
}

async function clearMatchingSession(credentials: OidcCredentialStore, expected: StoredSessionMatch | null): Promise<void> {
  try {
    await credentials.clearStoredMobileSession(expected);
  } catch (cause) {
    if (cause instanceof StoredSessionConflictError) throw supersededSession(cause);
    throw cause;
  }
}

function verifiedProviderEndpoint(value: string | undefined, name: string, issuer: string): string {
  if (!value) throw new MobileSessionError("DISCOVERY_INVALID", `${name} 未由身份服务提供。`, { kind: "protocol" });
  try {
    const endpoint = new URL(value);
    const approvedIssuer = new URL(issuer);
    const approvedPath = approvedIssuer.pathname.replace(/\/+$/u, "");
    const isUnderIssuer = endpoint.origin === approvedIssuer.origin
      && (endpoint.pathname === approvedPath || endpoint.pathname.startsWith(`${approvedPath}/`));
    if (endpoint.protocol !== "https:" || !isUnderIssuer || endpoint.username || endpoint.password || endpoint.hash) {
      throw new Error("endpoint outside approved issuer");
    }
    return endpoint.toString();
  } catch (cause) {
    throw new MobileSessionError("DISCOVERY_INVALID", `${name} 与已批准的 HTTPS Issuer 不匹配。`, { cause, kind: "protocol" });
  }
}

async function loadVerifiedDiscovery(config: OidcAdapterConfiguration): Promise<VerifiedDiscovery> {
  const configuration = configuredOidc(config);
  let discovery: DiscoveryDocument;
  try {
    discovery = await fetchDiscoveryAsync(configuration.issuer);
  } catch (cause) {
    throw new MobileSessionError("DISCOVERY_INVALID", "无法读取身份服务 Discovery，请检查网络后重试。", {
      cause,
      kind: "network",
      retryable: true,
    });
  }
  const metadata = discovery.discoveryDocument;
  if (!metadata || metadata.issuer !== configuration.issuer
    || !Array.isArray(metadata.response_types_supported) || !metadata.response_types_supported.includes("code")
    || !Array.isArray(metadata.code_challenge_methods_supported) || !metadata.code_challenge_methods_supported.includes(CodeChallengeMethod.S256)) {
    throw new MobileSessionError("DISCOVERY_INVALID", "身份服务的 Issuer、授权码或 PKCE S256 声明与当前配置不一致。", { kind: "protocol" });
  }
  return {
    ...discovery,
    authorizationEndpoint: verifiedProviderEndpoint(discovery.authorizationEndpoint, "Authorization Endpoint", configuration.issuer),
    tokenEndpoint: verifiedProviderEndpoint(discovery.tokenEndpoint, "Token Endpoint", configuration.issuer),
    revocationEndpoint: verifiedProviderEndpoint(discovery.revocationEndpoint, "Revocation Endpoint", configuration.issuer),
    endSessionEndpoint: verifiedProviderEndpoint(discovery.endSessionEndpoint, "End Session Endpoint", configuration.issuer),
  };
}

function exactRedirectUri(config: OidcAdapterConfiguration): string {
  const configuration = configuredOidc(config);
  const redirectUri = makeRedirectUri({ native: configuration.redirectUri });
  if (redirectUri !== configuration.redirectUri) {
    throw new MobileSessionError("AUTHORIZATION_FAILED", "当前二进制回调地址与身份服务注册值不一致。 ", { kind: "configuration" });
  }
  return redirectUri;
}

function storedSessionFromTokenResponse(
  response: TokenResponse,
  sessionBinding: string,
  previous?: StoredMobileSession,
): StoredMobileSession {
  const refreshToken = response.refreshToken ?? previous?.refreshToken;
  if (!refreshToken) {
    throw new MobileSessionError("TOKEN_EXCHANGE_FAILED", "身份服务未返回可安全保存的 Refresh Token。 ", { kind: "protocol" });
  }
  return {
    accessToken: response.accessToken,
    refreshToken,
    idToken: response.idToken ?? previous?.idToken ?? null,
    issuedAt: response.issuedAt,
    expiresIn: response.expiresIn ?? null,
    scope: response.scope ?? null,
    sessionBinding,
    ...(previous?.browserLogoutRequired ? { browserLogoutRequired: true } : {}),
  };
}

async function requireCredentialStorage(credentials: OidcCredentialStore): Promise<void> {
  if (!(await credentials.isCredentialStoreAvailable())) {
    throw new MobileSessionError(
      "CREDENTIAL_STORAGE_UNAVAILABLE",
      "当前运行时不支持安全凭据存储，请使用已批准的 Development Build。",
      { kind: "configuration" },
    );
  }
}

async function readSession(credentials: OidcCredentialStore): Promise<StoredMobileSession | null> {
  try {
    await requireCredentialStorage(credentials);
    return await credentials.readStoredMobileSession();
  } catch (error) {
    if (error instanceof MobileSessionError) throw error;
    throw sessionReadFailure(error);
  }
}

function sessionReadFailure(cause: unknown): MobileSessionError {
  const invalid = cause instanceof StoredSessionInvalidError;
  return new MobileSessionError("SESSION_READ_FAILED", invalid
    ? "本机登录资料不完整，已清理，请重新登录。"
    : "暂时无法读取本机登录资料，请稍后重试。", {
    cause, kind: invalid ? "authentication" : "server",
    retryable: !invalid, sessionInvalidated: invalid,
  });
}

class ApprovedMobileOidcAdapter implements MobileApiSessionProvider {
  private readonly configuration: OidcAdapterConfiguration;
  private readonly credentials: OidcCredentialStore;
  constructor(configuration: OidcAdapterConfiguration, credentials: OidcCredentialStore) {
    this.configuration = configuration;
    this.credentials = credentials;
  }

  private readonly operations = createCredentialOperationCoordinator<{
    readonly accessToken: string;
    readonly summary: StoredMobileSessionSummary;
  } | null>({
    busy: () => new MobileSessionError("SESSION_OPERATION_IN_PROGRESS", "登录或退出正在处理，请完成后重试账号请求。", { kind: "server", retryable: true }),
    superseded: () => supersededSession(),
  });

  async readAccessToken(): Promise<string | null> {
    const session = await this.operations.observe(() => readSession(this.credentials));
    return session?.accessToken ?? null;
  }

  async readSummary(): Promise<StoredMobileSessionSummary> {
    await requireCredentialStorage(this.credentials);
    try {
      return await this.credentials.readStoredMobileSessionSummary();
    } catch (error) {
      throw sessionReadFailure(error);
    }
  }

  signIn(loginHint?: string): Promise<StoredMobileSessionSummary> {
    return this.operations.changeIdentity(() => this.performSignIn(loginHint));
  }

  /** Development integration seam; no endpoint or production flag is enabled here.
   * The approved challenge adapter must obtain a code from the full identity flow.
   */
  signInWithNativeChallenge(authorize: (challenge: string, signal: AbortSignal) => Promise<string>, signal: AbortSignal, passwordAccount?: PasswordAccount): Promise<StoredMobileSessionSummary> {
    return this.operations.changeIdentity(async () => {
      await requireCredentialStorage(this.credentials);
      let previous = await readSession(this.credentials);
      if (passwordAccount) {
        if (!previous || previous.sessionBinding !== passwordAccount.sessionBinding) throw supersededSession();
        if (previous.expiresIn !== null && (previous.issuedAt + previous.expiresIn) * 1_000 <= Date.now() + 15_000) {
          await this.performRecovery({ accessToken: previous.accessToken, sessionBinding: previous.sessionBinding });
          previous = await readSession(this.credentials);
        }
        if (!previous || previous.sessionBinding !== passwordAccount.sessionBinding) throw supersededSession();
      }
      const configuration = configuredOidc(this.configuration);
      const discovery = await loadVerifiedDiscovery(this.configuration);
      const expectedIdentity = passwordAccount && previous ? await this.passwordIdentity(previous.accessToken, discovery) : null;
      if (passwordAccount && (!expectedIdentity?.phone || expectedIdentity.phone !== passwordAccount.phone)) {
        throw new MobileSessionError("PASSWORD_ACCOUNT_MISMATCH", "当前账号绑定的手机号已变化，请重新打开修改密码页面。", { kind: "authentication" });
      }
      const redirectUri = exactRedirectUri(this.configuration);
      let passwordAttempted = false;
      const cancelled = () => {
        if (signal.aborted && passwordAttempted) throw new MobileSessionError("PASSWORD_RESULT_UNCONFIRMED", "密码可能已修改，请用新密码或短信重新登录确认。", { kind: "authentication" });
        if (signal.aborted) throw new MobileSessionError("USER_CANCELLED", "登录已取消。", { kind: "cancelled" });
      };
      cancelled();
      const request = new AuthRequest({ clientId: configuration.clientId, redirectUri,
        responseType: ResponseType.Code, scopes: [...OIDC_SCOPES], usePKCE: true, codeChallengeMethod: CodeChallengeMethod.S256 });
      // Generates PKCE without promptAsync or browser navigation.
      await request.makeAuthUrlAsync(discovery);
      cancelled();
      if (!request.codeChallenge || !request.codeVerifier) throw new MobileSessionError("AUTHORIZATION_FAILED", "无法创建安全登录请求。", { kind: "protocol" });
      let code: string;
      passwordAttempted = Boolean(passwordAccount);
      try { code = await authorize(request.codeChallenge, signal); }
      catch (error) {
        if (passwordAccount && error instanceof Error && "code" in error && ["UNAVAILABLE", "CANCELLED"].includes(String(error.code))) {
          throw new MobileSessionError("PASSWORD_RESULT_UNCONFIRMED", "密码可能已修改，请用新密码或短信重新登录确认。", { kind: "authentication" });
        }
        throw error;
      }
      cancelled();
      if (!/^[\x21-\x7e]{1,4096}$/u.test(code)) throw new MobileSessionError(passwordAccount ? "PASSWORD_RESULT_UNCONFIRMED" : "AUTHORIZATION_FAILED", "身份服务未返回有效授权码，请重新登录确认。", { kind: "protocol" });
      let token: TokenResponse;
      try {
        token = await exchangeCodeAsync({ clientId: configuration.clientId, redirectUri, code,
          extraParams: { code_verifier: request.codeVerifier } }, discovery);
      } catch {
        if (passwordAccount) throw new MobileSessionError("PASSWORD_RESULT_UNCONFIRMED", "密码可能已修改，请用新密码或短信重新登录确认。", { kind: "authentication" });
        throw new MobileSessionError("TOKEN_EXCHANGE_FAILED", "登录未完成，请重新尝试。", { kind: "server" });
      }
      const stored = { ...storedSessionFromTokenResponse(token, `native-oidc-session:${request.state}`),
        ...(previous && (previous.browserLogoutRequired || !previous.sessionBinding.startsWith("native-oidc-session:")) ? { browserLogoutRequired: true } : {}) };
      const discardGrant = async () => {
        try {
          const revoked = await revokeMobileRefreshToken({ endpoint: discovery.revocationEndpoint, clientId: configuration.clientId,
            token: stored.refreshToken, tokenTypeHint: TokenTypeHint.RefreshToken });
          if (!revoked) throw new Error("Revocation not confirmed");
        } catch {
          throw new MobileSessionError(passwordAccount ? "PASSWORD_SESSION_CLEANUP_FAILED" : "LOGOUT_FAILED",
            "验证未完成，且新验证会话未能确认撤销。请重新登录确认账号安全。", { kind: "authentication" });
        }
      };
      try {
        if (expectedIdentity && (await this.passwordIdentity(stored.accessToken, discovery)).subject !== expectedIdentity.subject) {
          throw new MobileSessionError("PASSWORD_ACCOUNT_MISMATCH", "密码操作返回的账号与当前账号不一致，APP 未切换账号。请重新登录确认。", { kind: "authentication" });
        }
        cancelled();
        const summary = await this.credentials.writeStoredMobileSession(stored, previous);
        if (signal.aborted) {
          // Restore only this operation's stored generation. A replacement identity is never overwritten.
          if (previous) await this.credentials.writeStoredMobileSession(previous, stored);
          else await clearMatchingSession(this.credentials, stored);
          cancelled();
        }
        return summary;
      } catch (error) {
        await discardGrant();
        if (error instanceof MobileSessionError && ["USER_CANCELLED", "PASSWORD_RESULT_UNCONFIRMED", "PASSWORD_ACCOUNT_MISMATCH"].includes(error.code)) throw error;
        if (passwordAccount) throw new MobileSessionError("PASSWORD_RESULT_UNCONFIRMED", "密码可能已修改，但当前账号验证或安全保存未完成，请用新密码或短信重新登录确认。", { kind: "authentication" });
        throw new MobileSessionError("CREDENTIAL_WRITE_FAILED", "登录凭据无法安全保存，请重新登录。", { kind: "authentication", sessionInvalidated: true });
      }
    });
  }

  private async passwordIdentity(accessToken: string, discovery: VerifiedDiscovery): Promise<{ subject: string; phone: string | null }> {
    const userInfoEndpoint = verifiedProviderEndpoint(discovery.userInfoEndpoint, "UserInfo Endpoint", configuredOidc(this.configuration).issuer);
    let info: unknown;
    try { info = await fetchUserInfoAsync({ accessToken }, { userInfoEndpoint }); }
    catch { throw new MobileSessionError("PASSWORD_CHANGE_FAILED", "暂时无法核对账号身份，请恢复网络后重试。", { kind: "network", retryable: true }); }
    if (!info || typeof info !== "object" || !("sub" in info) || typeof info.sub !== "string" || !info.sub.trim()) {
      throw new MobileSessionError("PASSWORD_CHANGE_FAILED", "身份服务未返回可核对的账号，请重新登录后重试。", { kind: "protocol" });
    }
    // Phone-as-username is server-issued identity data. The existing reset endpoint independently proves phone ownership by SMS.
    const username = "preferred_username" in info ? info.preferred_username : null;
    return { subject: info.sub, phone: typeof username === "string" && /^\+861[3-9][0-9]{9}$/u.test(username) ? username : null };
  }

  async readPasswordAccount(expectedBinding: string): Promise<PasswordAccount> {
    const access = await this.readAccessSession();
    if (!access || access.sessionBinding !== expectedBinding) throw supersededSession();
    const identity = await this.passwordIdentity(access.accessToken, await loadVerifiedDiscovery(this.configuration));
    const current = await this.readSummary();
    if (!current.present || current.sessionBinding !== expectedBinding) throw supersededSession();
    return { sessionBinding: expectedBinding, phone: identity.phone };
  }

  /** Keycloak AIA keeps password handling in the identity service and uses the existing PKCE callback. */
  changePassword(expectedBinding: string): Promise<StoredMobileSessionSummary> {
    return this.operations.changeIdentity(async () => {
      let previous = await readSession(this.credentials);
      if (!previous || previous.sessionBinding !== expectedBinding) throw supersededSession();
      if (previous.expiresIn !== null && (previous.issuedAt + previous.expiresIn) * 1_000 <= Date.now() + 15_000) {
        await this.performRecovery({ accessToken: previous.accessToken, sessionBinding: expectedBinding });
        previous = await readSession(this.credentials);
      }
      if (!previous || previous.sessionBinding !== expectedBinding) throw supersededSession();
      const configuration = configuredOidc(this.configuration), discovery = await loadVerifiedDiscovery(this.configuration);
      const expectedSubject = (await this.passwordIdentity(previous.accessToken, discovery)).subject;
      const redirectUri = exactRedirectUri(this.configuration);
      const request = new AuthRequest({ clientId: configuration.clientId, redirectUri, responseType: ResponseType.Code,
        scopes: [...OIDC_SCOPES], usePKCE: true, codeChallengeMethod: CodeChallengeMethod.S256,
        extraParams: { kc_action: "UPDATE_PASSWORD", max_age: "0", ...(previous.idToken ? { id_token_hint: previous.idToken } : {}) } });
      // Native sign-in does not normally own browser SSO. Persist this marker before opening it,
      // including cancellation/identity-mismatch paths and subsequent app restarts.
      if (previous.sessionBinding.startsWith("native-oidc-session:") && !previous.browserLogoutRequired) {
        const marked = { ...previous, browserLogoutRequired: true };
        await this.credentials.writeStoredMobileSession(marked, previous); previous = marked;
      }
      let result;
      try { result = await request.promptAsync(discovery); }
      catch { throw new MobileSessionError("PASSWORD_CHANGE_FAILED", "无法打开密码修改页面，请稍后重试。", { kind: "server", retryable: true }); }
      if (result.type === "cancel" || result.type === "dismiss"
        || result.type === "success" && result.params.kc_action_status === "cancelled") {
        throw new MobileSessionError("USER_CANCELLED", "已取消修改密码。", { kind: "cancelled" });
      }
      if (result.type !== "success" || !result.params.code || !request.codeVerifier || result.params.kc_action_status !== "success") {
        throw new MobileSessionError("PASSWORD_CHANGE_FAILED", "身份服务尚未确认密码修改完成，请重新进入核对。", { kind: "protocol" });
      }
      let token: TokenResponse;
      try { token = await exchangeCodeAsync({ clientId: configuration.clientId, redirectUri, code: result.params.code,
        extraParams: { code_verifier: request.codeVerifier } }, discovery); }
      catch { throw new MobileSessionError("PASSWORD_RESULT_UNCONFIRMED", "密码操作后的登录验证未完成，请重新登录确认。", { kind: "authentication" }); }
      const stored = storedSessionFromTokenResponse(token, `oidc-session:${request.state}`);
      try {
        if ((await this.passwordIdentity(stored.accessToken, discovery)).subject !== expectedSubject) {
          throw new MobileSessionError("PASSWORD_ACCOUNT_MISMATCH", "验证页面使用了其他账号，APP 未切换账号。请返回后使用当前账号操作。", { kind: "authentication" });
        }
        // Rotate the generation only after identity verification; a browser-backed session must also end SSO on logout.
        return await this.credentials.writeStoredMobileSession(stored, previous);
      } catch (error) {
        try {
          const revoked = await revokeMobileRefreshToken({ endpoint: discovery.revocationEndpoint, clientId: configuration.clientId,
            token: stored.refreshToken, tokenTypeHint: TokenTypeHint.RefreshToken });
          if (!revoked) throw new Error("Revocation not confirmed", { cause: error });
        } catch (cause) {
          throw new MobileSessionError("PASSWORD_SESSION_CLEANUP_FAILED", "密码操作后的账号核对未完成，且验证会话未能撤销。请重新登录确认账号安全。", { cause, kind: "server", retryable: true });
        }
        if (error instanceof MobileSessionError && error.code === "PASSWORD_ACCOUNT_MISMATCH") throw error;
        throw new MobileSessionError("PASSWORD_RESULT_UNCONFIRMED", "密码操作后的账号验证或安全保存未完成，请重新登录确认。", { kind: "authentication" });
      }
    });
  }

  async readAccessSession(): Promise<MobileApiAccessSession | null> {
    const session = await this.operations.observe(() => readSession(this.credentials));
    if (!session) return null;
    const captured = Object.freeze({ accessToken: session.accessToken, sessionBinding: session.sessionBinding });
    // Renew before the first request after idle/cold start, including writes which
    // must never be replayed automatically after a 401. Keep the same account binding.
    if (session.expiresIn !== null && (session.issuedAt + session.expiresIn) * 1_000 <= Date.now() + 15_000) {
      return this.recoverAccessSession(captured);
    }
    return captured;
  }

  async recoverAccessSession(expected: MobileApiAccessSession): Promise<MobileApiAccessSession | null> {
    const captured = { accessToken: expected.accessToken, sessionBinding: expected.sessionBinding };
    // Read without proactive renewal here: recovery itself owns the single flight.
    const current = await this.operations.observe(() => readSession(this.credentials));
    if (!current || current.sessionBinding !== captured.sessionBinding) throw supersededSession();
    if (current.accessToken !== captured.accessToken) return Object.freeze({ accessToken: current.accessToken, sessionBinding: current.sessionBinding });
    const recovered = await this.operations.recover(() => this.performRecovery(captured));
    if (!recovered || recovered.summary.sessionBinding !== captured.sessionBinding) throw supersededSession();
    return Object.freeze({ accessToken: recovered.accessToken, sessionBinding: captured.sessionBinding });
  }

  private async performSignIn(loginHint?: string): Promise<StoredMobileSessionSummary> {
    const hint = phoneLoginHint(loginHint);
    await requireCredentialStorage(this.credentials);
    const configuration = configuredOidc(this.configuration);
    const discovery = await loadVerifiedDiscovery(this.configuration);
    const redirectUri = exactRedirectUri(this.configuration);
    const request = new AuthRequest({
      clientId: configuration.clientId,
      redirectUri,
      ...(hint ? { extraParams: { login_hint: hint } } : {}),
      responseType: ResponseType.Code,
      scopes: [...OIDC_SCOPES],
      usePKCE: true,
      codeChallengeMethod: CodeChallengeMethod.S256,
    });

    let result;
    try {
      result = await request.promptAsync(discovery);
    } catch (cause) {
      throw new MobileSessionError("AUTHORIZATION_FAILED", "无法打开或完成安全登录。", { cause, kind: "server", retryable: true });
    }
    if (result.type === "cancel" || result.type === "dismiss") {
      throw new MobileSessionError("USER_CANCELLED", "你已取消登录，本机未创建新会话。 ", { kind: "cancelled" });
    }
    if (result.type !== "success" || !result.params.code || !request.codeVerifier) {
      throw new MobileSessionError("AUTHORIZATION_FAILED", "身份服务未返回有效授权码。 ", { kind: "authentication" });
    }

    let tokenResponse: TokenResponse;
    try {
      tokenResponse = await exchangeCodeAsync({
        clientId: configuration.clientId,
        code: result.params.code,
        redirectUri,
        extraParams: { code_verifier: request.codeVerifier },
      }, discovery);
    } catch (cause) {
      throw new MobileSessionError("TOKEN_EXCHANGE_FAILED", "授权码交换失败，本机未创建已验证会话。", { cause, kind: "server" });
    }

    try {
      // SDK state remains the CSRF value. The local record has its own namespaced binding format.
      const sessionBinding = `oidc-session:${request.state}`;
      return await this.credentials.writeStoredMobileSession(storedSessionFromTokenResponse(tokenResponse, sessionBinding));
    } catch (cause) {
      throw new MobileSessionError("CREDENTIAL_WRITE_FAILED", "登录凭据无法安全写入，本机未保留不完整会话。", {
        cause,
        kind: "authentication",
        sessionInvalidated: true,
      });
    }
  }

  async recoverAccessToken(): Promise<string | null> {
    return (await this.operations.recover(() => this.performRecovery()))?.accessToken ?? null;
  }

  private async performRecovery(expected?: MobileApiAccessSession): Promise<{ readonly accessToken: string; readonly summary: StoredMobileSessionSummary } | null> {
    const previous = await readSession(this.credentials);
    if (expected && (!previous || previous.sessionBinding !== expected.sessionBinding)) throw supersededSession();
    if (!previous) return null;
    if (expected && previous.accessToken !== expected.accessToken) {
      return { accessToken: previous.accessToken, summary: {
        present: true,
        sessionBinding: previous.sessionBinding,
        expiresAt: previous.expiresIn === null ? null : new Date((previous.issuedAt + previous.expiresIn) * 1_000).toISOString(),
      } };
    }
    const configuration = configuredOidc(this.configuration);
    const discovery = await loadVerifiedDiscovery(this.configuration);
    let tokenResponse: TokenResponse;
    try {
      tokenResponse = await refreshAsync({
        clientId: configuration.clientId,
        refreshToken: previous.refreshToken,
        scopes: [...OIDC_SCOPES],
      }, discovery);
    } catch (error) {
      if (error instanceof TokenError && error.code === "invalid_grant") {
        await clearMatchingSession(this.credentials, previous);
        throw new MobileSessionError("REFRESH_REJECTED", "登录会话已失效，本机旧凭据已清理，请重新登录。", {
          cause: error,
          kind: "authentication",
          sessionInvalidated: true,
        });
      }
      throw new MobileSessionError("REFRESH_FAILED", "会话刷新暂时失败，本机凭据仍保留，请检查网络后重试。", {
        cause: error,
        kind: "network",
        retryable: true,
      });
    }

    try {
      const session = storedSessionFromTokenResponse(tokenResponse, previous.sessionBinding, previous);
      const summary = await this.credentials.writeStoredMobileSession(session, previous);
      return { accessToken: session.accessToken, summary };
    } catch (cause) {
      if (cause instanceof StoredSessionConflictError) throw supersededSession(cause);
      throw new MobileSessionError("CREDENTIAL_WRITE_FAILED", "刷新后的凭据无法安全写入，本机未保留不完整会话，请重新登录。", {
        cause,
        kind: "authentication",
        sessionInvalidated: true,
      });
    }
  }

  async refresh(): Promise<StoredMobileSessionSummary> {
    const recovered = await this.operations.recover(() => this.performRecovery());
    if (!recovered) throw new MobileSessionError("SESSION_MISSING", "安全存储中没有可刷新的登录会话。 ", {
      kind: "authentication",
      sessionInvalidated: true,
    });
    return recovered.summary;
  }

  signOut(): Promise<MobileSessionOperationResult> {
    return this.operations.changeIdentity(() => this.performSignOut());
  }

  private async performSignOut(): Promise<MobileSessionOperationResult> {
    const session = await readSession(this.credentials);
    if (!session) {
      await clearMatchingSession(this.credentials, null);
      return {
        summary: { present: false, expiresAt: null, sessionBinding: null },
        browserSessionEnded: null,
        refreshTokenRevoked: false,
      };
    }

    const configuration = configuredOidc(this.configuration);
    const discovery = await loadVerifiedDiscovery(this.configuration);
    let browserSessionEnded: boolean | null = null;
    if (session.browserLogoutRequired || session.idToken && !session.sessionBinding.startsWith("native-oidc-session:")) {
      const logoutUrl = new URL(discovery.endSessionEndpoint);
      logoutUrl.search = new URLSearchParams({
        client_id: configuration.clientId,
        ...(session.browserLogoutRequired ? {} : { id_token_hint: session.idToken! }),
        post_logout_redirect_uri: configuration.redirectUri,
      }).toString();
      let result;
      try {
        result = await WebBrowser.openAuthSessionAsync(logoutUrl.toString(), configuration.redirectUri);
      } catch (cause) {
        throw new MobileSessionError("LOGOUT_FAILED", "无法打开或完成远端退出，本机会话仍保留。", { cause, kind: "server", retryable: true });
      }
      if (result.type === "cancel" || result.type === "dismiss") {
        throw new MobileSessionError("USER_CANCELLED", "你已取消远端退出，本机会话仍保留。 ", { kind: "cancelled" });
      }
      if (result.type !== "success") {
        throw new MobileSessionError("LOGOUT_FAILED", "身份服务未确认浏览器会话退出，本机会话仍保留。 ", { kind: "server", retryable: true });
      }
      browserSessionEnded = true;
    }

    let refreshTokenRevoked: boolean;
    try {
      refreshTokenRevoked = await revokeMobileRefreshToken({
        endpoint: discovery.revocationEndpoint,
        clientId: configuration.clientId,
        token: session.refreshToken,
        tokenTypeHint: TokenTypeHint.RefreshToken,
      });
    } catch (cause) {
      throw new MobileSessionError("LOGOUT_FAILED", "Refresh Token 撤销失败，本机会话仍保留以便重试。", { cause, kind: "server", retryable: true });
    }
    if (!refreshTokenRevoked) {
      throw new MobileSessionError("LOGOUT_FAILED", "身份服务未确认 Refresh Token 撤销，本机会话仍保留以便重试。 ", { kind: "server", retryable: true });
    }

    await clearMatchingSession(this.credentials, session);
    return {
      summary: { present: false, expiresAt: null, sessionBinding: null },
      browserSessionEnded,
      refreshTokenRevoked,
    };
  }

  async clearLocalSession(): Promise<void> {
    await this.operations.changeIdentity(() => this.credentials.clearStoredMobileSession());
  }
}

/** Each app composition supplies exactly one credential owner and immutable OIDC registration. */
export function createMobileOidcAdapter(configuration: OidcAdapterConfiguration, credentials: OidcCredentialStore) {
  return new ApprovedMobileOidcAdapter(Object.freeze({ ...configuration }), Object.freeze({ ...credentials }));
}

export const mobileOidcAdapter = createMobileOidcAdapter(mobileOidcConfiguration, {
  isCredentialStoreAvailable, readStoredMobileSession, readStoredMobileSessionSummary,
  writeStoredMobileSession, clearStoredMobileSession,
});

export function describeMobileSessionError(error: unknown): string {
  if (error instanceof MobileSessionError || error instanceof MobileApiError) return error.message;
  return "身份操作失败；未显示、记录或降级处理原始凭据。";
}
