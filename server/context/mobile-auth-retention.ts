/** Mobile auth retention contract shared by the worker (orchestration) and the PostgreSQL pruning (storage). */
export const MOBILE_AUTH_RETENTION = Object.freeze({
  intervalMs: 60_000,
  batchSize: 5_000,
  smsQuotaMs: 86_400_000,
  loginQuotaMs: 600_000,
});
export type MobileAuthRetentionResult = {
  acquired: boolean;
  challenges: number;
  smsReservations: number;
  loginReservations: number;
  batchLimitReached: boolean;
};
