export const authPolicy = {
  identityConfigured: true,
  clientId: "ido-mobile",
  issuer: "https://staging.fcztcx.com/auth/realms/ido-staging",
  audience: "ido-app-api",
  apiBaseUrl: "https://staging.fcztcx.com/app-api",
  redirectScheme: "fcztcx",
  callbackPath: "oauth/callback",
  redirectUri: "fcztcx://oauth/callback",
  scopes: ["openid", "profile", "email"],
  pkceMethod: "S256"
} as const;
