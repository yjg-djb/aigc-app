# iPhone UI verification build — 2026-10-07 v2

## Authorization and source

The user explicitly requested: “现在构建一次最新的苹果安装包给我去真机验证”. This authorizes one additional iOS internal build for the latest UI changes, using the existing Expo/EAS account ido_pp and project ai-personalization-mobile (e7b675bc-a14b-4ff1-9f91-4cfaf08562d3). The preceding build 19 approval remains consumed. This authorization does not include another/retried cloud job, Android, App Store publication, or real-money operations.

- Source commit: `5bc5a263757b491ec058e03b384a6d0d2fa4373b`.
- Code commit: `4c490e86966d59d86060788972ac9b30c1dbb45a`.
- Checkpoint: `checkpoint/ios-device-before-20261007-v2`.
- Source ZIP SHA256: `321dd2a523ba3dacb058ec6d58907a6384ed5d3cfe73fde73ac7c07e0c9c6fed`; 11,203,670 bytes, 846 files, 14,205,212 source bytes.
- New launcher: `scripts/eas-ios-device-build-20261007-v2.cjs`. Existing launchers and receipts remain unchanged. The existing guard writes a durable attempt before job creation and refuses a second job.

This request also authorizes carrying the unchanged ADR-0006 internal candidate into this one additional UI verification build. No new native SDK, dependency, Expo configuration, candidate ID, approval status or expiry is introduced. The candidate remains iOS/internal/staging only, productionEligible=false, with the fixed expiry 2026-10-13T17:23:15Z. This is an additional build authorization, not renewal of SDK admission or production acceptance.

## Included UI changes and device checklist

1. Display: remove the swipe hint; place the shared animated generation check at the top right and drafts at the lower right. Verify generated outfits are saved and restored from draft history.
2. Product details: consistent share icon; icon-only favorite before share; cleaner price/name/spec/service layout and footer. Remove duplicate and experience-product explanatory copy.
3. Cart: one combined product list; tighter image/name/spec/price/quantity arrangement. Swipe left to reveal removal; vertical scrolling and quantity controls retain their behaviors.
4. Saved creation cards: product name, store and authoritative price. Tap into market-style details showing the generated product image. “定制同款” opens the original product template. Check specifications, add to cart and direct purchase use the saved creation.

## Local validation

- Existing latest-source mobile suite: 93 files / 1232 tests passed; contracts: 941 passed. Logs: `.tmp/created-product-20261007/mobile-tests-final.log` and `contracts.log`.
- Rechecked TypeScript, mobile architecture guardrails and staging build binding: passed.
- Build-input tests: 14 passed. Candidate configuration tests: 4 passed. Existing Alipay adapter/runtime/handoff tests: 64 passed.
- Existing guardrail warnings remain: App and OIDC adapter exceed the responsibility-review line threshold; Alipay has internal-candidate admission only.
- iOS input/CNG/export and final cloud/artifact verification will be appended after completion. Physical installation and runtime acceptance remain for the user.

## Rollback

Retain build 19 and its IPA, the checkpoint above, and all existing server state. This build does not deploy a backend or change business data. Roll back source with a reviewed revert if needed; Git alone does not undo server data or native installation state.
