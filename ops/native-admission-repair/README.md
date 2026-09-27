# Native admission API repair rollout

Deploy the host-built API image for application source
`7fe4a77f5535d1bf018301d8f11d2cbf49194e34` while retaining the confirmed Agent
image from `8b4cbee5a2d26c857f93b6a7360f417f3f8f3a0d`.
The API image digest comes from the user's 2026-09-27 successful offline build
receipt (`codex-clipboard-7e9492a7-9517-4f97-a218-116312b891dd.png`). The controller
rechecks actual image content proof, base layers, configuration and existing
container mounts on the host; the screenshot alone does not authorize a mismatch.

Parent: `/srv/ido-mobile-candidate-v1/creation-display-20260927-v1`.
Successor: `/srv/ido-mobile-candidate-v1/native-admission-20260927-v1`.
The parent manifest and runtime template are pinned to the previously confirmed
live deployment. Derivation changes only the API image and runtime-bound paths;
release launchers and web assets remain byte-identical. The old deployment
metadata is retained, with a separate `nativeAdmissionRepair` record.

`prepare.py` seals committed derive/controller/switch/check modules into one
uploadable Python controller. It does not build images or contact a server.
The controller exposes the existing `stage`, `check`, `apply <scope digest>` and
`cleanup <scope digest>` commands, and retains `creation-display-*` status names.
A fresh operation directory prevents reuse of the earlier deployment's journal.
API and Agent verification each require their own exact source commit.

The reused switch closes admission, checks jobs, pending intents and payment
operations for idleness, then starts the new service once. Service, web, login
theme, schema and admission health are verified before reopening. Failure allows
one bounded old-runtime recovery; recovery failure leaves admission closed and
services stopped. It neither migrates nor restores the database and never calls
an image provider. No installation-package build is part of this operation.

Checkpoint: `checkpoint/native-admission-rollout-before-20260927-915dd4cbe`.
Rollback during the operation uses the captured old runtime and unit/drop-in
bytes, preserving volumes, schemas, images, receipts and earlier operation
records. Do not remove a journal or repeat `apply` to bypass a start claim.
Git rollback restores source only. Native-device acceptance remains required.

Validation on 2026-09-27: 26 tests passed across the reused lifecycle suite and
new API-only derivation/provenance suite. The new 90-file runtime passed the
actual public release-input validator as UID 1000 in an isolated Linux container
with disposable `/srv` tmpfs, no network and no host Docker socket. Ruff and diff
checks passed. This is not evidence that the live service has switched yet.
