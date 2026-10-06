# Purchase timing fix and image preparation, 2026-10-06

## Confirmed server recovery

The user supplied the final output of `ido-purchase-source-return-22c825fac7ab.service`: exit 0, inactive/dead, stage complete after 103 seconds, `purchase-update-aborted-original-service-restored`, admission opened. Original health passed; backups, records and volumes were preserved. Purchase remains uninstalled and payment/business flows untested. This supersedes the pending recovery status in the earlier handoff. No desktop connection to the server was used.

## Reproduced defects and fix

Commit `add2a6e694897e3b58faac7ae4daf9ad13b0dcb1` fixes two bounded-wait problems. The supervisor previously attached the worker before a full host guard, consuming the worker's 10-second private-input deadline. It now performs the guard before attaching, verifies the worker is still created, and sends private input immediately after attaching. The private-input deadline remains 10 seconds.

The maintenance channel's 10-second reply deadline independently failed when a host inspection took 11 seconds. Replies now have a finite 120-second default and maximum. Overall worker protocol I/O is bounded at 900 seconds; the original 1800-second maintenance window and full guards remain enforced without renewal. Exact live failure causation remains unproven because that worker discarded stderr; both defects were independently reproduced locally.

Verification completed:

- Real Node/PostgreSQL slow-host tests: 2 passed, including two deliberate 11-second delays, installed target readback, completed journal, and refusal before launch on lost authority.
- Existing real container lifecycle test: 1 passed, exercising failure/recovery scenarios including connection loss, timeout and uncertain commit.
- Linux worker/readback/source-return/stop fixtures: 40 passed.
- Node private-input/channel tests: 19 passed, 3 optional Python-pipe modes skipped. These ran in the existing offline dependency-containing image; direct Windows execution lacked pg.
- Exact exported payload verified offline: 536 server files and 12 maintenance files; only purchase-worker.py and purchase-channel.ts differ from the original delivery. Tampered context is rejected; launch script passes bash syntax checking.

These are local checks, not live deployment or device/payment acceptance.

## Image-only delivery

Exporter commit: `a5791c1e435b88f11516550517d3f0961e350d0c`.
Nominal workspace artifact folder: `.tmp/purchase-timing-image-20261006/v1`.

- `purchase-timing-image-inputs.tar.gz`: 941747 bytes; SHA256 `666e4908f3640b542f64d420400bc9e807efcccfc9b2778d3dd060da42554d7a`.
- Input SHA256: `a94a1191715c936a3b5833be5e1767c731d0c957b20cb8a3466e6c930e4b4f1d`.
- Source manifest SHA256: `53f3a0a0380fa1d1cef431f1408020279a870cc84ac975a59963a305eddc44c3`.
- Image manifest SHA256: `348f97e6301d686511abb7f90cae0ccaf59ade13a88c92c5678712b3da9345b0`.
- Upload archive to `/home/ecs-user/`; run `准备修复版服务端镜像.txt` once on ido-staging-app-01.
- Detached unit: `ido-purchase-timing-image-a5791c1e435b.service`.
- Receipt: `/var/tmp/ido-purchase-timing-image-a5791c1e435b/purchase-image-receipt.json`; same directory contains progress.log.
- `查看镜像准备进度.txt` is read-only and repeatable.

This delivery only prepares/verifies a server image, without stopping/switching service, changing databases or building an APP package. No new image has yet been built or executed on the server. Keep the original recovered service running while awaiting final image JSON and receipt digest.

## Required continuation

Use the returned image ID and receipt to explicitly derive updated runtime manifests and execution pins. Historical runtime/execution exporters still freeze the original maintenance files and old image; do not run them unchanged or silently replace their historical pins. Current failed-source-return records must be archived as a verified completed recovery before a new attempt; the older unstarted-return archiver is insufficient. Only then proceed with purchase installation, service health and authoritative order/payment verification. No APP/native build or real payment was authorized by this image-only step.
