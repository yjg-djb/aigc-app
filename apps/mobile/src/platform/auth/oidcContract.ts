export const MOBILE_OIDC_CLIENT_ID = "ido-mobile";
export const MOBILE_OIDC_REDIRECT_URI = "fcztcx://oauth/callback";
export const MOBILE_OIDC_API_AUDIENCE = "ido-app-api";
export const MOBILE_OIDC_PKCE_METHOD = "S256";

export type MobileOidcPublicEnvironment = {
  readonly issuer?: string;
};

export type MobileOidcConfiguration =
  | {
      readonly status: "configured";
      readonly issuer: string;
      readonly discoveryUrl: string;
      readonly clientId: typeof MOBILE_OIDC_CLIENT_ID;
      readonly redirectUri: typeof MOBILE_OIDC_REDIRECT_URI;
      readonly audience: typeof MOBILE_OIDC_API_AUDIENCE;
      readonly responseType: "code";
      readonly pkceMethod: typeof MOBILE_OIDC_PKCE_METHOD;
      readonly publicClient: true;
    }
  | {
      readonly status: "unavailable";
      readonly reason: "configuration-missing" | "configuration-invalid";
      readonly message: string;
    };

declare const process: {
  readonly env: {
    readonly EXPO_PUBLIC_OIDC_ISSUER?: string;
  };
};

function isLoopback(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

export function resolveMobileOidcConfiguration(
  environment: MobileOidcPublicEnvironment,
): MobileOidcConfiguration {
  const candidate = environment.issuer?.trim();
  if (!candidate) {
    return {
      status: "unavailable",
      reason: "configuration-missing",
      message: "移动端 OIDC Issuer 尚未由身份服务确认。",
    };
  }

  try {
    const url = new URL(candidate);
    const protocolAllowed = url.protocol === "https:" || (url.protocol === "http:" && isLoopback(url.hostname));
    if (!protocolAllowed || url.username || url.password || url.search || url.hash) {
      throw new Error("unsafe OIDC issuer");
    }

    const issuer = url.toString().replace(/\/+$/u, "");
    return {
      status: "configured",
      issuer,
      discoveryUrl: `${issuer}/.well-known/openid-configuration`,
      clientId: MOBILE_OIDC_CLIENT_ID,
      redirectUri: MOBILE_OIDC_REDIRECT_URI,
      audience: MOBILE_OIDC_API_AUDIENCE,
      responseType: "code",
      pkceMethod: MOBILE_OIDC_PKCE_METHOD,
      publicClient: true,
    };
  } catch {
    return {
      status: "unavailable",
      reason: "configuration-invalid",
      message: "移动端 OIDC Issuer 无效；非本机环境必须使用 HTTPS，且不能包含凭证、查询或锚点。",
    };
  }
}

export const mobileOidcConfiguration = resolveMobileOidcConfiguration({
  issuer: process.env.EXPO_PUBLIC_OIDC_ISSUER,
});
