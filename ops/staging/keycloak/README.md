# Staging consumer identity acceptance

`provision-consumer-verifier.sh` creates only the minimum Keycloak state needed
for the consumer-mobile staging acceptance scope:

- the `consumer` realm role when it is absent;
- the public, direct-grant-only `ido-staging-verifier` client, with access-token
  audience `ido-app-api`;
- two isolated consumer accounts reserved under `staging.invalid`;
- `/srv/ido/shared/staging-consumer-verification.env`, mode `0600`, containing
  generated credentials used by `scripts/verify-staging.mjs`.

The tool refuses to overwrite an existing credential file, verifier client, or
reserved account. A failed first run removes only resources created by that run.
It does not enumerate or change existing users, and it never creates merchant or
administrator identities. It does not enable writes, payment, push, EAS, or
real-user AI traffic.

The verification scope performs no user-initiated business mutations. The
first authenticated API read may still create or synchronize the API-owned
profile, preferences, and identity-role rows; that is the service's
authoritative identity bootstrap boundary, not mock data or a client-side
success fallback.

After the read-only acceptance passes, `STAGING_VERIFY_ACCOUNT_WRITES=true`
may be supplied only with `STAGING_VERIFY_SCOPE=consumer-mobile` and the exact
two reserved consumer accounts. That narrower gate verifies profile and
preference versioning, idempotent replay, changed-payload and stale-version
conflicts, authoritative server re-reads, and cross-account isolation. It
restores the original visible profile and preference values before exiting,
including after a failed assertion. Version counters, security audit events,
and idempotency receipts intentionally remain advanced on the dedicated test
account. The gate does not create cart, order, payment, push, or AI work.

After the account-write acceptance passes, run the commerce gate separately
with `STAGING_VERIFY_COMMERCE_WRITES=true`. It accepts only the same reserved
consumer accounts and selects an active public base product with no variants,
so the run cannot decrement inventory. It verifies address and cart mutation
receipts, identical replays, changed-payload and stale-version conflicts,
authoritative reads, Buyer A/Buyer B isolation, checkout price preflight, and
one idempotent `pending_payment / unpaid` order. The temporary address and cart
are removed before exit, including the guarded cleanup path after a failed
assertion. The pending test order, its address snapshot, audit records, and
in-app notification remain as real staging evidence. No payment transition,
external push, merchant/admin action, or AI request is executed.

Run it only on the verified Alibaba Cloud staging host:

```bash
chmod 700 ./provision-consumer-verifier.sh
./provision-consumer-verifier.sh
```

Do not print or copy the populated environment file into logs, chat, source
control, release archives, or mobile configuration. Load it only in the shell
that runs the controlled staging verifier.
