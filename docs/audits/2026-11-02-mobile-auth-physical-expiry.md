# Reuse the existing physical authentication retention lifecycle

The repository already implements `pruneMobileAuthRecords` in
`server/storage/postgres/mobile-auth-retention.ts` and an API-owned worker in
`server/orchestration/mobile-auth-retention-worker.ts`. The native-auth runtime creates it,
bootstrap starts it, and runtime shutdown awaits it. It runs without HTTP traffic and schedules
the next pass sixty seconds after completion, without overlapping work.

The existing transaction uses a shared advisory lock, database time, five-second statement and
one-second lock timeouts, and `FOR UPDATE SKIP LOCKED`. It deletes up to 5,000 records per table:
expired challenges, SMS reservations older than 24 hours, and native-login reservations older
than ten minutes. Valid records are preserved. Counts are reported without private values, and
driver errors are discarded before reporting a failure.

An additional maintenance candidate was initially written during this continuation before the
existing lifecycle was identified. It was never registered or deployed. It has been removed,
including its separate role/function installer and its private-schema allow-list entry, so this
work does not introduce a second cleanup process.

Validation: fifteen existing unit/integration tests passed with zero skipped in a fresh isolated
local database. They cover no-traffic scheduling, no overlap, shutdown, expiry boundaries, bounded
backlog, login-transaction locks, single-worker ownership, rollback, DB-time expiry despite host
clock skew, and runtime lifecycle wiring. Synthetic delivery transports sent no real SMS.

This is source and local execution evidence. Production snapshot/last-completion evidence is
checked with the user's later manual deployment; no current server health claim is made here.
