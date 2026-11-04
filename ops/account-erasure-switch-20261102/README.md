# Account erasure: install schema and switch API with admission closed

This v3 is a separate, operator-started attempt after two failures that each recovered the previous API: v1 `5b70d963327c` (installer lock upgrade, see below) and v2 `80a35e2870ee` (`MAINLINE_RESTORE_FINGERPRINT_MISMATCH` before any production DDL). It installs the additive erasure schema and selects the already-built `07ff59bc4c77` image. It does not delete an account, start an erasure worker, publish legal pages, change payment configuration, or build a mobile binary.

## v2 failure corrected (v3)

v2 required `before == restored == after` over all table digests while the old API and AI agent kept running. A read-only server diagnosis (`diagnose-restore-mismatch.py`, 2026-11-02) showed the backup restores exactly (215/215 tables, same serialization settings) and that the only live writer in a 241 s window was the agent's company-asset cleanup: `public.ai_agent_company_assets.cleanup_after`/`last_absence_at` (4 updates; it re-observes revoked assets every 5 minutes indefinitely). Erasure schema and roles were absent; the live database has no custom roles.

v3 separates the two guarantees and reports table names in `database-backup-comparison.json`:

- Restore fidelity stays exact for every table and column: `MAINLINE_RESTORE_CONTENT_MISMATCH`.
- Live stability during backup tolerates only the three asset-cleanup columns in `database.py VOLATILE`; any other column, row count or table change fails with `MAINLINE_LIVE_DATA_CHANGED_DURING_BACKUP`. The columns must exist, otherwise `MAINLINE_VOLATILE_COLUMNS_CHANGED`.
- The production installer receives the rehearsed business fingerprint (same exclusion) and compares it inside its locked transaction before any DDL (`ERASURE_INSTALL_LIVE_DATA_DIFFERS_FROM_REHEARSAL`, nothing installed). Its in-transaction unchanged check stays exact.
- `verify_failed_attempt` authenticates both prior attempts; v2 must have no install claim.

Local evidence: unit tests (Linux container) and `test-v3-postgres.py` on real PostgreSQL 16 with the synthetic 215-table fixture.

## v1 failure corrected (v2)

The old installer acquired SHARE ROW EXCLUSIVE locks, then upgraded some of them to ACCESS EXCLUSIVE during DDL. A concurrent transaction could read a table before the upgrade and then request a write lock held by the installer, forming a deadlock. Business admission alone does not stop background database access. The server diagnostic recorded one deadlock in the failure window; that evidence is time-correlated and does not identify the exact SQL participants. A local PostgreSQL 16 regression reproduces the lock cycle with the exact old installer.

The repaired installer acquires ACCESS EXCLUSIVE locks on the complete, ordered table set with NOWAIT before schema validation, row fingerprints or DDL. Any conflicting reader or writer causes rollback before installation. It does not retry or terminate another session. Successful locks last through commit and temporarily block ordinary reads as well as writes; execution remains bounded by the existing timeouts. An advisory lock also uses a nonblocking acquisition. The fixed diagnostic returns an allowlisted SQLSTATE and phase, without SQL, credentials or raw logs.

This follows PostgreSQL's [LOCK guidance](https://www.postgresql.org/docs/16/sql-lock.html) and [explicit-locking documentation](https://www.postgresql.org/docs/16/explicit-locking.html): use a consistent order and the strongest required mode first; NOWAIT refuses contention immediately.

## Fixed inputs

- API source: `c4cc1b176faaa4e981a14fd0e4e09d2ab2fa7e64`.
- Built image: `sha256:fe21d4b1bfc3b976490884489206ed468a0da2642cea936e52828914b98e0744`.
- Current API image: `sha256:4cc7ca22631edc7346cebe6213fcaeaa435e5e14bb421f1606b2fe2a803942fe`.
- Existing runtime: `creation-review20-20261030-v1`.
- New runtime: `account-erasure-20261102-v1`.
- The reported image receipt is input evidence. Server preflight must verify the actual receipt and immutable image again before any service change.

## Execution

`prepare.py <full-commit> <review20-runtime-tree> <output-directory>` exports committed Git blobs and the pinned runtime libraries. It refuses server-source drift from the built image. It produces `account-erasure-switch-20261102-v3.py.gz` and commands 02–05. No image rebuild is needed.

1. Upload the v3 `.py.gz` without extracting it. Execute 02 once. Use 03 to inspect its result. Do not replay any v1/v2 command (06, 08, 11, 13).
2. Continue only when the unit has completed with exit code 0 and the final log status is `account-erasure-preflight-passed`.
3. Execute 04 once, then inspect with 05. `account-erasure-service-live-closed` means the API switch completed and ordinary business admission reopened, while account-erasure admission remains closed.
4. A `launched` result is only a launch acknowledgement. An empty or incomplete log is not success. If a step fails, preserve its log and journal; do not replay the launch command or reset its claims.

Before both steps, the controller verifies the exact old sealed entry, stopped failed unit, installation claim, failure and successful previous-API recovery receipts. It refuses unknown or advanced outcomes and still requires a fresh live database with no erasure schema or roles. The v1 and v2 journals and backups are preserved. The new attempt uses a distinct v3 journal and unique units; no old claim is reset.

During 04 the controller closes business admission and checks idle work. It makes a new encrypted backup, restores an isolated database copy, preserves roles, memberships, ownership and grants, and tries the repaired schema installation on that copy before changing the live database. The live installation is a single transaction. It must leave existing business rows unchanged, add exactly 46 erasure-related tables, create no new login or deletion job, and leave admission closed. The existing runtime credential is decrypted through the existing host channel; only the database credential is sent to the constrained installer over stdin. Credential material is not printed or written to a new file.

## Failure and rollback

- A preflight failure does not close business admission or switch the API.
- A database installation failure rolls back its transaction.
- `ERASURE_DEPLOY_INSTALL_LOCK_SET_55P03` means another database session held a conflicting table lock. Inspect that result; do not rerun 04 or clear its journal. It does not mean the database was corrupted. Any uncertain transport or commit outcome still requires state inspection before another attempt.
- A failure after installation attempts to select and start the previous API once. Already committed additive tables remain. The controller does not automatically restore or overwrite the database.
- If previous-service recovery or closed erasure admission cannot be verified, business admission remains closed and the result explicitly requests recovery. Do not claim that an old-service restart proves recovery without the controller's checks.
- Preserve the encrypted backup, its systemd credential, action journals, current and previous runtime trees, and both images. Do not run Docker prune while this rollout is being completed.

## Validation performed locally

See `validation.json` for exact source digests and test evidence. The validation consists of 72 Linux switch/installer/diagnostic/retry-guard tests, six real PostgreSQL concurrency/transaction/install scenarios and one real PostgreSQL dump/restore/install integration test using synthetic data across 222 relations: 79 checks passed. The concurrency regression reproduces the old deadlock, refuses a reader and a writer before DDL, verifies rollback, installs all 46 tables with admission closed, and refuses a repeat installation. The remaining tests cover failure-code transport and redaction, old-attempt provenance and recovery, image/configuration drift, credential framing, original business-row preservation, role membership/ownership/effective ACL preservation, SCRAM authentication and matching fingerprints after installation on the restored and source fixtures.

`test-lock-postgres.mjs` is the exact concurrency regression body run by the local `test-concurrency.py` harness recorded in `validation.json`. Its paths refer only to the disposable fixture mount. It is not a server command and must not be run against a live database.

The switch suite runs in a local Linux container with external networking disabled and without the host Docker socket. Database integration runs only in disposable local PostgreSQL 16 containers; all such containers were removed after testing. No production database was used. The actual server's systemd-encrypted credential, backup storage and running service bindings still require server preflight and deployment evidence. Local test success does not establish that the remote installation has happened.

## Still separate work

This step deliberately keeps account deletion unavailable. Worker credentials, actual current and historical storage coverage, backup-retention handling, end-to-end deletion acceptance on an authorized test account, and final public-admission checks remain separate. Legal publication is also separate; the user's reserved material-training decision must not be presented as resolved. No mobile release is produced here.
