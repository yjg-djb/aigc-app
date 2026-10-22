# R11 candidate runtime and retention components

`runtime-retention-cutover.py` is real Linux filesystem / systemd / Docker-psql orchestration through the authenticated caller's host methods. It is a library, not a synthetic proof adapter and not a deployable standalone CLI. It has not been run on the server. No image build, migration, legacy `install`/`prune`, automatic recovery, payment or mobile build is exposed.

## Callable contract

- `prepare(snapshot, derivation_raw) -> Prepared`: authenticate fixed derivation, fixed built-image receipt and web archive; derive entirely in memory. `parent_files` and `expected_files` each contain all 101 private bytes, immutable mappings, excluded from repr. `D` is the fixed derivation module. `recheck()` verifies original held inputs again. `public_pins` has only public digests/counts.
- `stage(host, prepared)`: consumes `candidate-stage`, writes a fresh root-owned immutable candidate tree, fsyncs, publishes with Linux `renameat2(RENAME_NOREPLACE)`, reads it back. A failed/unpublished tree remains for inspection; no overwrite/retry. `verify_staged` requires an empty admission directory and is a pre-opening check, not a post-opening health check.
- `select_and_start(host, prepared, target='candidate', fresh_recovery_guard=None)`: consumes `candidate-select`/`candidate-start`, or `recovery-select`/`recovery-start`; invokes the proven selection worker once and starts the unit once. Admission stays closed. Partial selection and unknown start results propagate failure; no automatic reverse/start.
- `verify_artifacts(host, 'after'|'before', admission_open=False)`: verifies selected unit binding, ready state, actual API and engine image IDs and exact web health. New API checks are anonymous HTTPS GET only. Its `releaseSha` is the preserved `APP_RELEASE_SHA` from the fixed candidate template, equal to fixed manifest `apiSourceCommit`; it is **not** assumed to equal the new code commit. Fixed image IDs and built-image proof separately bind code to `631f201c90eafcd9560931a756e0b5f4a7f4556c`.
- `live_database_catalog(host, sealed_base_raw) -> True`: accepts only the original 75,683-byte v2 collector (SHA `09e65ccf5da0494da6fd800d0734ffefda665594ce2ccb4827eabd8c1739062c`), executes its fixed read-only transaction and exact identity / 127-entry migration ledger / recommendation-three-table / viewing-history-one-table validator. Checks binding and lease before/after. No process worker, no DDL, no broader full-database completeness claim.
- `install_retention(host, entry)`: consumes `retention-install`; seals the exact main entry and installs two disabled units. An already-sealed identical entry is reused without overwrite; any existing unit refuses installation. It does not prune or start a timer.
- `enable_retention(host, entry)`: consumes `retention-enable` after new API, engine, web and admission are verified, and the durable handoff guard passes. Checks the old timer **and old job** are inactive before and after enabling the new timer. It never invokes the prune service directly.
- `restore_retention(host, entry, fresh_recovery_guard)`: consumes `retention-restore` in the independent explicit recovery action log. Requires old runtime healthy/open, a fresh compatibility guard and no running/enabled new maintenance owner. A never-attempted or partial new installation is accepted only when every existing file is exact and systemd confirms the missing/remaining units are inactive. Altered/orphan-loaded units refuse recovery.
- `daily_run(host, entry)`: standalone `retention-review11` branch. Holds the actual deployment lock, verifies final completion, current R11 binding, exact own units/runner and old owner inactive; runs the catalog guard; then executes fixed recommendation 30-day and viewing-history 90-day deletes in one transaction with the existing advisory lock. No automatic retry on an unknown COMMIT.

## Required host methods and fields

There are no default-success callbacks. Missing methods fail closed.

| Surface | Required behavior |
|---|---|
| `execution_id`, `actionlog` | Actual 32-hex execution; durable `claim(action, {'scopeSha256':...})` and `record(action, {'verified': True, 'resultSha256':...})`; pending actions cannot be replayed. |
| `C.PRIVATE`, `folder`, `controller_entry_sha256` | Fixed root-owned private directory, this controller's child folder, actual sealed entry digest. |
| `C.directory/read/write_new/fsync_directory` | Secure no-symlink ownership/mode validation, bounded reads, exclusive durable writes. Directory and entry ownership are enforced by the authenticated common module. |
| `C.inspect/command/docker` | Bounded/redacted fixed-command execution. `docker(args, bytes, timeout=..., limit=...)` is used for fixed SQL only. |
| `guard(phase)`, `lease()` | Return exactly `True` only under the actual held deployment lease and correct phase/window. `daily_run` uses lease, not an expired cutover window. |
| `selected()`, `stopped()`, `select(reverse=...)` | Proven unit/state-worker implementation. `select` may return `None`; its result is verified independently. `stopped` must establish the actual stopped-writer state, not just an old screenshot. |
| `systemctl(*args, timeout=...)` | Bytes only; closed command policy. Component uses show/reset-failed/start/daemon-reload/enable. Root owns disabling/stopping old and new jobs in failure/recovery. |
| `verify_startup_tls()` | Real fixed-origin TLS validation; returns True or the proven `startup-tls-verified` report. |
| `reader.read()`, `binding.verify_effective_units(key)`, `health.verify_ready(key, opened)` | Authenticated state reader and fixed runtime/units/health proofs. |
| `web_health(key)`, `https('GET', path, limit=65536)` | Exact expected web bytes; fixed TLS-verified staging origin, bounded responses and no redirect to arbitrary origins. Only `/api/health` and `/api/health/ready` are requested. |
| `db.binding(state)` | Strict live app-DB provenance/volume binding; tuple whose first item is the 64-hex container ID and remaining fields detect restart/image/ownership drift. Parent owns dual-DB checks. |
| `retention_handoff_guard()` | Verify durable candidate-start, opened admission and post-start health evidence in this execution; no unresolved mutation or recovery. This precedes final operation completion. |
| `daily_completion_guard()` | Verify the final durable successful completion/event chain including retention handoff, no failed/recovery state, expected selected candidate and unit source pins. Never return a constant. |
| `daily_catalog_guard()` | Call `live_database_catalog(host, pinned_v2_bytes)`, returning its True only after real read-only DB validation. |
| `fresh_recovery_guard()` | Root-authenticated new scan after stopping writers, matching this execution, both DB identities, source/volume ownership, nonce, bounded age and single recovery claim. JSON reports/screenshots are not a substitute. |

The new service invokes `/usr/bin/python3 -I -B <folder>/maintenance.py retention-review11`. The main entry must implement that branch with a fresh `C.Progress` deployment lock and saved candidate bindings; it must not re-run the old-live preflight or require the old timer active. A persistent timer can fire during handoff: the host permits only this daily branch to wait at most 30 seconds on the same existing lock fd, without retrying any SQL or action. `TimeoutStartSec=180` reserves time for that wait and subsequent checks. The service uses `ProtectSystem=strict`, private `ReadWritePaths`, `TMPDIR`, and `Restart=no`. The common command runner must also put any explicitly selected temporary directories under PRIVATE; `TMPDIR` alone does not fix old code using `dir='/run'`.

## Reviewed reuse and test boundary

Public source anchors: `derive-runtime.py:189,240,434` for fixed archive/runtime derivation; `ops/management/switch-management-login-runtime.py:137,220,265` for worker sources, unit/state selection and exact web health; `database-observation.py:373,410` for fixed read-only SQL and validator; `server/bootstrap.mjs:187,623` for runtime health release marker. No old switch `apply`, install or prune method is called.

The local Linux suite runs the actual module and pinned v2 source, real filesystem ownership/mode/fsync/atomic-rename cases, and injected recording systemd/Docker/HTTP I/O. It covers partial writes/selection, unknown start/enable results, once-only claims, timer overlap, partial installation recovery, API marker mismatch, identity/catalog/ledger drift and private exception redaction. It does **not** prove real systemd startup, TLS, live PostgreSQL pruning, natural timer execution, browser acceptance or production readiness. Final source hash and test totals are in `runtime-retention-linux-validation.json`.
