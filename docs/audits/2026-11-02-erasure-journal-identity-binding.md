# Independent erasure journal: encrypted restoration identity

The independent Linux journal now binds each acceptance to the exact issuer and subject.
AES-256-GCM uses a domain-separated key derived from the provisioned 32-byte journal key,
a random 96-bit nonce, and source/request/account identifiers as associated data. The existing
HMAC protects the full record. Issuer and subject are not stored in plaintext or logged.

This enables exact identity replay when a database backup predates a profile. Reusing the
request with another subject, moving ciphertext to another request/account, old unbound
acceptance formats, damaged signatures, unsafe filesystem paths and permissions fail closed.
No historical unbound journal has been deployed by this work; no silent migration is provided.
Completed records retain the existing finite maximum-backup-window expiry. Unfinished records
remain accepted work requiring resolution. Final completion is still sealed only after the DB
tombstone commits, and seal failure does not mark the completed DB account failed.

Validation: 12 real Linux filesystem tests passed with zero skipped, 27 existing workflow and
identity tests passed with zero skipped, and strict TypeScript checks passed. The Linux test
container had no network and was removed automatically. No production state was changed.

The journal is a replay input, never permission to reopen a restored database. The actual restore
barrier, external object-manifest replay and end-to-end restoration acceptance are separately
required; this change alone does not establish those conditions.
