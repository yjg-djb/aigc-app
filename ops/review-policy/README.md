# Review policy delivery

This directory prepares a paused 3→4 transition. It does not build images, obtain credentials, discover a host, or invoke a model during preparation. UI assets and mobile code are outside its scope.

## Offline source delivery

Commit reviewed changes, then run `python -B ops/review-policy/prepare.py` from the repository. It reads committed Git blobs, validates the pinned historical native-admission parent, and exclusively creates `.tmp/review-policy-delivery-<commit12>/` with:

- `loader.py`: standalone standard-library bootstrap; independently verify its receipt hash before loading.
- `tools.json`: exact allowlist of 16 committed modules/SQL sources, including the bootstrap itself; the SHA-256 of these complete bytes is `host.tools_sha256`.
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

The loader currently supports only the pinned forward 3→4 delivery. A 4→3 recovery needs a separately reviewed runtime binding, fresh current paused snapshot and new event/plan. Do not use a historical snapshot, legacy image-only rollback, or whole-database restoration. This reverse host delivery and real Linux rehearsal remain release prerequisites.

## Local verification

Run `python -I -B -m unittest discover -s ops/review-policy -p test_delivery.py -v` and similarly `test_loader.py`, `test_switch.py`, `test_lifecycle.py`, `test_drain.py`, `test_snapshot.py`. Delivery tests use synthetic images; lifecycle tests simulate host effects. Neither proves a real image, systemd execution, encrypted restore, or model acceptance. Database integration tests have their separate existing isolated-container requirements and must run sequentially.
