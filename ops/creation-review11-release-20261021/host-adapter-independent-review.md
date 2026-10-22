# R11 maintenance observation / containment independent review

Reviewed the local library components `maintenance-observation-transport.py` and
`review11-database-containment.py`. No remaining blocking finding was identified
within this component scope after the fixes below. This review is not a live
writer barrier, server acceptance, or authorization to roll out.

## Findings resolved

- Observation construction now closes callback errors and interrupts with a
  fixed refusal code. Raw exception text is not copied into the result.
- The verified maintenance handle must come from the same boundary used to
  bind the observation. Its running lifecycle and execution, scope, template,
  and launcher pins are rechecked before and after work.
- The exact authenticated read-only SQL digest and psql target/arguments are
  frozen at construction and checked immediately before dispatch. Changing the
  public SQL field to a different SELECT or a write statement produces zero
  query dispatches.
- The source binding has a frozen canonical digest. Mutating both the expected
  source dictionary and the supplied handle does not rebase the observation.
- Containment callback and command boundaries close `KeyboardInterrupt` and
  `SystemExit` as fixed refusals. The Docker pipe reader performs its process
  cleanup before an interrupt becomes the public refusal.

## Evidence and scope

`test_host_adapter_independent_review.py` passed all 9 test methods. The generated
`local-host-adapter-independent-review.json` records the exact component and test
file hashes and the complete test output. In addition to the failure cases above,
the independent checks reject raw fields and boolean row counts in worker
reports, reject later producer changes, and verify that release observation does
not remove containers or repeat commands after callback failures.

The tests load the actual pinned v4 package and execute its SQL construction,
database identity/ledger/catalog validators, projection validation, and checked
report boundary. Docker responses, filesystem snapshot callbacks, lease guards,
and worker I/O are simulated. No SQL was executed against a real database and no
Docker command or server connection was made by these independent tests. The
parent task's separate real local Docker evidence is not claimed by this report.

The retained scope is the six-table added-process compatibility check plus its
existing database identity, ledger, necessary catalogs, activity, and payment
observation. `fullDatabaseIntegrityAudited`, `referenceIntegrityVerified`, and
`sharedDtoCompatibilityVerified` remaining false are not new release blockers.

## Integration obligations

These libraries validate their inputs and observed metadata; they do not prove
that arbitrary caller callbacks or dataclass construction are authorized. The
production controller still must join the fixed source loader, the existing
deployment-wide lock, the R11 persistent journal and one-use claims, live
lease/window checks, and actual entry/runtime/timer stop confirmation. Maintenance
container IDs must originate from that controller's durable creation records;
matching labels alone are not sufficient ownership evidence.

The complete stop-and-backup path must collect a fresh v4 observation only after
the stopped-runtime state is committed and maintenance ownership is verified,
then bind that result to the same execution, claim, window, database identity,
and request nonce. It also needs encrypted backup, isolated restore verification,
source-before/restored/source-after fingerprint agreement, cleanup verification,
and explicit return of the database volumes. A failure or uncertain outcome
after stopping must retain recovery-required state without automatic business
restart or database restore. These components have no server entry point and do
not establish that the composed production controller is complete.

`rolloutReady` remains false.
