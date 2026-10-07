# Repository agent rules

These rules apply to every AI agent and developer working in this repository.

## User approval for UI layout and component changes

User rule confirmed on 2026-09-27: “没有我的允许，不要擅自动我的 UI 布局和组件。有相关的要优化修改一定要提前请示我，经过我同意后再执行。”

- Before modifying UI layouts or components, describe the concrete proposed changes and obtain the user's explicit approval for them.
- General instructions to continue optimization do not authorize UI layout or component changes. Prepare findings and proposals without editing those files until approved.
- Continue authorized backend, diagnostic, test, and documentation work independently. Do not treat a backend change as permission to alter its client presentation.

## Optimization authorization clarified on 2026-10-04

The user authorized implementation of the 4.2 optimization plan with these explicit boundaries:

- Consumer APP UI layouts and component presentation must not change without the user's specific approval. Preserve JSX structure, styles, visual arrangement and controls when fixing nonvisual application logic.
- Nonvisual state, controllers, hooks, typed clients, backend logic, tests and documentation may be optimized under the approved plan. This is not authorization to change the APP's presentation.
- Store-facing and platform-administration functionality and UI may be improved or extended as needed to support the APP. The consumer APP UI restriction must not be incorrectly applied to these explicitly authorized back-office changes.
- No installation package may be built without explicit approval for that individual build. The prior build 18 authorization is consumed.
- Native SDK admission, authoritative business state, secrets, and release evidence rules below remain in force. Do not convert local implementation progress into a claim of deployment or real-device acceptance.

## Creation purchase and owned works authorization (2026-10-04)

The user specifically authorized connecting confirmation in the creation screen to a product detail page with current server prices, direct purchase and add-to-cart, automatic private saving, and connecting the Profile creation/sharing work lists. Related page/navigation changes are permitted within that scope. Preserve unrelated APP layouts; saving never automatically publishes private works. No installation-package build is authorized.

## Git checkpoints for major changes and builds

User rule confirmed on 2026-09-21: use Git before every major optimization and authorized build so later changes remain traceable and recoverable.

- Inspect the current branch, HEAD and working tree before major work. Preserve existing changes; never discard them to manufacture a clean baseline.
- Record a committed baseline and a descriptive checkpoint tag or branch before major changes, deployment or an authorized installation-package build.
- Commit changes in reviewable stages with validation results and remaining limitations. Record the exact source commit and artifact digest for each build or delivery.
- Keep rollback instructions tied to the actual baseline. Prefer a reviewed revert over rewriting shared history; never use destructive reset/clean to remove unrelated work.
- Git only restores tracked source. Database migrations, credentials, remote files and live service state require their own backup and recovery plan; do not claim a Git checkout reverses them.
- A checkpoint or commit never substitutes for the separate installation-package build approval required below.

## User approval for installation-package builds

User rule confirmed on 2026-09-11: “以后构建安装包必须经过我的允许，没有我的允许不要擅自构建。”

- Every new installation-package build (including IPA, APK, and a new or retried EAS cloud build) requires explicit user approval covering that build before execution.
- A direct user instruction to build is approval for that specified build; do not ask again for the same approved action. An already used approval does not authorize a later build or a retry that creates another cloud job.
- Requests to continue development, fix code, prepare sources, or run checks are not build approval. Task coordination or delegation alone is not approval; verify the user's explicit permission for the proposed build.
- Until approved, continue authorized code work and local checks, but do not upload build source, start a package build, or consume build quota.
- Before an approved consumer build that includes direct purchase, run `node scripts/check-mobile-checkout-readiness.mjs` against the configured service and record its passing result. A build must not expose the new direct-checkout contract while the deployed service lacks it. This public readiness check does not replace authenticated checkout/payment acceptance.

## Mobile work

Before changing mobile architecture, dependencies, Expo configuration, native SDKs, payments, push, deep links, media, or release behavior, read these files completely:

- `docs/adr/ADR-0003-React-Native-Expo移动端架构与原生SDK治理.md`
- `docs/architecture/移动端AI开发强制规约.md`
- `config/mobile-architecture-policy.json`
- `config/mobile-sdk-registry.json`

Mandatory rules:

1. The consumer mobile client uses React Native, TypeScript, the New Architecture, and an Expo Development Build. Expo Go is never release or native-SDK acceptance evidence.
2. Do not add or upgrade a native-like dependency until its registry entry is approved and its required real-device spike evidence exists.
3. Feature code must not import payment, login, push, StoreKit, sharing, camera, or other third-party native SDKs directly. It must use the typed adapter under `apps/mobile/src/platform/`.
4. Prefer an owned local Expo Module plus config plugin for critical Chinese SDKs. A community wrapper is not accepted merely because it exists.
5. Do not hand-edit generated `android/` or `ios/` files under Continuous Native Generation. An exception requires an ADR, committed native ownership, rollback instructions, and CI coverage.
6. The app callback is never the source of truth for payment, AI completion, order, inventory, refund, or push delivery. Re-fetch authoritative server state.
7. Do not place merchant secrets, payment private keys, AI provider keys, push secrets, or signing material in the JS bundle, app config, repository, or OTA update.
8. A native dependency/configuration change requires a new binary build. Do not ship it as a JS-only OTA update.
9. Do not bypass failures with mock success, silent fallback, broad `any`, disabled checks, or swallowed errors.
10. Mobile changes must pass `pnpm check:mobile-guardrails` and the relevant type, unit, integration, real-device, and release-build checks.
11. Feature/page code must not call `fetch` directly. Use the single typed API client, centralized environment configuration, auth injection, error mapping, and idempotency policy.
12. Do not add a second global-state system. Server state, route state, local UI state, offline drafts, and credentials each have the owner defined in the mobile rules.
13. UI uses the shared design tokens, responsive constraints/Safe Area, and i18n resources. Do not solve device differences with one global design-width scale or hard-coded page themes.
14. Keep components responsibility-based. The policy review threshold triggers inspection, not blind splitting; do not create one giant screen or dozens of meaningless wrapper components.

If a requested change conflicts with these rules, stop and explain the conflict instead of weakening the guardrail.
