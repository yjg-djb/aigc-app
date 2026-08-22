export const authPolicy = {
  identityConfigured: false,
  clientId: null,
  issuer: null,
  redirectScheme: "ido-auth-spike",
  callbackPath: "oauth/callback",
  pkceMethod: "S256"
} as const;

export const identityBlockReason =
  "等待 API/OIDC 窗口交付移动 public Client ID、Audience、回调与刷新/登出契约；当前不执行真实登录。";
