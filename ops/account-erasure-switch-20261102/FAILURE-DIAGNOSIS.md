# Installation failure on 2026-11-02

The operator's screenshot records switch `5b70d963327c` exiting with code 2 and
`mainline-restored-old`, with ordinary admission reopened and public erasure
admission closed. It also records `install-schema-closed`. That progress marker
occurs after the encrypted backup and isolated restore/schema rehearsal, directly
before the production installation. The outer `backup-and-restore-rehearsal`
phase alone must not be interpreted as a failed backup or restore.

The inherited command wrapper discarded stderr and reduced a nonzero exit to
`AI_DEPLOY_COMMAND_FAILED`. The exact production failure is not established.
Do not rerun 06/08, remove the failed journal, widen privileges, change passwords,
or run the installer directly to obtain its error.

`diagnose-failed-install.py` is a single manual observation using the already
uploaded, digest-pinned entry for read-only helpers. It authenticates the stopped
failed unit and recovery record, checks current old API/database bindings, reads
schema/admission metadata, counts fixed error categories in a bounded database
log window, and uses a disposable read-only Node connection probe. The probe uses
the same image, loopback address, postgres role and sealed credential channel as
the failed installer. It creates no schema, roles, jobs or services and starts no
account-erasure worker. Its helper container is removed using the existing
ownership-checked cleanup. Credentials are sent on stdin, not argv/environment or
logs. Raw server logs, errors and business rows are never emitted.

Historical log counts are time-correlated evidence, not proof of causation; log
rotation/truncation or alternate log destinations can leave the cause unknown.
A successful current connection does not prove that installation can succeed.
The output always sets `readyToRetry: false`. A cleanup or validation failure is
reported as incomplete, never as success. The observer does not keep a lock or
turn on the admission gate.

Validation: 7 focused unit tests cover log redaction, negative probe results,
output-shape validation, stdin credential handling and clearing, timeout without
retry, and cleanup failure. Three real PostgreSQL 16 cases cover a valid read-only
connection, SCRAM wrong-password failure (`28P01`, nonzero exit), and an incorrect
database identity; schema remains unchanged and the disposable container is
removed. These are local tests, not confirmation of the production cause or a
successful deployment. Production results are pending the user's manual run.

The installed schema, if any, must be established by the observation. The recovery
message intentionally allows additive schema to remain. No API source or mobile
code is changed by this diagnostic delivery.
