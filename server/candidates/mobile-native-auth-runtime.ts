import type { MobileAuthRetentionResult } from "../context/mobile-auth-retention.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import { loadAccountDeletionRecovery } from "./account-deletion-recovery-runtime.ts";
import type { AccountDeletionRecovery } from "../context/account-deletion-recovery.ts";
import type { Database } from "../core/database.ts";
import { readAlipayLocalText } from "./alipay-local-material.mjs";
import { createMobileNativeGateway } from "../auth/mobileNativeGateway.ts";
import { createMobileSmsChallengeService } from "../auth/mobileSmsChallenge.ts";
import { createAliyunRegistrationSms } from "../integrations/aliyun-registration-sms.ts";
import { createKeycloakAccountRemoval, createKeycloakNativeAccounts } from "../integrations/keycloak-native-accounts.ts";
import { claimDueAccountDeletion, deferAccountDeletion, eraseAccountData } from "../storage/postgres/account-deletion-execution.ts";
import { createAccountDeletionWorker, type AccountDeletionEvent } from "../orchestration/account-deletion-worker.ts";
import { createPostgresMobileSmsChallengeStore } from "../storage/postgres/mobile-sms-challenge-store.ts";
import { createPostgresNativeLoginQuota } from "../storage/postgres/mobile-native-quota.ts";
import { pruneMobileAuthRecords } from "../storage/postgres/mobile-auth-retention.ts";
import { createMobileAuthRetentionWorker, type MobileAuthRetentionEvent } from "../orchestration/mobile-auth-retention-worker.ts";
import { requestClientAddress } from "../api/request-security.ts";

/** In-app sign-in for the consumer App: password, SMS code (first SMS sign-in registers with consent) and SMS password
 * reset, mounted at /api/mobile-auth/. Off unless MOBILE_NATIVE_AUTH_CONFIG_PATH names a server-only JSON file outside
 * any Git checkout. Without its `sms` section only the password sign-in is offered.
 */
export const MOBILE_AUTH_BASE = "/api/mobile-auth";
const TOP = ["gatewayClientId", "gatewaySecret", "mobileClientId", "accountsClientId", "accountsSecret", "quotaSecret", "policy", "sms"];
const SMS = ["keyId", "secret", "signName", "templateCode", "pepper"];
const rejected = () => Object.assign(new Error("应用内登录配置校验未通过"), { code: "MOBILE_NATIVE_AUTH_CONFIGURATION_INVALID" });
const exact = (value: unknown, keys: string[]) => !!value && typeof value === "object" && !Array.isArray(value)
  && Object.keys(value).sort().join(",") === [...keys].sort().join(",");
const text = (value: unknown, pattern: RegExp) => typeof value === "string" && pattern.test(value);
const bytes = (value: unknown) => {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/]{43,}={0,2}$/u.test(value)) throw rejected();
  const decoded = Buffer.from(value, "base64");
  if (decoded.byteLength < 32) throw rejected();
  return new Uint8Array(decoded);
};
const https = (value: unknown) => {
  if (typeof value !== "string") throw rejected();
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.hash || url.href !== value) throw rejected();
  return value;
};

export function loadMobileNativeAuthConfiguration(environment: Readonly<Record<string, string | undefined>>) {
  const path = environment.MOBILE_NATIVE_AUTH_CONFIG_PATH;
  if (path === undefined) return null;
  try {
    const value: unknown = JSON.parse(readAlipayLocalText(path, 16384, true));
    if (!exact(value, TOP)) throw rejected();
    const input = value as Record<string, unknown>;
    if (environment.ACCOUNT_DELETION_MODE==="external" || environment.ACCOUNT_DELETION_MODE==="worker") throw rejected();
    if (!text(input.gatewayClientId, /^[\w.-]{1,128}$/u) || !text(input.mobileClientId, /^[\w.-]{1,128}$/u)
      || !text(input.gatewaySecret, /^[\x21-\x7e]{32,256}$/u) || input.gatewayClientId === input.mobileClientId) throw rejected();
    if (!text(input.accountsClientId, /^[\w.-]{1,128}$/u) || !text(input.accountsSecret, /^[\x21-\x7e]{32,256}$/u)
      || input.gatewayClientId===input.accountsClientId) throw rejected();
    const policy = input.policy as Record<string, unknown>;
    if (!exact(policy, ["version", "termsUrl", "privacyUrl"]) || !text(policy.version, /^[A-Za-z0-9._-]{1,64}$/u)) throw rejected();
    const sms = input.sms === null ? null : input.sms as Record<string, unknown>;
    if (sms !== null && (!exact(sms, SMS) || !text(sms.keyId, /^[A-Za-z0-9]{8,128}$/u) || !text(sms.secret, /^[\x21-\x7e]{16,256}$/u)
      || typeof sms.signName !== "string" || !sms.signName.trim() || sms.signName.length > 64 || !text(sms.templateCode, /^SMS_\d+$/u))) throw rejected();
    return Object.freeze({
      gatewayClientId: input.gatewayClientId as string, gatewaySecret: input.gatewaySecret as string, mobileClientId: input.mobileClientId as string,
      accountsClientId: input.accountsClientId as string, accountsSecret: input.accountsSecret as string, quotaSecret: bytes(input.quotaSecret),
      policy: Object.freeze({ version: policy.version as string, termsUrl: https(policy.termsUrl), privacyUrl: https(policy.privacyUrl) }),
      sms: sms && Object.freeze({ keyId: sms.keyId as string, secret: sms.secret as string, signName: sms.signName as string, templateCode: sms.templateCode as string, pepper: bytes(sms.pepper) }),
    });
  } catch { throw rejected(); }
}

export async function createMobileNativeAuthRuntime(options: {
  configuration: NonNullable<ReturnType<typeof loadMobileNativeAuthConfiguration>>;
  database: Database; issuer: string; trustedProxyHops: number;
  /** Where the account service client reaches the identity admin API (the internal identity service in the runtime). Defaults to the issuer's base. */
  accountsBaseUrl?: string;
  send: (response: ServerResponse, status: number, payload: unknown) => void;
  reportRetention: (event: MobileAuthRetentionEvent) => void;
  /** Account deletion after the cooling-off period uses this realm's account service client. */
  reportDeletion: (event: AccountDeletionEvent) => void;
  deletionRecovery?: AccountDeletionRecovery;
  /** When serving the isolated, authenticated socket, only the independent executor can process deletions. */
  identityService?: {networkIdentity: (request: IncomingMessage)=>string|null; prune: ()=>Promise<MobileAuthRetentionResult>};
  /** Tests only: SMS delivery and identity transport replacements. */
  delivery?: Parameters<typeof createMobileSmsChallengeService>[0]["delivery"]; fetch?: typeof globalThis.fetch;
}) {
  const { configuration } = options;
  // Per-network quotas need the real client address. The edge must pass it and the API must trust exactly that hop;
  // otherwise every App user would share one network bucket, so refuse to start rather than throttle everyone.
  if (!Number.isInteger(options.trustedProxyHops) || options.trustedProxyHops < 1) throw Object.assign(new Error("应用内登录需要真实客户端地址"), { code: "MOBILE_NATIVE_AUTH_CLIENT_ADDRESS_REQUIRED" });
  const issuer = new URL(options.issuer), marker = "/realms/";
  const at = issuer.pathname.lastIndexOf(marker);
  if (issuer.protocol !== "https:" || at < 0) throw rejected();
  const realm = issuer.pathname.slice(at + marker.length).replace(/\/+$/u, "");
  const accountsBase = options.accountsBaseUrl ?? `${issuer.origin}${issuer.pathname.slice(0, at)}`;
  // Fail closed if the reviewed tables were not installed. Never create them from a request.
  await options.database.query("SELECT id,phone,digest,binding,expires_at,attempts_left FROM mobile_auth.sms_challenges LIMIT 0");
  await options.database.query("SELECT quota_key,reserved_at FROM mobile_auth.sms_send_reservations LIMIT 0");
  await options.database.query("SELECT quota_key,reserved_at FROM mobile_auth.native_login_reservations LIMIT 0");

  const sms = configuration.sms;
  const handler = createMobileNativeGateway({
    issuer: options.issuer, gatewayClientId: configuration.gatewayClientId, gatewaySecret: configuration.gatewaySecret, mobileClientId: configuration.mobileClientId,
    quotaSecret: configuration.quotaSecret, quota: createPostgresNativeLoginQuota(options.database), publicBase: MOBILE_AUTH_BASE,
    networkIdentity: options.identityService?.networkIdentity ?? (request => { const address = requestClientAddress(request, options.trustedProxyHops); return address === "unknown" ? null : address; }),
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(sms ? { sms: {
      policyVersion: configuration.policy.version,
      challenges: createMobileSmsChallengeService({ store: createPostgresMobileSmsChallengeStore(options.database, configuration.quotaSecret), pepper: sms.pepper,
        delivery: options.delivery ?? createAliyunRegistrationSms({ keyId: sms.keyId, secret: sms.secret, signName: sms.signName, templateCode: sms.templateCode }) }),
      registrar: createKeycloakNativeAccounts({ baseUrl: accountsBase, realm, clientId: configuration.accountsClientId!,
        clientSecret: configuration.accountsSecret!, ...(options.fetch ? { transport: options.fetch } : {}) }),
    } } : {}),
  });
  const retention = createMobileAuthRetentionWorker({ prune: options.identityService?.prune ?? (() => pruneMobileAuthRecords(options.database)), report: options.reportRetention });
  function historicalDeletionWorker() {
    const removal = createKeycloakAccountRemoval({ baseUrl: accountsBase, realm, clientId: configuration.accountsClientId!,
      clientSecret: configuration.accountsSecret!, ...(options.fetch ? { transport: options.fetch } : {}) });
    const recovery = options.deletionRecovery ?? loadAccountDeletionRecovery(process.env, options.database);
    return createAccountDeletionWorker({
      claim: () => claimDueAccountDeletion(options.database),
      erase: (requestId, userId) => eraseAccountData(options.database, requestId, userId),
      defer: requestId => deferAccountDeletion(options.database, requestId),
      removeIdentity: subject => removal.removeUser(subject), issuer: options.issuer, report: options.reportDeletion,
      ...(recovery ? { recovery } : {}),
    });
  }
  const deletion = options.identityService ? null : historicalDeletionWorker();
  const availability = Object.freeze({ password: true, sms: Boolean(sms), policy: configuration.policy });
  return Object.freeze({
    startRetention() { retention.start(); deletion?.start(); },
    deletionAvailable: () => deletion?.available() === true,
    async stop() { await Promise.all([retention.stop(), deletion?.stop()]); },
    snapshot: () => ({ configured: true, sms: Boolean(sms), policyVersion: configuration.policy.version, retention: retention.snapshot(), deletion: deletion?.snapshot() ?? { mode: "external" } }),
    async dispatch({ req, res, url }: { req: IncomingMessage; res: ServerResponse; url: URL }) {
      if (url.pathname !== MOBILE_AUTH_BASE && !url.pathname.startsWith(`${MOBILE_AUTH_BASE}/`)) return false;
      if (req.method === "GET" && url.pathname === `${MOBILE_AUTH_BASE}/availability` && !url.search) { options.send(res, 200, availability); return true; }
      await handler(req, res);
      return true;
    },
  });
}
