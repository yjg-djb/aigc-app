# Repository agent rules

These rules apply to every AI agent and developer working in this repository.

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
