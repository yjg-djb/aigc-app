import { createHmac, timingSafeEqual } from "node:crypto";
import type { Database } from "../../core/database.ts";
import type { MobileSmsChallengeStore } from "../../auth/mobileSmsChallenge.ts";

/** Requires the separately reviewed mobile-phone-auth.sql migration.
 * Transactions serialize each quota key and each challenge across API workers.
 */
export function createPostgresMobileSmsChallengeStore(database: Database, rateKeySecret: Uint8Array): MobileSmsChallengeStore {
  if (rateKeySecret.byteLength < 32) throw new Error("SMS quota key configuration unavailable");
  const secret = Buffer.from(rateKeySecret);
  const key = (kind: string, value: string) => createHmac("sha256", secret).update(`${kind}:${value}`).digest("hex");
  return {
    reserve({ phone, networkKey }) {
      const quotas = [
        { key: key("phone-minute", phone), period: 60_000, limit: 1 },
        { key: key("phone-hour", phone), period: 3_600_000, limit: 5 },
        { key: key("phone-day", phone), period: 86_400_000, limit: 10 },
        { key: key("network-hour", networkKey), period: 3_600_000, limit: 30 },
        // A ceiling on what SMS can cost in an hour, whatever the spread of phones and networks.
        { key: key("global-hour", "sms"), period: 3_600_000, limit: 500 },
      ].sort((a, b) => a.key.localeCompare(b.key));
      return database.run(async transaction => {
        await transaction.query("SET LOCAL lock_timeout = '2s'");
        await transaction.query("SET LOCAL statement_timeout = '3s'");
        // Sort locks to prevent a phone/network combination from deadlocking.
        for (const quota of quotas) {
          await transaction.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [quota.key]);
        }
        // Database time is shared with cleanup; host-clock skew must not reset SMS budgets.
        // Sliding windows prevent bursts at wall-clock bucket boundaries.
        for (const quota of quotas) {
          const result = await transaction.query<{ count: string }>(
            "SELECT count(*)::text AS count FROM mobile_auth.sms_send_reservations WHERE quota_key = $1 AND reserved_at > clock_timestamp() - ($2 * interval '1 millisecond')",
            [quota.key, quota.period],
          );
          if (Number(result.rows[0]?.count ?? quota.limit) >= quota.limit) return false;
        }
        for (const quota of quotas) {
          await transaction.query("INSERT INTO mobile_auth.sms_send_reservations (quota_key, reserved_at) VALUES ($1, clock_timestamp())", [quota.key]);
        }
        return true;
      });
    },
    async put(input) {
      // Creation, verification and cleanup must use the same clock even when the API host clock drifts.
      await database.query(
        "INSERT INTO mobile_auth.sms_challenges (id, phone, digest, binding, expires_at, attempts_left) VALUES ($1, $2, $3, $4, clock_timestamp() + ($5::integer * interval '1 millisecond'), $6)",
        [input.id, input.phone, input.digest, input.binding, input.ttlMs, input.attempts],
      );
    },
    consume(input) {
      return database.run(async transaction => {
        const result = await transaction.query<{ phone: string; digest: string; binding: string; expired: boolean; attempts_left: number }>(
          "SELECT phone, digest, binding, expires_at <= clock_timestamp() AS expired, attempts_left FROM mobile_auth.sms_challenges WHERE id = $1 FOR UPDATE", [input.id],
        );
        const row = result.rows[0];
        if (!row) return null;
        if (row.expired || row.attempts_left <= 0) {
          await transaction.query("DELETE FROM mobile_auth.sms_challenges WHERE id = $1", [input.id]);
          return null;
        }
        const expected = Buffer.from(row.digest, "hex");
        const received = Buffer.from(input.digest, "hex");
        const matches = expected.length === 32 && received.length === 32 && timingSafeEqual(expected, received);
        if (!matches || row.binding !== input.binding) {
          if (row.attempts_left === 1) await transaction.query("DELETE FROM mobile_auth.sms_challenges WHERE id = $1", [input.id]);
          else await transaction.query("UPDATE mobile_auth.sms_challenges SET attempts_left = attempts_left - 1 WHERE id = $1", [input.id]);
          return null;
        }
        await transaction.query("DELETE FROM mobile_auth.sms_challenges WHERE id = $1", [input.id]);
        return { phone: row.phone };
      });
    },
    async remove(id) {
      await database.query("DELETE FROM mobile_auth.sms_challenges WHERE id = $1", [id]);
    },
  };
}
