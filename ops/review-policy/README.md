# Review policy delivery

This directory prepares a paused 3→4 transition. It does not build images, obtain credentials, discover a host, or invoke a model during preparation. UI assets and mobile code are outside its scope.

## Offline source delivery

Commit reviewed changes, then run `python -B ops/review-policy/prepare.py` from the repository. It reads committed Git blobs, validates the pinned historical native-admission parent, and exclusively creates `.tmp/review-policy-delivery-<commit12>/` with:

- `loader.py`: standalone standard-library bootstrap; independently verify its receipt hash before loading.
- `tools.json`: exact allowlist of 25 committed modules/SQL sources, including the bootstrap itself; the SHA-256 of these complete bytes is `host.tools_sha256`.
- `source-delivery.json`: source commits, file/parent pins, and explicit pending conditions. It is **not deployment authorization** and has `deployable=false` with no invented candidate image IDs.

The historical parent is `.tmp/native-admission-rollout-83e1f877adaf/host-runtime`. Missing or changed evidence is an error. That archive is not evidence of current server state. Existing unrelated untracked files are not packaged.

## Candidate and complete plan

`delivery.Derivation(candidate, operation)` accepts exactly `directory`, `images` (API and Agent immutable IDs), and `proofs` (actual offline verifier outputs). Both new images must identify application source `506ab690849f9ce87f118867e36e54a111862da8`; the API must identify the existing designer schema. Old images cannot be relabelled as v4. The new directory must be under `/srv/ido-mobile-candidate-v1/review-policy-*`.

`derive(read)` verifies every parent file, changes the two images, adds explicit `DIRECT_ARK_POLICY_VERSION=4`, relocates runtime references including segmented `ROOT_PARTS`, and refreshes pins. Web assets, release launchers/themes and historical allowance files are preserved. It never restores an expired historical allowance. Runtime manifests preserve historical metadata; the new `reviewProtocolTransition` section is the current derivation record. The old `nativeAdmissionRepair.policyVersion` date label is a different repair version, not proof of visual policy 4.

`derive.runtime(files)` yields the exact `plan.runtime`. Add `plan.candidate` to the offline transition result, plus the lifecycle host settings and real database identities. Obtain a fresh audited-paused snapshot before generating SQL. The complete plan, including SQL, runtime, image proofs and tools hash, is the authorization digest. Do not store production policy snapshots, operator information or authorization references in public repository examples.

## Sealed host composition

After independently verifying the bootstrap, construct `loader.Bundle(tools_bytes, approved_tools_sha256, verified_loader_bytes)`. It validates the whole bundle, exact file set/paths, duplicate JSON keys, file sizes/digests and all syntax before execution. Sources execute in private in-memory modules; there are no adjacent policy-module imports or extraction paths.

`bundle.run(mode, full_plan, full_plan_digest)` accepts only `stage`, `check` and `apply`; all require explicit full-plan consent before host access. Merely calculating a digest does not grant consent. The caller must handle operator interrupts; use no automatic retries or recovery wrapper.

- `stage` requires the fixed Linux root/hostname and Python ≥3.11. It verifies the actual parent, reruns image inventory/import verifiers with network disabled, compares their outputs with the plan, and stages immutable files using the original bounded staging implementation. It does not pause AI or migrate policy.
- `check` opens a private original runtime using fixed installed-tool hashes, verifies staged files, images, health, global idle conditions, paused policy and fresh drain evidence. It does not claim a switch, stop services, or write the database; the original runtime lease is closed afterward.
- `apply` composes `Lifecycle` → `DatabasePhaseHost` → the new `switch`, supplying the sealed drain validator and SQL. It never invokes legacy apply/start/recovery. Success opens ingress with AI still paused. Failure remains closed and preserves migration ambiguity for audit readback.

The loader also binds a separately authorized 4→3 plan to the exact original v3 files and fully re-verifies the v4 source files. Reverse staging is refused because the target is already installed. Add `plan.recovery` with exactly `entry`, `prior_plan` (complete original forward plan) and `prior_intent_sha256` (original private intent bytes). Use a fresh current paused snapshot with `transition.prepare(old_version=4, new_version=3)` and new event/operation names, swap the original runtime sides, and preserve its candidate identity. The new plan must include the current tools hash and database identities; calculating its digest does not grant approval.

- `entry=healthy`: the original operation must have a valid completion and database-release receipt, v4 must be healthy, and the current read-only snapshot must match the new plan. Original audit identity/state must match exactly, while legitimate later usage is preserved in the current snapshot.
- `entry=stopped`: the original operation must have valid database-release and failure-cleanup receipts, no completion receipt, selected v4 runtime, closed ingress, stopped units and no containers attached to either business volume. No leftover helper is adopted. `check` returns `databaseVerified=false`, since app-db is stopped. `apply` obtains a new, explicitly authorized maintenance owner/backup before verifying the exact current snapshot, original migration audit, fresh drain, schema and global payment/refund/media idle conditions. It dispatches the new reverse SQL once, releases its helpers, then selects/starts v3. AI stays paused.

Missing/conflicting audit, stale snapshots, unreleased helpers, a partially selected runtime, or failure before forward migration remains closed for separate evidence review. These are not automatically retried or treated as failed transactions merely because no acknowledgement arrived. A reverse operation that itself fails after committing also requires a new assessment; never replay it. Do not use historical snapshot restoration, legacy image-only rollback, or whole-database restoration. Complete early-failure handling and real Linux backup/systemd rehearsal remain release prerequisites.

## Read-only early-failure inspection

`bundle.inspect(request, request_digest)` is a separate read-only entry, not an apply mode or recovery plan. Its exact request fields are `format="ido-review-policy-inspection-v1"`, `tools_sha256` (this inspector bundle), `prior_plan` (the unchanged complete 3→4 plan), and `prior_intent_sha256` (original private bytes). The original plan retains its original tool digest. The binding requires authorization for the specified read scope; calculating a digest is not consent. No new intent or execution window is created.

The fixed Linux host and installed/staged files must still verify. Inspection requires the original lease, closed ingress and stopped business writers; it neither closes nor stops them itself. It observes each unit's on-disk selection, effective start/stop commands, daemon-reload flag and runtime-state selection separately, returning `alignment=incomplete` when known versions differ. Unknown paths, commands or extra drop-ins fail closed.

Helper specifications come from the original verified template/image and intent-bound scope. The original containment owner verifies labels, launcher, image, volume identity, isolation and all volume peers. Create/binding/start journals are immutable; created/exited/missing or incompletely bound helpers are reported without adoption or restart. Only a running app-db with all three exact records may serve the fixed read-only policy/drain/audit query. Otherwise `database.verified=false`, `commit=unverified`, `drain=null` and no private snapshot are returned. Nonzero exits, foreign owners/peers and malformed evidence are refused rather than sanitized.

The result separates `report` (hashes, classifications and drain counters) from `privatePolicySnapshot`. Protect the latter as private operational material; do not print or commit the entire result. An absent audit means **commit unproven**, even if the observed policy still matches before: the original transaction can remain in flight and commit later. Exact historical audit and current-policy matching are separate fields. A read failure propagates; it never becomes empty evidence. Host/journal/helper observations and evidence freshness are checked again before return.

All reports retain `resumeAuthorized=false`, `deploymentAuthorized=false`, zero database writes and no container/credential actions. They do not verify payment/refund/media global idle or authorize cleanup, daemon reload, SQL replay, another owner, runtime start or AI reopening. Such operations require a separately reviewed concrete disposition, fresh authoritative state and their existing gates. Real Linux ownership, systemd and encrypted-backup rehearsal is still pending.

## Separately approved stopped-helper cleanup

`bundle.cleanup(mode, plan, full_plan_digest)` accepts only `check` and `apply`. It is a distinct, scoped host action; a prior inspection grant or a general optimization request does not authorize live cleanup. The exact plan fields are:

- `format="ido-review-policy-stopped-helper-cleanup-v1"`, a new `operation` matching `review-policy-cleanup-[a-z0-9-]{1,64}`, and `window_seconds=600`.
- `tools_sha256`, the exact `inspection` request and the complete `evidence` report produced by that same bundle. Keep the original forward plan inside the request unchanged. Recollect evidence with the new bundle rather than editing an old report's hash.

Both helpers and their volumes must pass the original owner/containment checks. Eligible containers are `created` with no start claim, or `exited` with exit code zero and complete create/binding/start records. A compatible never-started container may lack its old binding, but its exact inspected ID and original create specification are bound by this new plan. Missing helpers are only observed, with all volume peers absent. Running, abnormal, start-claimed-but-still-created, unowned and replaced helpers are refused.

`check` re-reads the full report without database queries and compares it exactly, including original journal digests, container instances and partial unit selection. It creates no cleanup claim. `apply` repeats the checks, exclusively creates a separate durable intent, then writes and re-reads each exact-ID removal claim before `docker container rm <id>`. There is no stop, start, force flag, volume flag, credential dispatch, SQL, unit/state mutation or automatic retry. Both helpers, original journals, cleanup records, closed gates, stopped writers and unit/state selection are rechecked across actions under the existing lease. The new ten-minute window allows only this cleanup; it does not renew the forward operation's window.

The separate completion receipt retains `databaseVerified=false`, `commit=unverified` and `resumeAuthorized=false`. It never writes the original `databases-released` receipt and cannot satisfy the old reverse-recovery entry by itself. An acknowledgement or completion-write failure leaves its one-use claims intact; do not rerun the same operation. Inspect the current remaining resources and review a new narrow plan. Running/abnormal helper disposition, authoritative transaction-state readback, partial runtime repair and real Linux rehearsal remain separate work.


## Recovery decision after fresh reacquisition

The separately authorized `bundle.reacquire(check/apply)` entry now records a `resolution.json` assessment during its existing stopped, leased, owned-database readback. It adds no SQL transaction, database mutation, runtime selection or service start. Check mode still returns no database verification or recovery decision because the databases are stopped.

The assessment binds the original operation, both authoritative database identities, complete current policy snapshot, readback report, actual selected runtime template, and exact disk/loaded unit selection by digest. It verifies the original audit independently of current policy compatibility and rechecks the 30-second drain freshness, pause, AI blockers and payment/refund/media blockers. Missing audit remains unproven; conflicting audit remains a blocker. A committed original audit with current v3 policy requires a separate explanation/linked later audit, not a guess that v3 may be started.

Only `image_used` and `vision_used` may increase monotonically within unchanged limits while comparing the current policy to the approved original sides. No counter is restored. Schema, settings (including version/timestamp), allowance identity/limits/expiry/revocation, every binding, provision manifest and its metadata remain exact. Other differences, malformed or decreasing usage, and unknown snapshots block the proposed runtime. Expired/revoked/exhausted allowances are separately reported as AI reopening blockers; compatibility is not paid-call authority.

With a committed audit, compatible current v4 policy, audited pause and drained business state, the disposition is one of `prepare-stopped-runtime-transition`, `prepare-unit-alignment` or `prepare-paused-resume`. Otherwise it is `hold-for-evidence-resolution` with explicit blockers. These are inputs to a new concrete recovery plan. All execution/replay/resume/AI-reopening authorization flags remain false, and fresh evidence is required at the actual future action. This delivery does not implement or authorize the early-failure runtime-state transition or business resume executor.

The existing one-use reacquisition window and single helper retirement attempt remain intact. Invalid assessment or failure to persist its record goes through the existing stopped-helper release path and is re-raised; no false completion. Independent inspection pins the new record when present and keeps older operations without it observable. Reports contain hashes/classifications, while the current policy snapshot remains a separate private result.

## Local verification

Run `python -I -B -m unittest discover -s ops/review-policy -p test_delivery.py -v` and similarly `test_loader.py`, `test_recovery.py`, `test_switch.py`, `test_lifecycle.py`, `test_inspection.py`, `test_cleanup.py`, `test_drain.py`, `test_snapshot.py`. The reverse byte-preservation case in `test_recovery.py` requires the historical parent archive described above. Delivery tests use synthetic images; lifecycle tests simulate host effects. Neither proves a real image, systemd execution, encrypted restore, or model acceptance. Database integration tests have their separate existing isolated-container requirements and must run sequentially.
