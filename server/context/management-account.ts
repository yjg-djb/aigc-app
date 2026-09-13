import { createHash } from "node:crypto";
import type { IdentityPrincipal } from "./account.ts";
export type ManagementDomain = "store" | "platform";
export const managementAccountError = (message: string, statusCode = 403) => Object.assign(new Error(message), { statusCode, code: "MANAGEMENT_ACCOUNT_DENIED", expose: true });
export function managementAccountId(domain: ManagementDomain, issuer: string, subject: string): string {
  const bytes = createHash("sha256").update(JSON.stringify(["ido-account-domain-v1", domain, issuer.replace(/\/+$/u, ""), subject])).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 15) | 80; bytes[8] = (bytes[8]! & 63) | 128;
  const h = bytes.toString("hex"); return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
}
export interface ManagementAccountInput { domain: ManagementDomain; issuer: string; subject: string; displayName: string; storeId: string | null; reason: string; key: string }
export interface ManagementAccountRepository {
  assertAccess(principal: IdentityPrincipal): Promise<void>;
  list(domain: ManagementDomain, cursor: string | null): Promise<unknown>;
  register(actor: string, input: ManagementAccountInput): Promise<unknown>;
  setStatus(actor: string, id: string, status: "active" | "suspended", version: number, reason: string, key: string): Promise<unknown>;
}
