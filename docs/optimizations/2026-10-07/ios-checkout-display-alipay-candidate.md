# 2026-10-07 iPhone unified internal candidate

User authorized Alipay integration and one unified iPhone build after checkout/display fixes. Checkpoint: `checkpoint/checkout-display-alipay-before-20261007-v1` (`683d21b3a`). This is not production payment acceptance.

## Changes

- Checkout uses the default address and current cart to fetch authoritative pricing after pending-submission recovery. Products and totals appear without duplicate cart/product/amount confirmation. A single explicit submit keeps the existing idempotency, price/cart version checks and uncertain-result recovery. Blocked quotes cannot submit and expose refresh.
- Display product bodies open details; separate bottom-right 44pt checkboxes select the outfit. Saved design detail still reads its authoritative confirmation; catalog/cart cards open product details without changing the saved cart.
- The lower-left product panel has its own header/close control. Left swipe reveals an explicit remove button. Vertical scrolling is not captured; VoiceOver has a reveal action; reduced motion is respected. Removal clears only the current display selection, never the saved work/favorite/cart. Generation locks these actions.
- Restore the owned iOS Alipay module with SDK 15.8.30 and its reviewed digest, under accepted ADR-0006 only. New fixed candidate `alipay-ios-internal-20261007-v1`, accepted 2026-10-06T17:23:15Z, expires 2026-10-13T17:23:15Z. Historical manifests and deadlines preserved. Production approval remains absent; no real payment/refund performed.

## Validation before build

- Mobile TSX: 1,205 passed (DOM platform boundary; not device evidence).
- Mobile contracts plus Alipay candidate/adapter: 967 passed.
- Build input: 14 passed, including digest, path, lock and candidate negatives.
- TypeScript and `pnpm check:mobile-guardrails`: passed. Exact pnpm 11.9.0 used with dependency status warning mode so it cannot reinstall the shared node_modules. Its workspace-structure warning remains; selected source and lock checked independently.
- Changed-file ESLint: no errors. Existing sceneWorks fast-refresh and useStudioTryOn effect warnings remain; no checks disabled.
- Reviewed layouts against 375pt width, dynamic type (one-column display for large text), minimum hit areas, scroll behavior, reduced motion and Safe Area ownership. iPhone rendering, gestures and wallet behavior require the resulting device build.

## Build and acceptance

One EAS iOS internal-release build only, using existing frozen Ad Hoc credentials and registered device. Upload inputs must match pinned Git source and per-file digest. Prior build 18 retained for rollback. Backend and historical uploaded recovery packages are not changed or rerun.

Cloud build `9e7e3b0b-beab-4823-813a-2912cbb2e643` finished successfully at 2026-10-07T00:01:15.892Z. Version: 0.1.0 (19). Real money acceptance requires a separately specified test order/amount and verified current merchant/refund signing policy.

## Sealed build input and approval

Source commit: 068a443b078d025487ab97cf50bd6977528de0af. The existing after-sales pure TypeScript client family is now collected from the same Git commit; omitted external imports remain rejected. Frozen-lock validation, exact direct dependency versions, main-app CNG introspection, Apple-only Alipay autolinking, and iOS Hermes export passed. All 826 upload files match Git-derived source; the EAS shallow copy matches the sealed manifest.

Automatic approval review rejected source upload/build because explicit consent naming Expo/EAS as the external destination was missing. The user subsequently replied 允许, explicitly approving the named Expo/EAS destination. The pinned launcher uploaded the verified archive and created exactly one job, 9e7e3b0b-beab-4823-813a-2912cbb2e643, version 0.1.0 (19). Its final status is FINISHED; exactly one job was created, with no second job or deadline renewal. Optional fingerprint upload was denied by the existing source guard; verified source upload and job creation succeeded.

## Delivered artifact and remaining acceptance

- Install/build page: https://expo.dev/accounts/ido_pp/projects/ai-personalization-mobile/builds/9e7e3b0b-beab-4823-813a-2912cbb2e643
- IPA: https://expo.dev/artifacts/eas/6jxkAVA3f7vs4Q3apm5I_MVjcLq-dlkFdMVniDZjrg8.ipa
- IPA bytes: 18,048,171. SHA256: `9e22435b9e55a823a1995076911f1be917978f60e9c98afaccccd068b04e4ec1`.
- Static inspection passed for bundle identity, version, staging bindings, owned Alipay module/SDK symbols, separate login/payment schemes, fixed internal-candidate expiry and unchanged existing provision for one registered device. The complete Apple executable signature and device runtime cannot be validated on this Windows host.
- Device installation, actual UI/gesture behavior, Alipay wallet handoff/return, and authoritative paid-order state remain unverified. No payment/refund was performed.
- The initial IPA inspector incorrectly required the after-sales API endpoint merely because client sources were included in build inputs. Source comparison proved `AfterSalesScreen.tsx` is identical to pre-task commit `683d21b3a`, its submit remains disabled, and it does not import that client. Both local and cloud Hermes lack the endpoint and include the existing unavailable messages. The inspector now checks and records that actual boundary; application/source bytes were not changed and no rebuild was created. **After-sales submission is not enabled in this candidate.**
- Existing build 18 and source checkpoint remain available for rollback; historical server packages, backup records, data volumes and server service state were not modified during this build.
