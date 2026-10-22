# R11 maintenance database lifecycle

The two new libraries implement actual POSIX persistence and a restricted Linux
Docker executor. They are library components for the authenticated controller,
not an uploaded server command. They do not create a writer barrier themselves.

## Controller interface

```python
actions = DurableActionLog(main_journal, reviewed_posix_module, external_guard)
docker = DockerLifecycle(boundary.runtime)
databases = MaintenanceDatabases(boundary, actions, docker, credentials, guard)
owned = databases.takeover()
# Fresh maintenance observation, encrypted backup and isolated restore here.
released = databases.release()
```

`main_journal` is the existing reviewed `ReleaseJournal` object, using the exact
same loaded module instance passed as `reviewed_posix_module`. The controller
provisions the fixed directories before creating this object. The action root
is exactly `main_journal.root + '-actions'`; it cannot be supplied independently.
Both roots are bound to the same deployment, execution, lease, window, stop claim
and plan. The controller retains the historical deployment-wide lock too.

`external_guard` verifies that old lock, current window and source files. It must
not recursively call `actions.guard()`. `actions.guard()` and `recheck()` are
aliases. The main one-use stop claim must have been freshly consumed by this
process before any action claim is accepted. A separate fixed recovery main
journal gets its own fixed sibling action root; the controller must establish
the recovery authority and known original result before constructing it.

Every mutating participant uses:

```python
actions.claim(action_name, {'scopeSha256': public_metadata_sha256})
actions.record(action_name, {'verified': True, 'resultSha256': public_result_sha256})
```

The claim returns `freshDispatchClaim=True` and `claimSha256`; result persistence
returns `durableAcknowledged=True` and `recordSha256`. Only fixed action names
are accepted. Only one action may be unfinished. An existing claim, including a
completed one, cannot be claimed again. Reopening a nonempty action log is
read-only, even under the same owner. Result records for `db-create-app-db` and
`db-create-identity-db` additionally require `role` and a complete `containerId`.
The latter is persisted before the corresponding database can be started.

`MaintenanceDatabases` requires its action log execution ID to match the frozen
maintenance runtime execution ID. The credential provider's object must expose
the same `execution_id`, `frame(role)` and `close()`. Each frame is one mutable
65-byte buffer containing 64 lowercase hexadecimal bytes and a newline. The
controller may wrap authenticated old-deployment credentials with the current
operation ID; it must not skip the old credential source's own authentication.

## Lifecycle and failure semantics

Takeover verifies both existing data volumes, their labels, free attachments,
fixed container names, images, and public launcher. It creates both maintenance
containers before supplying either private startup frame. It verifies each
partial set using the existing containment module's unchanged role checks and
foreign-peer rules. It starts the fixed captured IDs once, probes readiness
without repeating the start, and returns a real `VerifiedOwned` handle only
after both are verified running. All creation uses `--pull=never`, network none,
no restart, no logs, fixed resource limits and the existing launcher.

Release verifies both owners, stops both cleanly, then removes each exact ID.
There is no force removal and no volume deletion. Both volume ownership and
maintenance name/label absence are checked after removal. The returned receipt
means the maintenance databases have relinquished the two preserved volumes;
it does not start either business runtime or open admission.

Any exception or uncertain command outcome makes the lifecycle object
permanently unusable. It does not retry, adopt a name after an unknown create,
recreate an owner, automatically remove a partial set, or replay a private
startup frame. `snapshot()` retains every captured ID and the last verified
lifecycle, while explicitly reporting `currentLifecycleVerified=False`.
`close_clients()` only closes local attach clients; that does not prove the
database containers stopped. The controller must record recovery-required and
retain admission closure when an operation fails.

## Source basis

Read-only source inspection used repository HEAD
`bbcd94eb22c6495531fc31954a21fdef2154aa1b` and these public files:

| Source | SHA256 |
| --- | --- |
| `ops/designer-orders/maintenance-database.py` | `6fe98d58f3172c0634be9820e029cc6ef115e2a6eb1efbd957ef61894bdca24c` |
| `ops/mobile-candidate/linux-start.py` | `ecfe9c66aa1547f9613a864c364f008192e93aee3bf6fd97adb3b60f3920860b` |
| `ops/mobile-candidate/runtime-public/service-start.sh` | `14cad8a0ea5ba50f78375c30b69d7537b226c49a40a0995438231a6ff3ed76f2` |
| `ops/creation-review11-release-20261021/posix_release_journal.py` | `d1b1b373ce662406ed8499d64027b875ea2b9864db051c6211ff4438a9a64e03` |
| `ops/creation-review11-release-20261021/review11-database-containment.py` | `9c0aa9a00c9bda0a86602c2475ce4ad0b672c8c68165a4dac798ac04bc7745f0` |

The lifecycle reuses the historical startup-frame format and public PostgreSQL
launcher behavior. It does not reuse the historical interrupted-create adoption,
start-claim replay, migration/install, prune, or automatic recovery behavior.
The action log directly reuses the reviewed POSIX descriptor walk, file safety,
`flock`, `O_EXCL`/`O_NOFOLLOW`, file and directory `fsync`, hash chaining and
replacement detection, with its own closed claim/result schema.

## Validation

`database-lifecycle-validation.json` records 29 passing Linux tests with exact
source/test hashes. Fourteen tests exercise actual Linux temporary directories,
file descriptors, locking, fork rejection, fsync uncertainty, partial records,
root/lock replacement and read-only reopen. Fifteen tests execute the actual
metadata containment and lifecycle control logic against simulated Docker
responses, including partial create, unknown ID, start interruption/timeout,
partial stop/remove, foreign mounts and expired guards. They are not a live
PostgreSQL lifecycle or production-host test, and make no hardware power-loss
guarantee. The local test container had no network, no image pull, read-only
mounted sources and a temporary `/var/lib` filesystem.

## Recovery observation selector

The controller copy of `maintenance-observation-transport.py` adds the keyword
`stopped_template_sha256`. Its default remains the fixed old template. The only
other accepted value is the reviewed candidate template
`dee81e8dcc22b6c51176e694ef005d33f9507d861aae9d2b7903ff2fa445e64e`.
Only the stopped owner-state template expectation changes. Old parent file pins,
maintenance database specifications, SQL, v4 source package and worker pins stay
unchanged. The selected stopped template is bound into the database binding hash
and returned receipt. Recovery must open a new Snapshot after candidate stop;
pre-switch or pre-stop snapshots cannot substitute for that fresh observation.

`recovery-observation-validation.json` records 26 passing tests: eight new
selector/recovery checks and the eighteen original maintenance observation
tests run against the modified module. Host and Docker I/O are simulated while
the actual authenticated v4 SQL, sources and validators are used.
