# Phase35 candidate: commerce original operation and credential binding

Status: phase35 is now limited to the credential-binding repair. Its separate real-client baseline is 6 failures / 12 passing controls, and the staged repair passes all18. The broad controller baseline below is retained for phase36, not counted as closed by phase35. Current actual HEAD is phase32 documentation boundary `73236d10b6e958b16b37097bc24e7aecd063801d`; phases33/34 must commit before a phase35 checkpoint. No actual synchronization, UI/native/config/build/deploy work.

## Proven evidence

`commerce-baseline-valid-collection.log/json`: 12 real MobileApiClient + commerce repository + controller cases, **11 behavioral failures / 1 success control**. The earlier `commerce-baseline.log` used an invalid list `item_limit:100`, although the existing contract requires20; retained for transparency and not counted as a valid all-red baseline. No real HTTP provider or user data: fetch is the synthetic transport boundary, actual typed receipt/authority parsing remains enabled.

Confirmed:

- A received write response followed by failed authority GET causes a second POST on retry.
- Unknown original create followed by403/409 loses pending identity, risking a fresh create key.
- A old React owner still committed while the real credential provider already holds B can issue A intent under B credentials. All read/mutation/checkout capabilities share `sessionClient`, which lacks `expectedSessionBinding`. The actual MobileOidcAdapter directly reads current secure credentials; it does not implicitly compare against React state.
- Hidden controller callbacks can issue writes; Suspense cleanup drops the original pending operation.

## Proposed narrow credential repair

Set `expectedSessionBinding: binding` in the shared `sessionClient` options **after** caller fields, retaining the existing callback fence at all transport legs. Do not change global API client, credential SDK, payment/order protocol or UI. Existing legitimate synthetic auth fixtures may need their provider binding aligned with the expected binding. Test exact changed credentials before acquisition and during acquisition, same-binding token refresh, closed callback and response-phase changes.

## Recovery constraints / unresolved design

- Keep exact original command and key. `mutate` returns void here; callsites keep `written` in the original command closure. Capture command functions rather than allowing caller replacement. A returned `mutate` acknowledges a key/status/shape-checked response, not yet every input field.
- Persist acknowledgement and sticky unknown. Acknowledged retry must only GET. Later403/409 does not erase historical uncertainty. First definite denial can retain existing refusal/refresh semantics.
- Do not copy phase33 toggle-conflict release. `assertAddressMutationAuthority` and `assertCartMutationAuthority` use the same code for mismatching receipt fields and later authority differences. Do not infer valid original receipt or advanced state from the error string.
- **Before preserving pending across Suspense, resolve the authority receiver lifetime.** Existing real `useCommerceRead.acceptAuthoritative` closes over its read scope. Suspense destroys that scope; a kept old command can later GET successfully but its old accept callback silently no-ops. Add a real `useCommerceAddresses/useCommerceCart + controller` integration case: lost initial response → hide/reveal → new first GET empty → explicit original retry → final accepted list. Do not merely revive arbitrary old accept callbacks, allowing stale values to overwrite a fresh scope.
- No true unmount/process durable-recovery claims. No automatic writes on focus/resume.

Independent reviewer has confirmed the credential window and identified the acknowledgement/field-verification distinction. Implementation is deliberately pending while phases33/34 finalize and the receiver-lifetime design is reviewed.
