import type { Database } from "../../core/database.ts";

export const MOBILE_AUTH_RETENTION = Object.freeze({
  intervalMs: 60_000,
  batchSize: 5_000,
  smsQuotaMs: 86_400_000,
  loginQuotaMs: 600_000,
});
export const MOBILE_AUTH_RETENTION_LOCK = "mobile-auth-retention-v1";
export type MobileAuthRetentionResult = {
  acquired: boolean;
  challenges: number;
  smsReservations: number;
  loginReservations: number;
  batchLimitReached: boolean;
};

/** One bounded transaction; uses the same database clock as quota enforcement.
 * SKIP LOCKED avoids waiting on a challenge currently being consumed. Another
 * pass will collect it. No identifiers, phone numbers or digests are returned.
 */
export async function pruneMobileAuthRecords(database: Pick<Database, "run">): Promise<MobileAuthRetentionResult> {
  return database.run(async transaction => {
    await transaction.query("SET LOCAL lock_timeout = '1s'");
    await transaction.query("SET LOCAL statement_timeout = '5s'");
    const lock = await transaction.query<{ acquired: boolean }>(
      "SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS acquired", [MOBILE_AUTH_RETENTION_LOCK],
    );
    if (!lock.rows[0]?.acquired) return { acquired: false, challenges: 0, smsReservations: 0, loginReservations: 0, batchLimitReached: false };
    const tables = [
      ["challenges", "sms_challenges", "expires_at", 0],
      ["smsReservations", "sms_send_reservations", "reserved_at", MOBILE_AUTH_RETENTION.smsQuotaMs],
      ["loginReservations", "native_login_reservations", "reserved_at", MOBILE_AUTH_RETENTION.loginQuotaMs],
    ] as const;
    const counts = { challenges: 0, smsReservations: 0, loginReservations: 0 };
    for (const [key, table, timestamp, retentionMs] of tables) {
      // SQL identifiers are fixed literals above, never request/configuration inputs.
      const deleted = await transaction.query(`WITH expired AS (
        SELECT ctid FROM mobile_auth.${table}
        WHERE ${timestamp} <= CURRENT_TIMESTAMP - ($1 * interval '1 millisecond')
        ORDER BY ${timestamp} LIMIT $2 FOR UPDATE SKIP LOCKED
      ) DELETE FROM mobile_auth.${table} AS target USING expired WHERE target.ctid = expired.ctid`,
      [retentionMs, MOBILE_AUTH_RETENTION.batchSize]);
      counts[key] = deleted.rowCount;
    }
    return { acquired: true, ...counts, batchLimitReached: Object.values(counts).some(count => count === MOBILE_AUTH_RETENTION.batchSize) };
  });
}
