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
  type TokenResponse
} from "expo-auth-session";
import * as WebBrowser from "expo-web-browser";

import { authPolicy } from "./authPolicy";
import {
  clearOidcSession,
  readIdentityCredentialSummary,
  readOidcSession,
  writeOidcSession,
  type IdentityCredentialSummary,
  type OidcSessionMaterial
} from "./credentialStore";

WebBrowser.maybeCompleteAuthSession();

type VerifiedDiscovery = DiscoveryDocument & {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  revocationEndpoint: string;
  endSessionEndpoint: string;
};

export type IdentityProbeSummary = IdentityCredentialSummary & {
  accountVerified: boolean;
  requestId: string | null;
};

export type SignOutProbeResult = {
  summary: IdentityProbeSummary;
  browserSessionEnded: boolean;
  remoteRevocationVerified: boolean;
};

export type IdentityProbeErrorCode =
  | "USER_CANCELLED"
  | "DISCOVERY_INVALID"
  | "AUTHORIZATION_FAILED"
  | "TOKEN_EXCHANGE_FAILED"
  | "SESSION_MISSING"
  | "REFRESH_FAILED"
  | "ACCOUNT_REJECTED"
  | "ACCOUNT_VERIFICATION_FAILED"
  | "LOGOUT_FAILED";

export class IdentityProbeError extends Error {
  readonly code: IdentityProbeErrorCode;

  constructor(code: IdentityProbeErrorCode, message: string) {
    super(message);
    this.name = "IdentityProbeError";
    this.code = code;
  }
}

function providerEndpoint(value: string | undefined, name: string): string {
  if (!value) throw new IdentityProbeError("DISCOVERY_INVALID", `${name} 未由身份服务提供。`);
  const url = new URL(value);
  if (url.protocol !== "https:" || !value.startsWith(`${authPolicy.issuer}/`)) {
    throw new IdentityProbeError("DISCOVERY_INVALID", `${name} 与已批准 Issuer 不匹配。`);
  }
  return value;
}

async function loadDiscovery(): Promise<VerifiedDiscovery> {
  let discovery: DiscoveryDocument;
  try {
    discovery = await fetchDiscoveryAsync(authPolicy.issuer);
  } catch {
    throw new IdentityProbeError("DISCOVERY_INVALID", "无法读取 Keycloak Discovery。请检查网络后重试。");
  }
  return {
    ...discovery,
    authorizationEndpoint: providerEndpoint(discovery.authorizationEndpoint, "Authorization Endpoint"),
    tokenEndpoint: providerEndpoint(discovery.tokenEndpoint, "Token Endpoint"),
    revocationEndpoint: providerEndpoint(discovery.revocationEndpoint, "Revocation Endpoint"),
    endSessionEndpoint: providerEndpoint(discovery.endSessionEndpoint, "End Session Endpoint")
  };
}

function exactRedirectUri(): string {
  const redirectUri = makeRedirectUri({
    native: authPolicy.redirectUri,
    scheme: authPolicy.redirectScheme,
    path: authPolicy.callbackPath
  });
  if (redirectUri !== authPolicy.redirectUri) {
    throw new IdentityProbeError("AUTHORIZATION_FAILED", "当前二进制回调地址与 Keycloak 注册值不一致。");
  }
  return redirectUri;
}

function sessionFromTokenResponse(response: TokenResponse, previous?: OidcSessionMaterial): OidcSessionMaterial {
  const refreshToken = response.refreshToken ?? previous?.refreshToken;
  if (!refreshToken) {
    throw new IdentityProbeError("TOKEN_EXCHANGE_FAILED", "身份服务未返回可安全保存的 Refresh Token。");
  }
  return {
    accessToken: response.accessToken,
    refreshToken,
    idToken: response.idToken ?? previous?.idToken ?? null,
    issuedAt: response.issuedAt,
    expiresIn: response.expiresIn ?? null,
    scope: response.scope ?? null
  };
}

async function verifyAccount(accessToken: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(`${authPolicy.apiBaseUrl}/api/account`, {
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${accessToken}`
      },
      signal: controller.signal
    });
    if (response.status === 401 || response.status === 403) {
      await clearOidcSession();
      throw new IdentityProbeError("ACCOUNT_REJECTED", "Access Token 未通过 App API 身份校验，本地会话已清除。");
    }
    if (response.status !== 200) {
      throw new IdentityProbeError("ACCOUNT_VERIFICATION_FAILED", `账号接口返回 HTTP ${response.status}。`);
    }
    const requestId = response.headers.get("X-Request-Id") ?? response.headers.get("X-Trace-Id");
    if (!requestId?.trim()) {
      throw new IdentityProbeError("ACCOUNT_VERIFICATION_FAILED", "账号接口缺少可审计 Request ID。");
    }
    return requestId;
  } catch (error) {
    if (error instanceof IdentityProbeError) throw error;
    throw new IdentityProbeError("ACCOUNT_VERIFICATION_FAILED", "账号接口网络验证失败，请重试。");
  } finally {
    clearTimeout(timer);
  }
}

function verifiedSummary(summary: IdentityCredentialSummary, requestId: string): IdentityProbeSummary {
  return { ...summary, accountVerified: true, requestId };
}

export async function readIdentityProbeSummary(): Promise<IdentityProbeSummary> {
  return { ...(await readIdentityCredentialSummary()), accountVerified: false, requestId: null };
}

export async function signInAndVerifyAccount(): Promise<IdentityProbeSummary> {
  const discovery = await loadDiscovery();
  const redirectUri = exactRedirectUri();
  const request = new AuthRequest({
    clientId: authPolicy.clientId,
    redirectUri,
    responseType: ResponseType.Code,
    scopes: [...authPolicy.scopes],
    usePKCE: true,
    codeChallengeMethod: CodeChallengeMethod.S256
  });

  let result;
  try {
    result = await request.promptAsync(discovery);
  } catch {
    throw new IdentityProbeError("AUTHORIZATION_FAILED", "无法打开或完成 Keycloak 登录。");
  }
  if (result.type === "cancel" || result.type === "dismiss") {
    throw new IdentityProbeError("USER_CANCELLED", "你已取消登录，本地未创建新会话。");
  }
  if (result.type !== "success" || !result.params.code || !request.codeVerifier) {
    throw new IdentityProbeError("AUTHORIZATION_FAILED", "Keycloak 未返回有效授权码。");
  }

  let tokenResponse: TokenResponse;
  try {
    tokenResponse = await exchangeCodeAsync({
      clientId: authPolicy.clientId,
      code: result.params.code,
      redirectUri,
      extraParams: { code_verifier: request.codeVerifier }
    }, discovery);
  } catch {
    throw new IdentityProbeError("TOKEN_EXCHANGE_FAILED", "授权码交换失败，本地未创建已验证会话。");
  }

  const session = sessionFromTokenResponse(tokenResponse);
  const storedSummary = await writeOidcSession(session);
  const requestId = await verifyAccount(session.accessToken);
  return verifiedSummary(storedSummary, requestId);
}

export async function verifyStoredAccount(): Promise<IdentityProbeSummary> {
  const session = await readOidcSession();
  if (!session) throw new IdentityProbeError("SESSION_MISSING", "安全存储中没有可验证的登录会话。");
  const requestId = await verifyAccount(session.accessToken);
  return verifiedSummary(await readIdentityCredentialSummary(), requestId);
}

export async function refreshAndVerifyAccount(): Promise<IdentityProbeSummary> {
  const previous = await readOidcSession();
  if (!previous) throw new IdentityProbeError("SESSION_MISSING", "安全存储中没有可刷新的登录会话。");
  const discovery = await loadDiscovery();

  let tokenResponse: TokenResponse;
  try {
    tokenResponse = await refreshAsync({
      clientId: authPolicy.clientId,
      refreshToken: previous.refreshToken,
      scopes: [...authPolicy.scopes]
    }, discovery);
  } catch {
    throw new IdentityProbeError("REFRESH_FAILED", "Refresh Token 刷新失败；未宣称会话恢复成功。");
  }

  const session = sessionFromTokenResponse(tokenResponse, previous);
  const storedSummary = await writeOidcSession(session);
  const requestId = await verifyAccount(session.accessToken);
  return verifiedSummary(storedSummary, requestId);
}

export async function signOutAndClear(): Promise<SignOutProbeResult> {
  const session = await readOidcSession();
  if (!session) {
    return {
      summary: { ...(await clearOidcSession()), accountVerified: false, requestId: null },
      browserSessionEnded: false,
      remoteRevocationVerified: false
    };
  }
  const discovery = await loadDiscovery();
  let browserSessionEnded = false;

  if (session.idToken) {
    const logoutUrl = new URL(discovery.endSessionEndpoint);
    logoutUrl.search = new URLSearchParams({
      client_id: authPolicy.clientId,
      id_token_hint: session.idToken,
      post_logout_redirect_uri: authPolicy.redirectUri
    }).toString();
    const result = await WebBrowser.openAuthSessionAsync(logoutUrl.toString(), authPolicy.redirectUri);
    if (result.type === "cancel" || result.type === "dismiss") {
      throw new IdentityProbeError("USER_CANCELLED", "你已取消远端退出，本地会话仍保留。");
    }
    if (result.type !== "success") {
      throw new IdentityProbeError("LOGOUT_FAILED", "Keycloak 未确认浏览器会话退出，本地会话仍保留。");
    }
    browserSessionEnded = true;
  }

  let remoteRevocationVerified: boolean;
  try {
    remoteRevocationVerified = await revokeAsync({
      clientId: authPolicy.clientId,
      token: session.refreshToken,
      tokenTypeHint: TokenTypeHint.RefreshToken
    }, discovery);
  } catch {
    remoteRevocationVerified = false;
  }

  const summary = await clearOidcSession();
  return {
    summary: { ...summary, accountVerified: false, requestId: null },
    browserSessionEnded,
    remoteRevocationVerified
  };
}

export function describeIdentityProbeError(error: unknown): string {
  if (error instanceof IdentityProbeError) return error.message;
  return "身份操作失败；未把凭据或底层错误写入界面和日志。";
}
