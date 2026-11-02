# Account erasure: install schema and switch API with admission closed

This is the next step after the observed `07ff59bc4c77` image build. It installs the additive erasure schema and selects the already-built API image. It does not delete an account, start an erasure worker, publish legal pages, change payment configuration, or build a mobile binary.

## Fixed inputs

- API source: `c4cc1b176faaa4e981a14fd0e4e09d2ab2fa7e64`.
- Built image: `sha256:fe21d4b1bfc3b976490884489206ed468a0da2642cea936e52828914b98e0744`.
- Current API image: `sha256:4cc7ca22631edc7346cebe6213fcaeaa435e5e14bb421f1606b2fe2a803942fe`.
- Existing runtime: `creation-review20-20261030-v1`.
- New runtime: `account-erasure-20261102-v1`.
- The reported image receipt is input evidence. Server preflight must verify the actual receipt and immutable image again before any service change.

## Execution

`prepare.py <full-commit> <review20-runtime-tree> <output-directory>` exports committed Git blobs and the pinned runtime libraries. It refuses server-source drift from the built image. It produces one `.py.gz` upload and commands 06–09.

1. Upload the `.py.gz` without extracting it. Execute 06 once. Use 07 to inspect its result.
2. Continue only when the unit has completed with exit code 0 and the final log status is `account-erasure-preflight-passed`.
3. Execute 08 once, then inspect with 09. `account-erasure-service-live-closed` means the API switch completed and ordinary business admission reopened, while account-erasure admission remains closed.
4. A `launched` result is only a launch acknowledgement. An empty or incomplete log is not success. If a step fails, preserve its log and journal; do not replay the launch command or reset its claims.

During 08 the controller closes business admission and checks idle work. It makes an encrypted backup, restores an isolated database copy, preserves roles, memberships, ownership and grants, and tries the schema installation on that copy before changing the live database. The live installation is a single transaction. It must leave existing business rows unchanged, add exactly 46 erasure-related tables, create no new login or deletion job, and leave admission closed. The existing runtime credential is decrypted through the existing host channel; only the database credential is sent to the constrained installer over stdin. Credential material is not printed or written to a new file.

## Failure and rollback

- A preflight failure does not close business admission or switch the API.
- A database installation failure rolls back its transaction.
- A failure after installation attempts to select and start the previous API once. Already committed additive tables remain. The controller does not automatically restore or overwrite the database.
- If previous-service recovery or closed erasure admission cannot be verified, business admission remains closed and the result explicitly requests recovery. Do not claim that an old-service restart proves recovery without the controller's checks.
- Preserve the encrypted backup, its systemd credential, action journals, current and previous runtime trees, and both images. Do not run Docker prune while this rollout is being completed.

## Validation performed locally

See `validation.json` for exact source digests and test evidence. The validation consists of 56 Linux switch/installer tests, 3 PostgreSQL transaction/install tests, and one real PostgreSQL dump/restore/install integration test using synthetic data across 222 relations. Tests cover rollback, disabled admission, repeat-install refusal, image/configuration drift, credential framing, original business-row preservation, role membership/ownership/effective ACL preservation, SCRAM authentication and matching fingerprints after installation on the restored and source fixtures.

The switch suite runs in a local Linux container with external networking disabled and without the host Docker socket. Database integration runs only in disposable local PostgreSQL 16 containers; all such containers were removed after testing. No production database was used. The actual server's systemd-encrypted credential, backup storage and running service bindings still require server preflight and deployment evidence. Local test success does not establish that the remote installation has happened.

## Still separate work

This step deliberately keeps account deletion unavailable. Worker credentials, actual current and historical storage coverage, backup-retention handling, end-to-end deletion acceptance on an authorized test account, and final public-admission checks remain separate. Legal publication is also separate; the user's reserved material-training decision must not be presented as resolved. No mobile release is produced here.
