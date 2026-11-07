# Unified release image handoff — 2026-11-07

The operator's read-only inventory confirms review32: API `66515b6d…`, engine `78161170…`, schema `0138_designer_order_intents`, system identifier `7683155203019587622`. The new display/message/experience schemas are absent. The image step deliberately does not migrate or switch the live service.

Source commit: `e6a90734c394ceb3b66236c9c619289207a2ab6d`. This includes the approved changes through the explicit 0148 display host assembly, plus the earlier video audit repair. No package dependency changes are present relative to the installed API or engine bases.

`prepare-images.mjs` reads committed Git blobs and the sealed prior erasure image archive. It produces an API overlay (42 changed and 72 new server files, exact inventory of 679 server files), three shared/maintenance files, and 19 engine files. The existing API regression verifier, authentication checks and full HTTP bootstrap remain active. The engine verifier retains the earlier creation/composition checks and adds wearable/local jewelry views, conflicts, vehicle catalog films and capability checks.

The runner inherits the reviewed review12 builder: exact running container identities and runtime inventory; offline verification of both parent images; parent layer and runtime config preservation; network-disabled builds and offline smoke containers; a root-owned receipt written only after both images pass. No registry pull, service restart, database connection, model invocation, web deployment or mobile build occurs in this step. The archive launcher rejects changed bytes, paths, links, duplicates and unexpected members before starting one systemd job.

Validation on 2026-11-07:

- Server TypeScript passes.
- 32 isolated PostgreSQL tests pass, including 0138 → 0148 migration, exact digest checks, old/new host rejection, account erasure and actual wearable/vehicle resource assembly.
- 41 focused display engine tests pass, with no paid model calls.
- 15 Linux upload/builder tests pass, including actual archive extraction, corrupt/missing/extra/symlink files, preserved runtime settings, changed-server refusal and receipt sequencing.
- API source verification and complete HTTP startup pass locally on Windows and in an offline Linux container. The Linux rehearsal uses the cached `5be3b16d…` dependency image; it is not evidence that the server's exact `66515b6d…` parent has built successfully. That check runs on the server.
- Engine source/module verification and existing creation regressions pass in an offline Linux container. Server parent-image verification remains part of the upload runner.

To export: `node ops/unified-release-20261107/prepare-images.mjs SOURCE_COMMIT OUTPUT_DIRECTORY NEW_REHEARSAL_DIRECTORY`. The source is read from Git, not uncommitted working files. The exact upload digest is recorded in `image-handoff.json`; the user uploads the archive and executes `01启动镜像构建.txt`, then `02查看构建结果.txt`.

Next stage uses the successful root-owned image receipt to pin the service switch. It must include the 0148 migration plus message and AI policy/runtime extensions, preserve the installed login/crowdfunding/creation side schemas, prove backups/restores, grant exact erasure execution to the actual application role, and update the pinned deployment contract and host profiles. Because 0138 hosts reject 0148, an image-only rollback to review32 after migration is invalid. Do not reuse the review32 switch unchanged. Initial policy activation and mobile compatibility must be coordinated; the old client decoder does not accept the new delivered-failure billing field. New mobile package jobs require the user's individual build approval under AGENTS.md.
