# Creation API and minimal display repair: fixed build and rollout

The image build delivery follows two 2026-10-01 read-only receipts. Its archive
only builds API/Agent images. The separate rollout controller described below
installs the additive schema and switches the runtime; neither builds mobile
packages or calls a model.

- API parent: `sha256:4bd765730726335c4ee44470c0d8b41908b0582b1ddeb11083722fe493e7f5fe`, source `7fe4a77f5535d1bf018301d8f11d2cbf49194e34`.
- API successor source: `fc06ed76c98b7c72bf79a0f83b9e37302a7f4a10`; 26 server files and the explicit workspace schema operator (27 total).
- Agent parent: `sha256:b7e3546f5391b9d898716d329771911dfd0e5f8fb7ca3b8a86cef12aff3e3626`, source `8b4cbee5a2d26c857f93b6a7360f417f3f8f3a0d`.
- Agent successor source: `10905c01259115560bdbbef504c2ee669dee1717`; only `app/agents/presentation.py`. Preserve legacy policy, dependencies and other Agent code.

`prepare-delivery.py` reads committed source blobs and SHA-pinned historical
source manifests. It retains all unchanged inventory entries, updates the
changed source digests, and preserves the original inventory verifier. The API
verifier additionally validates the new schema operator bytes/imports/checksum.
The operator remains under `/app/ops/designer-workspace/` with correct relative
imports; it is not run during image building or verification.

The sealed upload consists of one tar archive and one Python launcher. The
launcher verifies the archive before extracting only bounded ordinary files
into a new root-owned `/srv/ido-mobile-candidate-v1/workspace-images-20261001-v1`
directory. Existing directories are refused, not deleted or overwritten.
The builder checks the live parent images, verifies the full parent inventory
in network-isolated read-only containers, and builds from those cached image IDs
with `--network=none --pull=false`. It verifies inherited layers, runtime config,
source commit and the full successor inventories (API 522, Agent 143). It retains
per-role logs, image IDs and receipts. Failure never reports deployment success;
do not remove these files to force a retry.

Local validation: 12 offline boundary tests; historical full-source rehearsal
(API 522 + Agent 143) and imports passed with existing local dependencies.
The rehearsal changes only the temporary verifier's absolute root literal;
it is not a server Docker-image verification or a model/device acceptance test.

The user has returned successful host-built image receipts (API 522, Agent 143).
The separate rollout controller will: derive the successor from
the observed `native-admission-20260927-v1` runtime, verify actual DB identity
(system identifier `7683155203019587622`, OID `16384`, fixed candidate DB), close
admission and recheck idleness, take/validate an immutable DB backup, explicitly
install the additive workspace schema, and perform a bounded service switch.
Recovery must use the captured current runtime and the two parent image IDs
above; retain the additive schema and new records on service rollback. Never
substitute a Git checkout for database/runtime recovery. No switch controller
or database-write command is included in this build-only archive.

The 2026-10-01 idle counts are a snapshot, not a cutover lock. Workspace schema
was absent. Mountain T-shirt real-display acceptance remains open.

## Workspace switch controller (2026-10-01)

The fixed new images are recorded in `derive-runtime.py` and the screenshot
receipt under `docs/optimizations/2026-10-01/`. The controller derives all 90
files from the exact protected parent runtime; only runtime-bound paths and the
two image references change. API/Agent startup and web assets retain their bytes.
Stage re-verifies the full image inventories, source commits, layer/config
inheritance and API workspace operator. It does not open admission or install DDL.

`rollout-switch.py` composes the sealed designer-flow lifecycle. It closes
admission and checks nine active-work counts, captures an immutable pg_dump and
validates its catalog, rechecks idleness, installs the fixed transaction, then
switches systemd/runtime references. Schema identity includes DB name, cluster
system identifier, OID, historical migration head and generation-schema checksum.
Before reopening the new runtime, it reads the actual API's anonymous recommended
templates over container loopback, without model dispatch, and checks bounded
JSON, cache policy and a nonempty result. Existing TLS/web/login readiness also
applies. The stage/check/apply scope binds all image IDs and the new schema.

Failure before service stop reopens the healthy old runtime; failure afterward
allows one old-runtime start. Recovery failure leaves admission closed and
stops the managed units. There is no automatic database restore, drop-schema,
volume deletion, or repeated start. A successful additive schema is retained
on service rollback. Preserve receipts and inspect failures before retrying.

Local tests cover lifecycle failures and binding changes. The PostgreSQL
rehearsal applies all real prerequisite migrations and generation schema, then
runs the exported SQL through real psql. Exact production identity is refused
locally; only the two identity literals are replaced in memory for the disposable
fixture. pg_dump is restored into a separate fixture database and checked, not
merely listed. This is local restore evidence, not a restore of the live backup.
The 90-file release is checked by the actual Linux release-input validator under
UID 1000, no network and no host Docker socket. Live cutover and device acceptance
still depend on subsequent server/user receipts. No installation package build.
