# Phase30 proposed nonvisual scope

The actual publishing screen calls both hooks. Profile sharing cards consume the same publication list. These fixes protect current public-publication reads and explicit mutations; they do not connect private AI assets to the public publication pipeline.

## Reproduced impact

- `useOwnedContentPublications.ts:41,77,112`: a string scope may match a later A visit. Old retry/page callbacks issue GETs; old authority callbacks can restore published version 2 over deleted version 3. An old-account acceptance also increments the shared authority revision before ownership validation and breaks the current account's pagination.
- `useOwnedContentMutationController.ts:99-106,174`: after an unknown write, another operation or reset can replace/discard the exact pending command/key. A retained input object may be mutated by its caller; retry then writes another resource under the original key.
- `useOwnedContentMutationController.ts:110-114,144,166`: response follow-up reads and finalization are not owned by a committed lease. Stale callbacks can initiate writes after account replacement; a late ABA/unmounted valid receipt still causes GET. A pending old account also blocks the next account's command.
- `useOwnedContentMutationController.ts:110,130`: a verified receipt is not retained, so authority-read failure retries DELETE instead of only GET. A rejection after an earlier unknown write can clear the pending key, despite not proving the earlier request never happened.

## Smallest implementation boundary

Own only the two hooks and the two new targeted test files. Keep component JSX, styles, public hook return shape, repository interface, decoder and receipt/authority proof rules unchanged.

1. List hook: use a committed lifetime object, not a reusable string, to own first-page reads, retry, pagination tickets, finally and authority acceptance. Invalidate leases in commit cleanup; render must not alter refs or make requests. Reject regressive or contradictory same-version authority, and only increment the current lifetime's authority revision after accepting a valid update. Preserve the 100-item cap and cursor continuity rules.
2. Mutation hook: use a local committed account owner and a screen-bound typed client. Send every write/read with the owner's expected session binding and an assertion of that owner. Captured callbacks may operate only their current active owner; check before every request and after every await. Do not use a module-global repository to bridge write and authority requests.
3. Capture an immutable copy of each admitted command. Hold the original key, exact command and optional validated receipt until authoritative resolution. While uncertain, new commands and dismiss/reset cannot replace it. Before a validated receipt, explicit retry uses the same key and same payload; after a validated receipt, explicit retry performs GET only. Focus return must not automatically write.
4. Preserve same-account pending intent across focus/background pauses without reactivating old visibility callbacks. Account replacement must discard the old owner's ability to read/write or affect new state. Each in-flight ticket owns its finally; an old catch/finally cannot release or clear current work.
5. A definite first rejection may retain the existing refusal/refresh behavior. Once a prior request was unknown, a later 403/409 must not be treated as proof that the old operation never happened. Keep recovery possible through the existing retry/sign-in presentation; do not add controls or weaken authority checks.

## Additional implementation validation

Beyond the current 17 baseline cases: same-frame double invocation, current-account successful draft/publish/withdraw, first definitive rejection, malformed/cross-key receipt, newer authority, receipt GET failure, pause/foreground without replay, StrictMode first-setup callbacks, Suspense uncommitted account changes, older pagination finally and empty/error retry. Real gate/client transport counts and original keys must be asserted. Keep the raw baseline, and record final strict/noUnchecked test typecheck, mobile typecheck and target lint separately from root's whole-suite checks.

No phase30 production implementation or actual-tree test synchronization is authorized until root finishes phase29 and starts phase30.
