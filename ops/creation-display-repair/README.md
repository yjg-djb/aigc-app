# Creation/display service repair

This controller deploys the host-verified application source
`8b4cbee5a2d26c857f93b6a7360f417f3f8f3a0d`. It does not build an image or a mobile
package. Image IDs come from the user's successful offline build receipts.

The parent is `/srv/ido-mobile-candidate-v1/designer-flow-20260924-v1` and the
successor is `/srv/ido-mobile-candidate-v1/creation-display-20260927-v1`.
`derive.py` pins the parent manifest, both old and new images, schema checksum,
and unchanged release launchers. `prepare.py` seals committed tools into one
uploadable controller and records the tool commit and artifact digest.

The controller stages immutable files, checks the actual runtime input validator,
closes admission, checks existing jobs and pending generation intents, and permits
one new service start. It verifies service/web/theme/schema health before opening
admission. A failed switch permits one old-runtime recovery; if recovery also
fails it leaves admission closed and stops services. It preserves existing schemas,
volumes, credentials, images, receipts and historical operation records. Git alone
does not restore these resources.

Pre-deployment checkpoint: `checkpoint/creation-display-rollout-before-20260927-8defe17d7`.
Rollback uses the recorded parent runtime and original unit/drop-in bytes. Do not
delete an operation directory or repeat `apply` to bypass a completed start claim.

Validation on 2026-09-27:

- 16 unit tests passed inside the existing Python 3.12 Linux image with network
  disabled, a read-only repository mount, and no host Docker socket.
- The derived 90-file runtime passed its actual `verify_release_inputs` validator
  as UID 1000 inside an isolated Linux container with a disposable `/srv` tmpfs.
- Ruff passed for this directory.

These checks do not establish live startup, image generation, billing correctness,
or native App acceptance. The live switch result and subsequent App tests remain
required. The isolated rehearsal verifies public inputs without reading credentials
or executing Docker actions through the release runtime.
