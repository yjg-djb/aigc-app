# Account erasure stage composition

The internal pipeline fixes dependency order: whole-domain and AI eligibility checks first;
legacy/content ownership capture before any external deletion; retained trade evidence before
unused purchase copies, photos and generated/uploaded artifacts; then history, auxiliary rows,
personal workspace rows, public/legacy content and the remaining AI graph. Content/project
ownership therefore remains available until knowledge cleanup finishes.

Every unfinished stage stops later stages and supplies a bounded next-check time. There is no
internal polling/sleep loop. Whole private absence is rechecked before identity work; independent
private/database closure checks must succeed before returning completion. A preflight proof is
consumed once and bound to the exact request/account/token/identity/phase. Mutation during an
await, failure, abort or reuse cannot authorize a later stage.

Twelve protocol tests passed, zero skipped, and strict TypeScript checks passed. The tests use
explicit stage doubles to verify failure/order/cancellation boundaries. They are not real database,
identity-provider, storage or full-account acceptance evidence. The module has no HTTP route,
schema installation, startup registration, permissive coverage fallback or admission switch.

The concrete runtime still must bind the actual repositories, full data-disposition verifier,
all original stores, independent manifests/journal, expiry jobs and restoration barrier. This
composition alone must not be used to enable new consumer deletion requests.
