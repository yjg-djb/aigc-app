# Failed purchase worker: original-service recovery handoff

## Observed incident, 2026-10-06

User screenshots show `ido-purchase-next-b3df393d9735.service` started at 17:10:07 CST. Its schema worker started at 09:19:46.761664527Z and exited at 09:19:57.1263146Z with exit code 1 and no OOM. The supervisor remained active at PID 1838155; the original APP service was inactive. Progress revision was 287, `purchaseMigration` absent, dispatch present, and no cleanup/recovery/retirement/switch/start/admission completion records.

This is not a successful installation. Absence of the journal alone is not database classification. Do not run old apply/resume or either never-started recovery. Source inspection found a plausible private-input deadline race: the worker waits 10 seconds while the supervisor still checks host conditions after attaching and before sending the credential frame. This remains a hypothesis for the exact live failure; stderr was discarded and the worker logging driver was none. Channel reply timeouts also need evaluation before any later update.

## Fixed recovery

Source commit `22c825fac7ab09bfb003373a8df0ac0736bd0595` adds only server incident recovery and tests. Baseline checkpoint: `checkpoint/purchase-dispatched-failure-20261006` at `3d051f87d30ecafdd3925a5604b502cc5f7bed09`.

The recovery authenticates the existing next/retry uploads and their controller modules. If the exact failed supervisor remains active, it verifies its executable arguments, entry hash, bound failed worker and absent journal before sending SIGINT to its main process once. It allows up to 180 seconds for cleanup, never force kills, and refuses if still busy. It then acquires the original exclusive Progress lock. It does not reset a deadline or edit the baseline.

The dedicated return boundary requires exact session, frozen plan, backup, create/binding/dispatch, an exited code-1 worker with no restart, no journal and no later action. It uses the existing purchase readback process (a read-only transaction and full source/target classifier) against the original owned app database. Only `source` permits a durable return intent, removal of the stopped failed worker, release of the original maintenance databases, and original service startup. Health must pass before opening access. Target/partial/unknown/unavailable results refuse. Backup, original records and data volumes remain preserved. A lost removal reply is resumable using the bound return intent; an existing intent with the worker still present requires fresh readback again.

## Delivery

Local folder: `.tmp/purchase-source-return-20261006/v1` in the nominal Codex workspace.

- `purchase-source-return.py.gz`: 5343 bytes; SHA256 `5a2e90802914da57f04b7417f503c17b9eebf3f0ee709e4b2dc31395387389cc`.
- Expanded 16120 bytes; SHA256 `06bba45cf47b9e9a91d21fa69cff5745f6c9ceeb3d9c857171b768ff8ce83653`.
- Upload to `/home/ecs-user/`; keep existing `purchase-next.py.gz` and `purchase-retry.py.gz`.
- Run `恢复原服务-后台执行.txt` once. Detached unit: `ido-purchase-source-return-22c825fac7ab.service`.
- Log: `/var/tmp/ido-purchase-source-return-22c825fac7ab/progress.log`.
- `查看恢复进度.txt` is read-only and repeatable. Do not repeat the launcher or delete its directory to force a retry.

## Verification and limits

35 isolated Linux fixture tests passed across source-return (8), source-return-entry (6), unstarted-return (8), original before-install return (6), and existing readback (7). Tests use explicit synthetic Docker/health/SQL facts; they are not live database acceptance. The final exported artifact was independently checked in an offline Linux container: both digests, launcher compilation, actual authenticated old/new controller imports, recovery inheritance, and rejection of a truncated upload passed. No server action was performed from this desktop.

Await the server's final recovery JSON. The delivery does not fix or retry installation, test payment, modify APP UI, build an APP package or build a server image. After original access is restored, fix and reproduce the input/channel timing problem before proposing another purchase installation attempt. Alipay remains unverified.
