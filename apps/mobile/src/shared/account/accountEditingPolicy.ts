import { MobileApiError } from "../../platform/network/apiError.ts";
import { zhCN } from "../messages/zh-CN.ts";

/** Mirrors the server profile-write policy; scheduled deletion still permits account editing. */
export function canEditAccount(status: unknown): boolean {
  return status === "active" || status === "deletion_scheduled";
}

export function accountEditingRestriction(status: unknown): string | null {
  if (canEditAccount(status)) return null;
  if (status === "deletion_executing") return zhCN.accountWrites.deletionExecuting;
  if (status === "deleted") return zhCN.accountWrites.accountDeleted;
  return zhCN.accountWrites.accountStateUnknown;
}

export function assertAccountEditable(status: unknown): void {
  const message = accountEditingRestriction(status);
  if (message) throw new MobileApiError({ kind: "server", code: "ACCOUNT_WRITE_UNAVAILABLE", message });
}
