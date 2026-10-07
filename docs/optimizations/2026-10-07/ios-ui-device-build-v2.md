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

## Sealed input preflight and approval status

All 846 extracted files match the fixed Git blobs. Exact direct dependency versions, candidate CNG introspection, Apple-only native autolinking, and local iOS Hermes export passed. Exported bundle: `AppEntry-91b4c6834dff68f81a6923d338a4e00f.hbc`. The EAS shallow-copy input matches the sealed source. Upload manifest SHA256: `91ef628a7d6b03e2e8b7872b5115b2c791978e6c87d0d3740633cbec86da475f`. Pinned CLI, existing credential guard and offline launcher check passed. No dependency or native configuration changed from build 19.

The attempted launcher invocation was rejected by automatic approval review before process creation. Its stated reason was missing explicit user consent to transmit internal source to the named third-party Expo/EAS destination. There is no cloud build attempt or receipt for v2 and no job has been created. The user has been asked to explicitly allow upload to `ido_pp / ai-personalization-mobile` and one iPhone internal build. Execution remains pending that answer; this rejection is not bypassed by alternate upload or build paths.

## Explicit destination consent

The user replied “允许” to the explicit request to upload the sealed mobile source to the existing Expo/EAS project `ido_pp / ai-personalization-mobile` and create one iPhone internal build. This supplies the destination consent requested by automatic review. Exactly one job is authorized; the existing single-attempt guard and frozen credentials remain in force.

## Successful build and delivered artifact

Exactly one job was created after the explicit destination consent. Job `08d0e3b4-d462-4cd9-814a-e2b15d178d1d` finished successfully at 2026-10-07T07:05:44.089Z. Version: **0.1.0 (20)**, internal-release, iOS Ad Hoc for the existing registered device. No second job or build retry was created.

- Install page: https://expo.dev/accounts/ido_pp/projects/ai-personalization-mobile/builds/08d0e3b4-d462-4cd9-814a-e2b15d178d1d
- IPA: https://expo.dev/artifacts/eas/a2U9hiTgkERANs7AK1M9aVRZu1WM8HLY7WLovLF8Ivk.ipa
- Artifact size: 18,067,626 bytes.
- IPA SHA256: `9775c0dd1e6ddb70f5f2880cb809917e7bb2fdc22440f67efb79acd5e4403f36`.
- Source commit: `5bc5a263757b491ec058e03b384a6d0d2fa4373b`.
- Local file: `.tmp/ios-device-build-20261007-v2/ido-0.1.0-20.ipa`.
- Evidence: `ios-ui-device-build-v2-evidence.json`; static inspection: `ios-ui-device-build-v2-static-review.json`.

Static inspection passed for identity/version, Hermes format and staging bindings, launcher icon, owned Alipay module/SDK, distinct callback schemes, unchanged candidate expiry, and the same embedded provision/certificate with one registered device. The existing guard declined optional fingerprint upload, while verified source upload and job creation succeeded. No guard was weakened.

This Windows host does not verify the complete Apple executable signature or install/run the app. Physical-device installation, latest layouts/gestures, image loading, original-template customization, cart operations and wallet return remain for device acceptance. Existing after-sales submission remains unavailable as in build 19; no real payment/refund was performed. No backend/database, dependency, native configuration or candidate deadline changed. Build 19 remains available for rollback.
