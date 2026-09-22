# 2026-09-22 iOS and Android device-experience builds

User explicitly requested an Apple and Android installation package. Scope: one new internal iOS AD_HOC build with the existing registered device/profile, one Android APK build with the existing keystore; no store submission, new signing credentials or automatic retry. Baseline `f255b9986d0ec18aff163bbba94c8338eceb0014`, tag `checkpoint/dual-device-build-before-20260922`.

## Source corrections before packaging

- The old internal-release profile still enabled the expired iOS-only Alipay exception. Remove its three enabling environment keys. Preserve the unchanged eight native source files and historical tests under `apps/mobile/spikes/alipay-main-expired-20260919/`, excluded from source packaging and EAS upload. Also explicitly exclude its module name from autolinking. No exception dates or admission checks changed; Alipay remains unapproved and disabled in this ordinary dual-platform build.
- Actual public readiness exposed a client integration gap: the online API declares `0138_designer_order_intents`, while the mobile allowlist ended at 0123. Review only the exact 0138 head against the unified HTTP/PostgreSQL suite and actual mobile purchase clients; retain refusal of intermediate/unknown heads, mismatched releases, contracts and probes. No database upgrade is performed by this change.
- Extend the existing persistent single-build guard with an explicit Android branch, preserving iOS default behavior. A written attempt prevents a second job even if the remote response is uncertain. Both platforms retain signing/source upload guards.

## Verification and delivery status

Local mobile architecture/config/binding checks, mobile TypeScript, 946 mobile contract/candidate adapter tests and 62 build/guardrail tests passed. Actual Expo introspection plus Apple/Android autolinking searches passed with no Alipay native module. Read-only online API/catalog/search/feed/product detail checks passed, with 45 public assets verified and anonymous account access correctly 401. OIDC discovery/JWKS and PKCE callback binding passed.

Full isolated 0138 purchase regression passed: 187 tests, zero failures or skips, 177.91 seconds. It includes actual mobile readiness and purchase clients, receipt-loss recovery, inventory and expiry behavior. After the additional upload authorization, both cloud jobs were dispatched once; see actual delivery records below. Toolchain stays Node 24.19.0 / EAS CLI 21.5.0 / locked Expo57 and React Native0.86.2; no dependency upgrades.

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

The first iOS execution was rejected by automatic approval before process creation. Stated reason: building the requested packages does not explicitly authorize sending this concrete internal-source payload to the external EAS project. No alternate upload path or Android execution was attempted. All four platform attempt/receipt files were checked absent; this does not claim a remote account-wide build inventory. At that blocked checkpoint neither cloud job had been dispatched.

The exact payload/destination question was: the source ZIP and manifest above to the user's existing `ido_pp/ai-personalization-mobile` EAS project, solely for one iOS and one Android internal build. The user subsequently replied “允许”, authorizing this exact upload. The original launchers then created the two jobs below; no extra job or retry was created.


## Authorized execution and current artifacts

User approved the exact external source upload after the automatic-review block. Existing source/signing guards passed; both original source uploads succeeded. The optional extra fingerprint upload was rejected by the existing attachment-scope guard, as on earlier builds; the CLI continued and both actual build jobs were created. No guard was loosened, no source was reuploaded as a retry.

- iOS job `60dab694-7eb0-474d-9667-498d055d60d8`, internal version **0.1.0 (11)**; FINISHED at 2026-09-22T11:24:14.208Z. [Install](https://expo.dev/accounts/ido_pp/projects/ai-personalization-mobile/builds/60dab694-7eb0-474d-9667-498d055d60d8).
- [IPA](https://expo.dev/artifacts/eas/RTF6XH3lFZutPcy7LAd0U-YGNfaOWmMa7_m3VUA8LNY.ipa): 16,738,320 bytes; SHA256 `c80d2d4efb3910c341a7555ff85d71d94719d259f20bad776e1b9cc23daf8d9c`.
- Android job `9e454e90-662f-47cd-bf25-35efcf9cacf7`, internal **0.1.0 / versionCode 10**, FINISHED at 2026-09-22T11:27:26.737Z. [Build](https://expo.dev/accounts/ido_pp/projects/ai-personalization-mobile/builds/9e454e90-662f-47cd-bf25-35efcf9cacf7).

IPA actual bytes passed Windows static review: correct identity/version, original unexpired one-device provisioning profile and certificate, valid embedded profile CMS mathematical signature, Hermes candidate API/OIDC/0138 bytes, and no native Alipay module or payment callback. The provision bytes match the previous verified profile exactly. No private signing keys were read. macOS full codesign, Apple revocation/trust-chain verification and device installation/execution were not performed.

Both build permissions are now consumed; any additional cloud build needs a new explicit authorization. Read-only status queries/download/inspection of these jobs remain authorized.


## Completed Android delivery and final status

[Android APK](https://expo.dev/artifacts/eas/4MMbz-x-W8Bx373vTvg5Eukxsk2jWkBnp3IRPIJz-9I.apk), 76,756,983 bytes; SHA256 `a4e2728e11782618018d22bab5c872082c62287f8c289e205f54e890bd72fd0a`. Downloaded actual version 0.1.0 / 10, package com.fcztcx.mobile. Pinned official AAPT2 identity check and apksigner verification passed: v2 verified, one signer, original certificate `53d355c6a907865fd6bffec1a8ac18d8c192f1cd90329a1e09cb4fc0bc9d42ba`. Verification ran in an offline read-only container and cleanup was confirmed. Actual APK Hermes98 contains candidate API/OIDC/login callback/0138 and designer-order endpoints; no dev launcher activities, no Alipay callback, updates disabled. Static inspection is not installation or end-to-end transaction acceptance.

Both authorized cloud jobs are FINISHED and both real artifacts are downloaded and checked. One Apple and one Android build only; no retries or store publishing. The initial status query mistakenly used repository root and generated an empty `{expo:{}}` app.json before refusing unconfigured project; after inspecting its content/time, removed only that generated file and queried with the actual sealed project context. No source or online runtime change resulted.

Local packages: `.tmp/device-build-20260922/ido-0.1.0-11.ipa` and `ido-0.1.0-10.apk`. Public per-platform attempt/receipt/result/download/static review and Android signature summaries are saved beside this record. iPhone installation uses the existing registered iPhone (minimum iOS16.4); Android APK uses the existing app identity/signature for normal upgrade. Do not uninstall or clear user data automatically.

Current mainline location: installation artifacts delivered, awaiting actual device experience. Real authenticated ordering → stock → payment or real 30-minute expiry → store production/shipping → platform after-sales is still not fully accepted. Alipay native payment is disabled; SMS/email remain deferred. This delivery is not a claim that the whole App business loop is complete.
