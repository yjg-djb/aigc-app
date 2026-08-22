# Consumer mobile app

This is the production mobile package for 首页、创作、展示、市场、我的.

Current gate: formal product source has started with only the approved Expo and React Native baseline. The five entries now mirror the existing consumer Web preview's information hierarchy, monochrome shell, card system, immersive home feed and compact bottom navigation. This is the Web-parity baseline for later product-owner visual adjustment, not a new independent mobile art direction. The root keeps route state locally as the documented single-screen rollback. It must be replaced by the approved navigation adapter only after every native-like transitive dependency is approved in `config/mobile-sdk-registry.json`.

Not yet enabled: Expo Development Client, Expo Router transitive native packages, Keycloak/AuthSession, SecureStore, media, payment, push, sharing or any production API. The absence is intentional; no mock success is provided.

The owner confirmed the first formal identifiers on 2026-08-18: Bundle ID `com.fcztcx.mobile`, Android applicationId `com.fcztcx.mobile` and URL scheme `fcztcx`. They are public identifiers, not secrets. The `internal-release` profile builds a signed internal binary with Development Client disabled; it does not claim App Store or production-account acceptance. Do not put secrets in Expo config.

The formal EAS project is `@ido_pp/ai-personalization-mobile` with project ID `e7b675bc-a14b-4ff1-9f91-4cfaf08562d3`. It is separate from all `.spike.` projects.
