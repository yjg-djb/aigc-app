# Android device review, round 2

Source commit: `25d9512375773d7a9660be27b61861667147483e`.

This candidate reduces the creation composer height while preserving its horizontal layout, insets native modal headers below the Android status bar, simplifies template picker copy, and opens the selected-product card to the right of its preview icon. The card stays inside the full preview parent for Android hit testing. Feature modals now share one safe-area boundary. The ordinary-account market header no longer exposes the incorrect product-management shortcut to the public brand catalogue.

Merchant product management remains unconnected: the mobile account contract does not expose a verified management capability and the current staging merchant web routes return 404. No role is inferred from a login or account name. A manager destination is not claimed as completed.

## Validation before upload

- TypeScript, mobile guardrails and staging build binding: passed.
- Component interactions: 106 passed; contracts: 892 passed.
- Build/signing launcher guards: 69 passed after binding the new manifest.
- DOM-adapted layout matrix: 72 cases passed, plus six final studio card containment checks. These are not native-device acceptance results.
- Visual evidence: [round 2 layout review](../../design/device-ui-round2-2026-09-09/README.md).
- Sealed upload tree: 498 files, 10,388,968 bytes. Manifest SHA-256: `bc49aa38a0308b9f083d876ec931054ba2cad925dad8a5c416072038a2db8787`.
- Source ZIP SHA-256: `4668938c9d34523df9c266718edf7f7bf35fe4ca4379b5643ac1963f481f0484`.
- Fixed CLI and exact source tree passed offline verification; no native dependencies or app identity changed.

Build submission and artifact verification are pending. The user previously authorized upload and requested a new APK for device review. Automatic approval review rejected the execution before process launch: it requires explicit user authorization for this exact 498-file source payload and the specific `ido_pp/ai-personalization-mobile` EAS destination. No upload, remote version increment, or build charge occurred. A scoped confirmation has been requested; do not bypass the rejection or submit via another route. This document will record the actual build identity and download once approved and verified.
