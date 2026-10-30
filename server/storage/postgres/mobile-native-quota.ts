import type { Database } from "../../core/database.ts";
import { MOBILE_AUTH_RETENTION } from "./mobile-auth-retention.ts";
import type { NativeLoginQuota } from "../../auth/mobileNativeGateway.ts";

export function createPostgresNativeLoginQuota(database: Database): NativeLoginQuota {
  return { reserve(keys) {
    if (keys.some(quota => !Number.isSafeInteger(quota.windowMs) || quota.windowMs <= 0 || quota.windowMs > MOBILE_AUTH_RETENTION.loginQuotaMs)) {
      throw new Error("MOBILE_AUTH_QUOTA_RETENTION_WINDOW_INVALID");
    }
    const sorted = [...keys].sort((a, b) => a.key.localeCompare(b.key));
    return database.run(async transaction => {
      await transaction.query("SET LOCAL lock_timeout = '2s'");
      await transaction.query("SET LOCAL statement_timeout = '3s'");
      for (const quota of sorted) await transaction.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`native-login:${quota.key}`]);
      // Use database time after locks; callers cannot supply/reset the quota clock.
      for (const quota of sorted) {
        const result = await transaction.query<{ count: string }>("SELECT count(*)::text AS count FROM mobile_auth.native_login_reservations WHERE quota_key=$1 AND reserved_at > clock_timestamp() - ($2 * interval '1 millisecond')", [quota.key, quota.windowMs]);
        if (Number(result.rows[0]?.count ?? quota.limit) >= quota.limit) return false;
      }
      for (const quota of sorted) await transaction.query("INSERT INTO mobile_auth.native_login_reservations (quota_key, reserved_at) VALUES ($1, clock_timestamp())", [quota.key]);
      return true;
    });
  } };
}
