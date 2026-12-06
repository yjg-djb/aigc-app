import type { IdentityPrincipal } from "../../context/account.ts";
import { accountError } from "../../context/account.ts";
import type { QueryExecutor } from "../../core/database.ts";
import { experiencePolicyActive } from "./ai-experience-runtime.ts";

interface SyncOptions {
  initializePreferences?: boolean;
  initializeCredits?: boolean;
  allowInactiveLookup?: boolean;
}

/** Called exclusively with the verified principal constructed by the server identity provider. */
export async function synchronizeWebConsumer(
  tx: QueryExecutor, principal: IdentityPrincipal, options: SyncOptions = {},
): Promise<boolean> {
  const mode = process.env.WEB_CONSUMER_IDENTITY_SYNC;
  if (!mode || mode === "legacy") return false;
  if (mode !== "restricted-v1") throw new Error("WEB_CONSUMER_IDENTITY_SYNC_INVALID");
  if ((principal.accountDomain ?? "consumer") !== "consumer" || principal.role !== "consumer") {
    throw accountError("此入口仅支持消费者账号", 403, "ACCOUNT_CONSUMER_REQUIRED");
  }
  await tx.query(`select set_config('app.account_id',$1,true),set_config('app.identity_issuer',$2,true),
    set_config('app.identity_subject',$3,true)`, [principal.accountId, principal.issuer, principal.subject]);
  const initializeCredits = options.initializeCredits !== false;
  // Validate the installed policy and its checksum using the standard runtime. The
  // database function independently decides whether the first credit balance is zero.
  if (initializeCredits) await experiencePolicyActive(tx);
  try {
    const result = await tx.query<{ active: boolean }>(`select ido_consumer_identity.synchronize($1::uuid,$2,$3,$4,$5,$6,$7,$8) active`,
      [principal.accountId, principal.issuer, principal.subject, principal.email, principal.displayName,
        principal.avatarUrl, options.initializePreferences === true, initializeCredits]);
    if (result.rows[0]?.active !== true && options.allowInactiveLookup !== true) {
      throw accountError("当前账号不可用", 403, "ACCOUNT_INACTIVE");
    }
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "28000") {
      throw accountError("账号身份与已登记资料不一致", 409, "ACCOUNT_IDENTITY_CONFLICT");
    }
    throw error;
  }
  return true;
}
