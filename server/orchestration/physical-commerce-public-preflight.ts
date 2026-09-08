/** Deployment review only: callers supply public descriptors, never candidate options,
 * PEMs, tokens or environment objects. No I/O and no authority to enable a gateway. */
export interface PhysicalCommercePublicPlan {
  readonly expected: { readonly environment?: string; readonly callbackOrigin?: string;
    /** Approved reverse-proxy prefix, e.g. /app-api. Explicit empty string means root mounting. */
    readonly publicApiPrefix?: string;
    readonly wechatpay?: { readonly appId?: string; readonly merchantId?: string };
    readonly alipay?: { readonly appId?: string; readonly sellerId?: string } };
  readonly server: { readonly environment?: string; readonly channelEnvironment?: string;
    readonly wechatpay?: { readonly appId?: string; readonly merchantId?: string; readonly merchantCertificateSerial?: string;
      readonly trustedKeyIds?: readonly string[]; readonly notifyUrl?: string; readonly refundNotifyUrl?: string };
    readonly alipay?: { readonly appId?: string; readonly sellerId?: string; readonly keyMode?: string;
      /** Operator's SHA256 fingerprint of the trusted Alipay verification public key, not a certificate-mode serial. */
      readonly verificationKeySha256?: string; readonly notifyUrl?: string } };
  readonly mobile: { readonly environment?: string;
    readonly wechatpay?: { readonly appId?: string; readonly merchantId?: string };
    readonly alipay?: { readonly appId?: string; readonly sellerId?: string; readonly notifyUrl?: string } };
  readonly native: { readonly wechatpay?: NativeDeclaration; readonly alipay?: NativeDeclaration };
}
interface NativeDeclaration { readonly registryStatus?: string; readonly adapterStatus?: string; }
type IssueCode = "MISSING" | "INVALID" | "IDENTITY_MISMATCH" | "ENVIRONMENT_MISMATCH" | "CHANNEL_ENVIRONMENT_UNSUPPORTED"
  | "CALLBACK_MISMATCH" | "NATIVE_REGISTRY_NOT_APPROVED" | "NATIVE_ADAPTER_UNAVAILABLE";
export interface PhysicalCommercePublicIssue { readonly field: string; readonly code: IssueCode; }

/** Configuration consistency is not validation of keys, channel registration, callback
 * reachability, SDK evidence, or money movement. Existing candidate validators still apply. */
export function inspectPhysicalCommercePublicPlan(plan: PhysicalCommercePublicPlan) {
  const issues: PhysicalCommercePublicIssue[] = [];
  const issue = (field: string, code: IssueCode) => { issues.push(Object.freeze({ field, code })); };
  const text = (value: unknown, field: string, pattern: RegExp): value is string => {
    if (value === undefined || value === null || value === "") { issue(field, "MISSING"); return false; }
    if (typeof value !== "string" || !pattern.test(value)) { issue(field, "INVALID"); return false; }
    return true;
  };
  const environment = /^(development|staging|production)$/u;
  const expected = plan.expected, server = plan.server, mobile = plan.mobile;
  const expectedEnvironmentValid = text(expected.environment, "expected.environment", environment);
  for (const [name, value] of [["server", server.environment], ["mobile", mobile.environment]] as const) {
    if (text(value, `${name}.environment`, environment) && expectedEnvironmentValid && value !== expected.environment) issue(`${name}.environment`, "ENVIRONMENT_MISMATCH");
  }
  // Both current HTTP transports pin the production channel endpoints. Staging app
  // deployment does not imply a provider sandbox and must never silently select one.
  if (!server.channelEnvironment) issue("server.channelEnvironment", "MISSING");
  else if (server.channelEnvironment !== "production") issue("server.channelEnvironment", "CHANNEL_ENVIRONMENT_UNSUPPORTED");

  function identity(provider: "wechatpay" | "alipay", key: "appId" | "merchantId" | "sellerId", pattern: RegExp) {
    const read = (source: typeof expected | typeof server | typeof mobile) => {
      const value = source[provider]; return value && key in value ? (value as Readonly<Record<string, unknown>>)[key] : undefined;
    };
    const wanted = read(expected), valid = text(wanted, `expected.${provider}.${key}`, pattern);
    for (const [name, source] of [["server", server], ["mobile", mobile]] as const) {
      const actual = read(source);
      if (text(actual, `${name}.${provider}.${key}`, pattern) && valid && actual !== wanted) issue(`${name}.${provider}.${key}`, "IDENTITY_MISMATCH");
    }
  }
  identity("wechatpay", "appId", /^[A-Za-z0-9]{1,32}$/u); identity("wechatpay", "merchantId", /^[0-9]{1,32}$/u);
  identity("alipay", "appId", /^[0-9]{16,32}$/u); identity("alipay", "sellerId", /^2088[0-9]{12}$/u);
  text(server.wechatpay?.merchantCertificateSerial, "server.wechatpay.merchantCertificateSerial", /^[A-F0-9]{1,64}$/u);
  const keyIds = server.wechatpay?.trustedKeyIds;
  if (!keyIds || keyIds.length === 0) issue("server.wechatpay.trustedKeyIds", "MISSING");
  else if (!Array.isArray(keyIds) || keyIds.length > 16 || new Set(keyIds).size !== keyIds.length
    || keyIds.some(value => typeof value !== "string" || !/^(?:PUB_KEY_ID_[0-9]{1,32}|[A-F0-9]{1,64})$/u.test(value))) issue("server.wechatpay.trustedKeyIds", "INVALID");
  text(server.alipay?.keyMode, "server.alipay.keyMode", /^public_key$/u);
  text(server.alipay?.verificationKeySha256, "server.alipay.verificationKeySha256", /^[a-f0-9]{64}$/u);

  function https(value: unknown, field: string): URL | null {
    if (value === undefined || value === null || value === "") { issue(field, "MISSING"); return null; }
    if (typeof value === "string" && value.length <= 255) {
      try {
        const parsed = new URL(value);
        if (parsed.protocol === "https:" && parsed.href === value && !parsed.username && !parsed.password && !parsed.search && !parsed.hash) return parsed;
      } catch { /* Invalid public descriptor; output never includes its value. */ }
    }
    issue(field, "INVALID"); return null;
  }
  // Origin is canonical without a trailing slash in the public deployment plan.
  const originValue = expected.callbackOrigin;
  const origin = https(typeof originValue === "string" && originValue ? `${originValue}/` : originValue, "expected.callbackOrigin");
  const originValid = origin !== null && origin.pathname === "/";
  if (origin && !originValid) issue("expected.callbackOrigin", "INVALID");
  const prefix = expected.publicApiPrefix;
  // Literal path segments only: no empty segment, slash suffix, percent encoding,
  // dot-segment normalization, URL delimiter or backslash can change routing.
  const prefixValid = typeof prefix === "string" && prefix.length <= 128 && /^(?:\/[A-Za-z0-9_-]+)*$/u.test(prefix);
  if (!prefixValid) issue("expected.publicApiPrefix", prefix === undefined || prefix === null ? "MISSING" : "INVALID");
  for (const [field, value, path] of [
    ["server.wechatpay.notifyUrl", server.wechatpay?.notifyUrl, "/api/payments/provider-events/wechatpay"],
    ["server.wechatpay.refundNotifyUrl", server.wechatpay?.refundNotifyUrl, "/api/payments/refunds/provider-events/wechatpay"],
    ["server.alipay.notifyUrl", server.alipay?.notifyUrl, "/api/payments/provider-events/alipay"],
    ["mobile.alipay.notifyUrl", mobile.alipay?.notifyUrl, "/api/payments/provider-events/alipay"],
  ] as const) {
    const url = https(value, field);
    if (url && ((prefixValid && url.pathname !== prefix + path) || (originValid && url.origin !== origin!.origin))) issue(field, "CALLBACK_MISMATCH");
  }
  const publicConfigurationConsistent = issues.length === 0;
  for (const provider of ["wechatpay", "alipay"] as const) {
    if (plan.native[provider]?.registryStatus !== "approved") issue(`native.${provider}.registryStatus`, "NATIVE_REGISTRY_NOT_APPROVED");
    if (plan.native[provider]?.adapterStatus !== "available") issue(`native.${provider}.adapterStatus`, "NATIVE_ADAPTER_UNAVAILABLE");
  }
  return Object.freeze({ status: issues.length ? "blocked" as const : "public-inputs-consistent" as const,
    publicConfigurationConsistent, paymentEnabled: false as const, paymentAccepted: false as const,
    evidence: "caller-declared-public-inputs-only" as const, issues: Object.freeze(issues) });
}
