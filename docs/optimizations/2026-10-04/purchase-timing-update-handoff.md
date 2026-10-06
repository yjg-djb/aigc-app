# Timing image confirmed and matched purchase update

## User observation, 2026-10-06

Screenshots `codex-clipboard-b3ecdab0-2a0f-464e-abc5-07d4103ca549.png` and `codex-clipboard-1c23f4e7-46d3-4669-be89-53f1b21feefc.png` show the image job completed with exit 0, inactive/dead, `purchase-image-built-not-deployed`, one server image and zero mobile builds. Source verification covers 536 API files and 12 maintenance files. No service switch or database writes occurred in that job. Receipt reconstructed from the reported fields matches the reported SHA256 exactly; this is user evidence, not independent desktop access to the host.

- Image: `sha256:99fd3afdf5fe15a91d35dd9fe2a25240a9161d60a1c4aa3cb86e53561d73d6a7`.
- Receipt SHA256: `87b5c683f451fb7386be7853a291d8a6d470448ca6afd101608c4cc4e024a3c9`.
- Receipt path: `/var/tmp/ido-purchase-timing-image-a5791c1e435b/purchase-image-receipt.json`.
- Image source commit remains `a5791c1e435b88f11516550517d3f0961e350d0c`.

## One-update delivery

Checkpoint `checkpoint/purchase-timing-image-confirmed-20261006` points to `3f572b1b21dddd6c0fce48e810be5e6e1fbb562d`.
Controller/exporter commit: `445190aa908d152c25d95e5fdf4ed670ad1ce550`.
Local delivery: nominal workspace `.tmp/purchase-timing-update/v1`.

- `purchase-timing-update.tar.gz`: 3588688 bytes; SHA256 `457c12b049b8b72848fed71b8472788a4a695f3077159e6d35c5b2972e369db9`.
- Runner SHA256: `5389d2863ac7ea0f29da52dbcbdf2c9504e0c9b1bd2c1eca72d13ecf6e03a7f8`.
- New runtime directory: `/srv/ido-mobile-candidate-v1/purchase-timing-20261006-v1`.
- Runtime manifest: `53f8afbdb84a2102a0a58e40b29608f72afe8310196fc6c88663256a6f25f49c`.
- Runtime template: `58fe7f563bc160ec9025b9b9a1b8f0cd3aa3adc89513d5414338632d3e0da8c7`.
- Background unit: `ido-purchase-timing-update-445190aa908d.service`.
- Log: `/var/tmp/ido-purchase-timing-update-445190aa908d/progress.log`.

Upload only the tar.gz to `/home/ecs-user/`, keeping the existing purchase-next.py.gz and purchase-retry.py.gz. Execute `后台执行修复版购买更新.txt` once. `查看更新进度.txt` is repeatable and read-only. Do not delete the launch directory or rerun older installation commands to force a retry.

Before stopping service, the entry authenticates the server receipt, independently derives every new public runtime file, verifies the image metadata, stages files and rechecks bytes/ownership. The management web content is unchanged; its manifest is rebound to the new composite source. Host worker and mounted maintenance files contain the same timing fix as the confirmed image. Historical source/runtime/image pins stay unchanged on disk and in the repository; explicit literal substitutions are made only in the new exported controller.

The completed failed-source recovery is verified with its original dependencies and original maintenance lock. All 22 original records, including dispatch and both failed-source recovery records, are archived byte-for-byte to `completed-purchase-attempts/returned-source-20261006-v1`. Unknown records, incomplete recovery, changed bytes or unhealthy original service refuse. Partial archive movement can be observed and completed against the same manifest. This does not alter progress revision or renew an old stop window.

After releasing the archive context, exactly one new apply opens a fresh attempt through the existing controller: preflight, drain/stop, encrypted backup and restore verification, schema install, authoritative readback, release, switch, health/schema checks and admission. Only already reviewed never-started recovery is attempted on failure; dispatch or uncertain installation blocks that fallback and preserves evidence. No automatic installation retry, database restore, mobile build, UI change, price edit or payment initiation is included.

## Verification

13 Linux fixture tests passed: failed-source archive (5), existing one-update entry/fresh recovery (8). They verify full-record preservation, partial rename recovery, changed/duplicate/unknown records, missing source proof, unhealthy service and reappeared worker refusal; only one installation invocation occurs and dispatched work is not treated as never started. Host/Docker/health facts in these tests are explicit fixtures.

Final exported artifact audited in a disposable offline Linux container: archive/runner digests and command compilation; both old and new actual controller dependency imports; all 90 runtime files independently derived and staged; changed receipt, payload file, image configuration and staged destination rejected; unchanged original files and closed new gate; repeated staging does not rewrite files; exact image bindings survive the post-failure recovery loader. Docker image metadata was synthetic in this artifact audit; no live deployment or payment acceptance is claimed. Previous real Node/PostgreSQL timing and lifecycle regressions are recorded in purchase-timing-fix-handoff.md.

Next dependency: user final execution JSON. Installation success is not end-to-end purchase/payment evidence. Continue with authoritative business-flow checks after service health passes. APP build 18 lacks the Alipay native SDK; any later native package build still requires its own explicit user approval and SDK admission evidence. No build is authorized by this server update.
