# Retained order evidence: finite expiry capability

The explicit purchase-erasure extension now includes a separate NOLOGIN/NOINHERIT expiry role.
It has fixed function execution and checksum metadata access, with no direct source or retained
payload DML. The installer still requires the original source catalog and pins its own functions,
role/ACLs, constraints, private columns and the narrowly extended immutable delivery guard.
No migration or worker is registered by importing the module.

Expired copies are claimed in batches of at most three. Every original storage binding is resolved
before native deletion. The existing canonical protected-copy DELETE+HEAD capability performs
the actual object work; the generic cleanup prefix remains protected. A first observed absence
records a DB-clock timestamp and requires a second native absence after five actual minutes.
Expired sources cannot detach under the old "recently verified present" proof. Already confirmed
absence may be reconciled without sending another native deletion.

Formal delivery snapshots are removed only after profile deletion, private purchase sources/jobs
are gone, the original delivery set agrees, the retention deadline passed, and both absence proofs
exist. Shared copies with multiple receipts are handled in bounded 100-row metadata batches under
a private, definer-written pruning flag. Ordinary immutable write behavior remains in force.

Restricted contact payloads are physically deleted after their deadline only for a deleted account,
with unchanged order source evidence, no remaining retained delivery, and no unsettled financial,
fulfillment or after-sale case. Held candidates are filtered before the ten-record batch limit to
avoid starving later eligible accounts. Profile/order/manifest locks use a consistent order.
Money and statutory financial records are outside this cleanup; they are not erased as private drafts.

Native uncertainty is sanitized and retried at a bounded minute interval, with at most three uncertain
attempts before operator attention. Source/legal holds are visible in maintenance status, not quiet
idle success. An expired lease is never evidence that an unrelated writer stopped.

Validation:

- Final retention/expiry suite: 34 tests passed, zero skipped, using real isolated PostgreSQL and
  actual native storage adapters against synthetic transports. This includes five real minutes
  between observations, two formal receipts for one copy, an expired contact archive, future-copy
  refusal, capability denial and a late unsettled fulfillment hold.
- Related existing regression runs: 49 purchase/personal/native-storage tests passed, zero skipped,
  including the ordinary unused-copy real five-minute test; 12 auxiliary/history integration tests
  passed, zero skipped. The final contact-selection/lock-timestamp-only refinement is separately
  covered by the final 34 tests and 48 final fast regressions (one unchanged ordinary-copy
  five-minute test was deliberately excluded from that fast run; its earlier real-time run passed).
- Strict TypeScript checks passed. Synthetic post-erasure profile states in the domain fixture do
  not establish full-account identity/database deletion acceptance.

Production admission remains off. The concrete full worker, all-domain disposition/closure checks,
independent external-object manifest, backup restoration barrier/replay, operator review/requeue,
purpose-limited case handling and scheduler/deployment evidence are still required. This component
does not make indefinite after-sale retention acceptable or establish expiry of all financial data.
