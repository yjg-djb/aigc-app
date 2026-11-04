# Full observed database shape check

Source: user-supplied `account-erasure-catalog-20261101T131825Z.json`, SHA-256
`a23c4d40bfd1359e275ca5e2ae8e909ba7de4177c3238eb104e7cd3a0c88f1f2`.
It contains metadata for 222 relations and zero business rows.

The committed shape manifest pins every relation kind and the ordered column position, name,
type, nullability and default-expression digest. Unknown relations/fields/types/defaults and
missing relations are rejected. Candidate private tables and the two material-storage provenance
tables have an explicit allow-list; their own module checks remain mandatory. A prefix match
does not allow arbitrary new private archives.

Validation: ten shape-contract unit tests passed with zero skipped; strict TypeScript passed.
The real PostgreSQL metadata query also passed against a 222-relation isolated structural
fixture, and rejected an unknown relation and an unknown profile field inside rolled-back
transactions. Nine missing operational relations were installed with their real source modules;
the observed three-column agent migration ledger was modeled from metadata only because its
original deployment DDL was not located. That ledger fixture establishes shape-query behavior,
not business deletion/source ownership or production deployment provenance.

Shape is not deletion coverage. This module intentionally does not claim trigger/policy/function
integrity, legal retention eligibility, source ownership, writer quiescence, external-object
absence or total account completion. Those must be established by the assembled data-domain
verifiers before irreversible work and checked again before final account completion.
