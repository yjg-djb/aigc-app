# IDO native authentication extension (experimental)

Follow-up: the public HTTP gateway factory, PostgreSQL quota implementation and connected mobile development panel now exist. See `docs/architecture/移动端登录网关与会话接线-2026-09-10.md` for current wiring and verification. Candidate mounting and production entry activation remain outstanding; deployment instructions below are still proposals.

Fixed target: Keycloak **26.7.0**, Java **21**. This is an isolated server-side spike, disabled by default. It is not mounted in the candidate environment or wired into the production mobile sign-in entry. No new mobile SDK is required by this source change.

## Authentication boundary

`POST /realms/{realm}/ido-native/challenge` accepts form data and emits JSON with `Cache-Control: no-store`. Only a confidential, authenticated gateway client explicitly marked for this endpoint may call it. Never put that client's secret in the App. A public HTTP gateway, edge quotas and abuse controls must be implemented and reviewed before exposure; a client ID alone does not prove a genuine App installation.

Starting fields: `client_id` (gateway), `target_client_id` (mobile), `login_hint` (verified mainland E.164 phone), `password`, `code_challenge` (S256), `code_challenge_method=S256`. Continuation fields: gateway/target IDs, `auth_session`, `otp`. Duplicate/unknown fields and browser cookies are rejected. TLS is mandatory outside the explicit loopback-only local test exception.

The resource resolves an existing user UUID from a verified phone attribute, rejects missing/ambiguous bindings, and executes Keycloak's authentication flow. The only replacement authenticators wrap the official password and OTP providers to render JSON. Password verification, enabled/locked-user checks and factor decisions remain in Keycloak. Native/browser execution requirements and configurations must match recursively; flow drift fails closed. Required actions, consent and unsupported presentations produce `redirect_to_web` **without following that redirect or issuing a code**.

After full authentication, the official OIDC protocol issues the authorization code. The extension only converts its exact registered callback, bound state and code to JSON. Code exchange uses the existing public mobile client, original PKCE verifier and **the same registered `redirect_uri`**. There is no browser navigation, password grant, impersonation, custom token signing or credential-hash access. This proprietary IDO challenge profile is not a claim of FiPA compliance.

OTP handles are random, server-side, cluster-atomic single-use objects with a five-minute absolute deadline. They bind the original authentication session, gateway and target client; password and OTP values are not stored in those records. Codes, refresh rotation and revocation use the normal Keycloak endpoints and policy.

## Configuration proposal (not applied)

Realm attribute `ido.native.enabled=true` enables the resource. Keep it absent/false until deployment review. `ido.native.local-test=true` is only for the synthetic loopback harness and must never appear in a deployment configuration.

Gateway client: confidential, enabled, `ido.native.gateway=true`, `ido.native.target-client=<existing mobile client ID>`; secret supplied by server secret management. Mobile client: public, standard flow enabled, direct grants disabled, explicit callback with no wildcard, `ido.native.redirect-uri=<registered callback>`, `ido.native.flow=<reviewed native flow alias>`. Retain the current issuer, client scopes, API audience mapper and user IDs. The `basic` client scope must retain the standard subject mapper.

Clone the resolved browser flow and its nested flows with equivalent requirements/configuration. Replace only `auth-username-password-form` with `ido-native-password` and `auth-otp-form` with `ido-native-otp`. Unsupported custom flows require separate compatibility review. Do not weaken MFA to make the clone pass. A flow/client configuration update must be validated against this exact Keycloak version.

Deployment still requires a transactional unique phone-binding source and a reviewed migration/registration flow. Attribute lookups reject observed duplicates but **do not provide a database uniqueness constraint**. No automatic account creation or account merging occurs. SMS ownership verification is a separate module and is **not accepted as a login factor by this extension yet**.

## Local verification

Build with JDK 21 and Maven, in a disposable container (no local Java): `docker run --rm -v ido-maven-cache:/root/.m2 -v <repo>/server/identity/keycloak-native:/src:ro maven:3.9-eclipse-temurin-21 sh -c "cp -r /src /build && cd /build && mvn -B package"` (copy `target/*.jar` out through another mount). Eight unit tests cover callback/state/redirect boundaries, sanitized presentation and factor-policy drift (password and SMS). `target/` is ignored; no JAR is committed.

`IDO_NATIVE_JAR=<built jar> node scripts/verify-keycloak-native.mjs` starts the already-present `quay.io/keycloak/keycloak:26.7.0` image (the live version; never pulled) as a labelled container published only on `127.0.0.1` with a random port, mounts the provider and a new random realm with synthetic users and credentials, and runs 26 cases: 16 password cases plus 10 SMS-proof cases (bound account, unregistered/unverified phone reported to the gateway only, disabled, duplicate, required action, password-only gateway refused, gateway authentication, password or unknown proof refused, TOTP kept). It does not read candidate configuration or database credentials. It removes its container and generated realm import in `finally`. Only sanitized results/logs remain under `.tmp`.

The integration harness verifies signed existing-user subject/issuer/client claims, code exchange and replay prevention, wrong PKCE, refresh rotation/reuse, disabled/unverified/duplicate/unknown accounts, incorrect passwords, brute-force lockout, required actions, confidential gateway enforcement, cookie rejection, actual TOTP verification/handle rotation/replay, and remote refresh revocation. These are real local Keycloak protocol tests with synthetic identities; they are not evidence for HTTPS edge deployment, a distributed cluster, SMS delivery or device SecureStore/process restoration.

## Remaining release gates and rollback

Implement the server gateway and its quotas, SMS provider/factor bridge, phone-binding transaction, typed mobile code exchange/session entry and native-session logout behavior. Review the proposed 30-day idle/90-day absolute session policy against realm ceilings. Run real-device lifecycle tests with an approved build; no APK was produced by this spike.

Rollback disables `ido.native.enabled`, removes the gateway exposure and native entry feature flag, and restores the reviewed client/flow configuration backup. Existing accounts, ordinary OIDC sessions and data remain owned by the existing identity service. Do not restore revoked tokens or enable direct grants. Version upgrades require rerunning the full integration harness because the extension uses internal Keycloak SPI APIs.

Primary reference: [Keycloak server development guide](https://www.keycloak.org/docs/latest/server_development/index.html). Implementation was checked against the official Maven Central `keycloak-services`, `keycloak-server-spi` and `keycloak-server-spi-private` **26.7.0** sources.

## SMS first factor (2026-10-29)

`proof=sms` replaces the password with a phone the gateway has just verified by SMS (the gateway consumes a code bound to this phone and the PKCE challenge first). It is accepted only from a gateway client that also has `ido.native.sms-gateway=true`, never together with `password`, and runs the mobile client's `ido.native.sms-flow`: the browser flow with `auth-username-password-form` replaced by `ido-native-sms` and `auth-otp-form` by `ido-native-otp`, checked by the same flow-equivalence policy, so MFA, disabled accounts and required actions still apply. With no verified binding the SMS gateway (only) receives `404 unregistered_phone` and may register the phone after the user's consent; the password mode still never reveals whether a phone exists.
