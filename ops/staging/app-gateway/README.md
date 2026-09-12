# App Gateway staging deployment

This is the reproducible deployment entry for the authoritative App API used
by the consumer mobile staging environment.

Hard gates:

- `AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED=false` is forced by Compose.
- `AI_ENGINE_ENABLED=false` and `AI_INLINE_WORKER=false` keep the separately
  governed Creative Agent out of the current account and commerce acceptance.
- `/api/ai/*` returns the explicit `AI_REAL_USER_TRAFFIC_DISABLED` error before
  authentication or provider work while the gate is closed.
- The service binds to server loopback only (`127.0.0.1:8787`).
- The App PostgreSQL database and App OIDC provider remain authoritative.
- Payment remains unconfigured; no deployment step may enable it implicitly.
- Explicit Alipay activation uses the separate [server configuration guide](ALIPAY.md)
  and `compose.alipay.yml` after merchant, target service and callback verification.
- Mobile clients call this App API and never call PostgreSQL, Keycloak admin
  APIs, object storage credentials, or the Creative Agent directly.

The default external Docker network is `ido-app_default`, matching the existing
PostgreSQL/Keycloak Compose project. Override it only after a read-only server
inspection proves a different current network:

```text
APP_RUNTIME_NETWORK=<verified-network>
```

`APP_RELEASE_SHA` is required when Compose is evaluated and must equal the
40-character Git commit recorded in the adjacent release manifest. This
overrides any stale value in the shared env file. Because real-user AI traffic
and the inline AI worker are closed, readiness records worker compatibility as
not applicable instead of requiring an AI worker heartbeat.

Runtime dependencies are installed only with `npm ci` from the committed
`package-lock.runtime.json`. The adjacent policy evidence binds every locked
package to its npm publication time and proves it predates the seven-day cutoff
used when the lock was generated. Do not regenerate the runtime lock with an
unrestricted `npm install` during deployment.

Lock maintenance is a local, reviewed release activity: calculate a UTC cutoff
at least 10,080 minutes in the past, resolve with npm's `--before=<cutoff>`
option in an isolated directory, reject registry-deprecated versions, generate
`runtime-dependency-policy.json`, and run
`pnpm check:app-gateway-runtime-lock`. The staging host only runs `npm ci`; it
never performs dependency selection.

The release process must preserve the previous image, create an out-of-repo
database backup, verify migration checksums, build the new image under a new
tag, wait for local readiness, then verify the public HTTPS routes. Roll back by
restarting the same Compose service with the preserved previous image tag; do
not delete the database or old image during acceptance.
