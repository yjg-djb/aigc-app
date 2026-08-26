import {
  AuthRequest,
  CodeChallengeMethod,
  ResponseType,
  TokenTypeHint,
  exchangeCodeAsync,
  fetchDiscoveryAsync,
  makeRedirectUri,
  refreshAsync,
  revokeAsync,
  type DiscoveryDocument,
  type TokenResponse,
} from "expo-auth-session";
import * as WebBrowser from "expo-web-browser";

import { MobileApiError } from "../network/apiError.ts";
import {
  clearStoredMobileSession,
  isCredentialStoreAvailable,
  readStoredMobileSession,
  readStoredMobileSessionSummary,
  writeStoredMobileSession,
  type StoredMobileSession,
  type StoredMobileSessionSummary,
} from "./credentialStore.ts";
import { mobileOidcConfiguration } from "./oidcContract.ts";
import type { MobileApiSessionProvider } from "./sessionContract.ts";

WebBrowser.maybeCompleteAuthSession();

const OIDC_SCOPES = ["openid", "profile", "email"] as const;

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
  | "REFRESH_FAILED"
  | "LOGOUT_FAILED";

export class MobileSessionError extends Error {
  readonly code: MobileSessionErrorCode;

  constructor(code: MobileSessionErrorCode, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "MobileSessionError";
    this.code = code;
  }
}

function configuredOidc() {
  if (mobileOidcConfiguration.status === "unavailable") {
    throw new MobileSessionError("AUTH_CONFIGURATION_UNAVAILABLE", mobileOidcConfiguration.message);
  }
  return mobileOidcConfiguration;
}

function verifiedProviderEndpoint(value: string | undefined, name: string, issuer: string): string {
  if (!value) throw new MobileSessionError("DISCOVERY_INVALID", `${name} 未由身份服务提供。`);
  try {
    const endpoint = new URL(value);
    const approvedIssuer = new URL(issuer);
    const approvedPath = approvedIssuer.pathname.replace(/\/+$/u, "");
    const isUnderIssuer = endpoint.origin === approvedIssuer.origin
      && (endpoint.pathname === approvedPath || endpoint.pathname.startsWith(`${approvedPath}/`));
    if (endpoint.protocol !== "https:" || !isUnderIssuer || endpoint.username || endpoint.password) {
      throw new Error("endpoint outside approved issuer");
    }
    return endpoint.toString();
  } catch (cause) {
    throw new MobileSessionError("DISCOVERY_INVALID", `${name} 与已批准的 HTTPS Issuer 不匹配。`, cause);
  }
}

async function loadVerifiedDiscovery(): Promise<VerifiedDiscovery> {
  const configuration = configuredOidc();
  let discovery: DiscoveryDocument;
  try {
    discovery = await fetchDiscoveryAsync(configuration.issuer);
  } catch (cause) {
    throw new MobileSessionError("DISCOVERY_INVALID", "无法读取身份服务 Discovery，请检查网络后重试。", cause);
  }
  return {
    ...discovery,
    authorizationEndpoint: verifiedProviderEndpoint(discovery.authorizationEndpoint, "Authorization Endpoint", configuration.issuer),
    tokenEndpoint: verifiedProviderEndpoint(discovery.tokenEndpoint, "Token Endpoint", configuration.issuer),
    revocationEndpoint: verifiedProviderEndpoint(discovery.revocationEndpoint, "Revocation Endpoint", configuration.issuer),
    endSessionEndpoint: verifiedProviderEndpoint(discovery.endSessionEndpoint, "End Session Endpoint", configuration.issuer),
  };
}

function exactRedirectUri(): string {
  const configuration = configuredOidc();
  const redirectUri = makeRedirectUri({ native: configuration.redirectUri });
  if (redirectUri !== configuration.redirectUri) {
    throw new MobileSessionError("AUTHORIZATION_FAILED", "当前二进制回调地址与身份服务注册值不一致。 ");
  }
  return redirectUri;
}

function storedSessionFromTokenResponse(response: TokenResponse, previous?: StoredMobileSession): StoredMobileSession {
  const refreshToken = response.refreshToken ?? previous?.refreshToken;
  if (!refreshToken) {
    throw new MobileSessionError("TOKEN_EXCHANGE_FAILED", "身份服务未返回可安全保存的 Refresh Token。 ");
  }
  return {
    accessToken: response.accessToken,
    refreshToken,
    idToken: response.idToken ?? previous?.idToken ?? null,
    issuedAt: response.issuedAt,
    expiresIn: response.expiresIn ?? null,
    scope: response.scope ?? null,
  };
}

async function requireCredentialStorage(): Promise<void> {
  if (!(await isCredentialStoreAvailable())) {
    throw new MobileSessionError(
      "CREDENTIAL_STORAGE_UNAVAILABLE",
      "当前运行时不支持安全凭据存储，请使用已批准的 Development Build。",
    );
  }
}

async function readSession(): Promise<StoredMobileSession | null> {
  try {
    await requireCredentialStorage();
    return await readStoredMobileSession();
  } catch (error) {
    if (error instanceof MobileSessionError) throw error;
    throw new MobileSessionError("SESSION_READ_FAILED", "无法读取安全会话；异常凭据已清理。", error);
  }
}

class ApprovedMobileOidcAdapter implements MobileApiSessionProvider {
  async readAccessToken(): Promise<string | null> {
    return (await readSession())?.accessToken ?? null;
  }

  async readSummary(): Promise<StoredMobileSessionSummary> {
    await requireCredentialStorage();
    try {
      return await readStoredMobileSessionSummary();
    } catch (error) {
      throw new MobileSessionError("SESSION_READ_FAILED", "无法读取安全会话；异常凭据已清理。", error);
    }
  }

  async signIn(): Promise<StoredMobileSessionSummary> {
    await requireCredentialStorage();
    const configuration = configuredOidc();
    const discovery = await loadVerifiedDiscovery();
    const redirectUri = exactRedirectUri();
    const request = new AuthRequest({
      clientId: configuration.clientId,
      redirectUri,
      responseType: ResponseType.Code,
      scopes: [...OIDC_SCOPES],
      usePKCE: true,
      codeChallengeMethod: CodeChallengeMethod.S256,
    });

    let result;
    try {
      result = await request.promptAsync(discovery);
    } catch (cause) {
      throw new MobileSessionError("AUTHORIZATION_FAILED", "无法打开或完成安全登录。", cause);
    }
    if (result.type === "cancel" || result.type === "dismiss") {
      throw new MobileSessionError("USER_CANCELLED", "你已取消登录，本机未创建新会话。 ");
    }
    if (result.type !== "success" || !result.params.code || !request.codeVerifier) {
      throw new MobileSessionError("AUTHORIZATION_FAILED", "身份服务未返回有效授权码。 ");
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
      throw new MobileSessionError("TOKEN_EXCHANGE_FAILED", "授权码交换失败，本机未创建已验证会话。", cause);
    }

    return writeStoredMobileSession(storedSessionFromTokenResponse(tokenResponse));
  }

  async recoverAccessToken(): Promise<string | null> {
    const previous = await readSession();
    if (!previous) return null;
    const configuration = configuredOidc();
    const discovery = await loadVerifiedDiscovery();
    try {
      const tokenResponse = await refreshAsync({
        clientId: configuration.clientId,
        refreshToken: previous.refreshToken,
        scopes: [...OIDC_SCOPES],
      }, discovery);
      const session = storedSessionFromTokenResponse(tokenResponse, previous);
      await writeStoredMobileSession(session);
      return session.accessToken;
    } catch (error) {
      await clearStoredMobileSession();
      throw new MobileSessionError("REFRESH_FAILED", "安全会话刷新失败，本机旧凭据已清理，请重新登录。", error);
    }
  }

  async refresh(): Promise<StoredMobileSessionSummary> {
    const accessToken = await this.recoverAccessToken();
    if (!accessToken) throw new MobileSessionError("SESSION_MISSING", "安全存储中没有可刷新的登录会话。 ");
    return this.readSummary();
  }

  async signOut(): Promise<MobileSessionOperationResult> {
    const session = await readSession();
    if (!session) {
      await clearStoredMobileSession();
      return {
        summary: { present: false, expiresAt: null },
        browserSessionEnded: null,
        refreshTokenRevoked: false,
      };
    }

    const configuration = configuredOidc();
    const discovery = await loadVerifiedDiscovery();
    let browserSessionEnded: boolean | null = null;
    if (session.idToken) {
      const logoutUrl = new URL(discovery.endSessionEndpoint);
      logoutUrl.search = new URLSearchParams({
        client_id: configuration.clientId,
        id_token_hint: session.idToken,
        post_logout_redirect_uri: configuration.redirectUri,
      }).toString();
      let result;
      try {
        result = await WebBrowser.openAuthSessionAsync(logoutUrl.toString(), configuration.redirectUri);
      } catch (cause) {
        throw new MobileSessionError("LOGOUT_FAILED", "无法打开或完成远端退出，本机会话仍保留。", cause);
      }
      if (result.type === "cancel" || result.type === "dismiss") {
        throw new MobileSessionError("USER_CANCELLED", "你已取消远端退出，本机会话仍保留。 ");
      }
      if (result.type !== "success") {
        throw new MobileSessionError("LOGOUT_FAILED", "身份服务未确认浏览器会话退出，本机会话仍保留。 ");
      }
      browserSessionEnded = true;
    }

    let refreshTokenRevoked = false;
    try {
      refreshTokenRevoked = await revokeAsync({
        clientId: configuration.clientId,
        token: session.refreshToken,
        tokenTypeHint: TokenTypeHint.RefreshToken,
      }, discovery);
    } catch (cause) {
      throw new MobileSessionError("LOGOUT_FAILED", "Refresh Token 撤销失败，本机会话仍保留以便重试。", cause);
    }
    if (!refreshTokenRevoked) {
      throw new MobileSessionError("LOGOUT_FAILED", "身份服务未确认 Refresh Token 撤销，本机会话仍保留以便重试。 ");
    }

    await clearStoredMobileSession();
    return {
      summary: { present: false, expiresAt: null },
      browserSessionEnded,
      refreshTokenRevoked,
    };
  }

  async clearLocalSession(): Promise<void> {
    await clearStoredMobileSession();
  }
}

export const mobileOidcAdapter = new ApprovedMobileOidcAdapter();

export function describeMobileSessionError(error: unknown): string {
  if (error instanceof MobileSessionError || error instanceof MobileApiError) return error.message;
  return "身份操作失败；未显示、记录或降级处理原始凭据。";
}
