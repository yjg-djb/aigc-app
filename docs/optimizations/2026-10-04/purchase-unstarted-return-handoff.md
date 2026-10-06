# Return original service after purchase timeout, 2026-10-06

## Observed incident

User-provided screenshot `codex-clipboard-00580ba6-bdd7-4553-8183-d55152e57235.png`, checked at 2026-10-06T08:18:52Z, shows revision 287 without purchaseMigration, no worker dispatch, and the bound migration container in Created state with zero StartedAt/FinishedAt. Both main/recovery units were inactive; gates closed; both maintenance databases running. Backup complete, frozen plan and worker ownership records exist. This is not payment acceptance evidence.

The detached resume failed after 176 seconds with PURCHASE_STOP_REFUSED, matching its remaining original maintenance window. No elapsed-time edit or resume retry is appropriate. The earlier pre-install return deliberately refuses frozen plans and workers; its rules remain unchanged.

## Focused recovery

Source commit: `76fe8f35fe2ec8629b4fdf989dc6f3ae553ced53`.
Checkpoint: `checkpoint/purchase-resume-expired-20261006` at `98bc9b28528bf2afbc249f5057f60303e6d5d2cb`.

The new explicit recovery class reuses the existing original-service return implementation, with a separate boundary requiring no dispatch or migration journal, the exact frozen plan/backup/worker binding, and an actual never-started container. It reconstructs the worker specification using the original source/image/database binding and checks the actual daemon configuration, zero start/finish times and restart count. Missing workers require an existing exact recovery intent; foreign workers refuse.

Recovery claims precede non-forced removal of only that bound never-started container. Existing database ownership checks, volume preservation, single original-service start, and health-gated opening are reused. Existing backups, plan, ownership records and Progress remain unchanged. No migration, window renewal, database restore or installation-package build is performed.

## Delivery and checks

Artifact location in the nominal workspace: `.tmp/purchase-return-unstarted-20261006/v1/`.
Script SHA-256: `16e868bf2f9a8cff55a740d76ddcf7ad30c0a6f0d99eff7a06f91ecc195cb434` (11248 bytes).
Embedded original controller: `535df3f52cdfba03a2059602ae56c69a250566aa`, loaded from the already uploaded two-hash-verified retry gzip.

The pasteable command embeds the small recovery script, creates root-only code/log files and starts a one-time systemd job with Restart=no; it does not require a new upload. Repeat launch refuses, while status/tail commands are repeatable. If recovery fails, retain the sanitized result; do not change claims, force-remove containers or rerun apply. Reconcile the specific failure using preserved records.

14 Linux fixture tests passed across new and original return paths, including expired-window recovery, preserved records, no repeated service start, changed command/backup/DB owner refusal, started or dispatched worker refusal, lost removal response and health failure. Final encoded command, source hash, exact original controller staging and dependency imports were verified in a local network-disabled container. No recovery was executed on the real host by the agent. Await user execution result before claiming restored service.

Next: confirm original service health and access from the result; correct purchase execution duration/recovery handling before another deployment attempt. Then verify authoritative product pricing, checkout and payment result reconciliation. Alipay end-to-end and device acceptance remain unverified; no APP UI or binary changes were made.
