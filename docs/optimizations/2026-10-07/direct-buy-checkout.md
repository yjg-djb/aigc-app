# Direct purchase and cart separation — 2026-10-07

## Scope and baseline

User explicitly requested Buy Now → SKU selection → direct checkout/payment, separate add-to-cart behavior, less status/explanatory copy, and a plus badge on the product detail cart icon.

Baseline: `4073449647f620e3bc5b24fa64d80b6210bf79d2` on `codex/mobile-ux-3-20260919`, checkpoint `checkpoint/direct-buy-before-20261007-v1`. Existing unrelated Python cache directories were preserved.

## Change

The previous Buy Now handler reused add-to-cart plus cart navigation, while checkout required the entire saved cart. The client now carries a route-owned single SKU selection and the typed API has an explicit `source: direct` contract. Direct checkout does not load, insert, delete, or advance the saved cart version; customized same-SKU cart entries remain intact. The normal cart contract is unchanged.

The server accepts direct purchase only with null cart version, one non-customized line, an owned address and current price version. Existing transactional inventory, price, address ownership, order-submission recovery and idempotency checks remain authoritative. No schema migration or native dependency/configuration change.

Checkout auto-checks price and default address, presents product/SKU and totals, and one submit proceeds to a compact cashier. Payment requires explicit action and existing privacy consent; errors, unresolved payments and server-authoritative results remain visible. Add-to-cart opens its own SKU sheet and never initiates direct checkout. Reauthentication returns direct purchase to freshly read product details, preserving no stale price/address snapshot. Direct and cart submission recovery scopes are separate.

The route addition brings App.tsx above the existing review threshold; responsibilities were reviewed and direct checkout/cashier remain in dedicated components rather than expanding the root screen logic.

## Validation

- Mobile interaction/lifecycle suites: 104 passing tests across eight targeted files (85 + 19).
- Mobile contract suite: 941 passing tests.
- Server unit/route suites: 42 passing tests.
- Isolated PostgreSQL commerce integration: 15 passing tests, including unchanged customized cart, direct intent recovery, duplicate submission and concurrent inventory reservation.
- Mobile and server normal TypeScript checks passed.
- `pnpm check:mobile-guardrails` passed; existing component-size/SDK candidate warnings remain. Shared dependency link was preserved; no package install.
- Changed-file ESLint: zero errors, eight existing warnings.
- `git diff --check` passed.
- An optional browser preview harness was prepared using synthetic data and native boundaries. Its initial entry path was wrong; correcting and rerunning it was blocked twice by automatic approval-review timeouts. No screenshot/visual acceptance claim is made.

No remote service was changed, no real payment was made, and no new IPA/EAS job was started. Local tests are not device acceptance. Deployment must ship the updated server contract before exposing direct purchase in a new client. New installation-package builds need their own approval under AGENTS.md; the previous build 19 authorization does not apply.

## Rollback

Revert the client and server commits for this change in reverse order after reviewing subsequent changes. Keep the server direct contract available until clients using it have been rolled back. This work adds no database migration; Git rollback does not roll back live orders, inventory reservations, payment records, credentials or remote runtime state.
