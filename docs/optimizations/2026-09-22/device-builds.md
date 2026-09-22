# 2026-09-22 iOS and Android device-experience builds

User explicitly requested an Apple and Android installation package. Scope: one new internal iOS AD_HOC build with the existing registered device/profile, one Android APK build with the existing keystore; no store submission, new signing credentials or automatic retry. Baseline `f255b9986d0ec18aff163bbba94c8338eceb0014`, tag `checkpoint/dual-device-build-before-20260922`.

## Source corrections before packaging

- The old internal-release profile still enabled the expired iOS-only Alipay exception. Remove its three enabling environment keys. Preserve the unchanged eight native source files and historical tests under `apps/mobile/spikes/alipay-main-expired-20260919/`, excluded from source packaging and EAS upload. Also explicitly exclude its module name from autolinking. No exception dates or admission checks changed; Alipay remains unapproved and disabled in this ordinary dual-platform build.
- Actual public readiness exposed a client integration gap: the online API declares `0138_designer_order_intents`, while the mobile allowlist ended at 0123. Review only the exact 0138 head against the unified HTTP/PostgreSQL suite and actual mobile purchase clients; retain refusal of intermediate/unknown heads, mismatched releases, contracts and probes. No database upgrade is performed by this change.
- Extend the existing persistent single-build guard with an explicit Android branch, preserving iOS default behavior. A written attempt prevents a second job even if the remote response is uncertain. Both platforms retain signing/source upload guards.

## Verification and delivery status

Local mobile architecture/config/binding checks, mobile TypeScript, 946 mobile contract/candidate adapter tests and 62 build/guardrail tests passed. Actual Expo introspection plus Apple/Android autolinking searches passed with no Alipay native module. Read-only online API/catalog/search/feed/product detail checks passed, with 45 public assets verified and anonymous account access correctly 401. OIDC discovery/JWKS and PKCE callback binding passed.

Full isolated 0138 purchase regression passed: 187 tests, zero failures or skips, 177.91 seconds. It includes actual mobile readiness and purchase clients, receipt-loss recovery, inventory and expiry behavior. Cloud jobs have not yet been dispatched. Source/artifact identities and final regression outcome will be recorded before execution. Toolchain stays Node 24.19.0 / EAS CLI 21.5.0 / locked Expo57 and React Native0.86.2; no dependency upgrades.

Git restores tracked source only. These changes do not alter online services/databases/accounts. Revert the build preparation commit for source rollback; that does not reauthorize the expired Alipay candidate or an additional build. Actual installation, navigation, login return and real business/payment/expiry/fulfillment acceptance remain pending the user's devices. SMS and email services remain deferred in their existing plan.

## Sealed build input

- Source commit: `a93c5c6166e7626ebcb29be5368054d669c88537`.
- Source ZIP: `.tmp/device-build-20260922/source.zip`, 9,882,329 bytes; SHA256 `9469dc67ffd85c3d6b8ef55ec6e1808fc9acf03c63b87a6e6a2c5083f44f2c4f`.
- 708 files / 12,028,233 source bytes. Exact EAS NoVcs shallow-copy comparison passed; services, credentials, signing files, environment files and isolated spikes are excluded.
- Upload manifest: `device-build-upload-manifest.json`; SHA256 `f1ca4ac5fcdf075a511f12c6f4dba3890ab2ad4e8e46446ab92113ee79114a50`.
- Launcher: `scripts/eas-device-build-20260922.cjs`, explicitly fixes this source directory and manifest; independent durable ios/android attempt and receipt files under `.tmp/device-build-20260922/`. Existing signing guards prohibit replacement credentials or Apple portal mutations.
- Destination: user's existing Expo/EAS project `ido_pp/ai-personalization-mobile`, ID `e7b675bc-a14b-4ff1-9f91-4cfaf08562d3`; one internal-release cloud job per platform, no submissions or automatic retry.

Both sealed-source Metro/Hermes exports succeeded (iOS and Android, 3.1MB each). Final offline launcher checks passed on both platforms after removing only the generated `.expo` cache; all 708 upload files still match. Temporary PostgreSQL test databases were cleaned by the suite and the uniquely identified task container was removed. No live database writes occurred.

## Upload approval boundary

The first iOS execution was rejected by automatic approval before process creation. Stated reason: building the requested packages does not explicitly authorize sending this concrete internal-source payload to the external EAS project. No alternate upload path or Android execution was attempted. All four platform attempt/receipt files were checked absent; this does not claim a remote account-wide build inventory. Neither of the newly authorized cloud jobs has been dispatched by this task.

An exact payload/destination question is pending: the source ZIP and manifest above to the user's existing `ido_pp/ai-personalization-mobile` EAS project, solely for one iOS and one Android internal build. Build preparation is complete; there is no new installation artifact yet. Continue the original sealed launchers after the specific upload reply, without repeating unchanged tests or creating extra jobs.
