# Plan B: Agent Ark policy v3 → v6 (design, 2026-11-08)

User decisions 2026-11-08: upgrade the Agent's Ark policy so wearable display and vehicle film become available; monthly
caps images 500 / vision review 2000 / alert 80 % (set afterwards on the platform page「AI 运营设置」); the shared per-user
daily allowance (30, creation + display) is separate and stays inactive until a compatible APP ships.

## What binds the policy (verified in source)

- `agent_model_allowances.policy_sha256` — `app/models/invocations.py` refuses every model call unless the row of
  `DIRECT_ARK_ALLOWANCE_ID` carries exactly the provider's policy digest. The provider digest is
  `digest(ark_policy(config, version=DIRECT_ARK_POLICY_VERSION))`.
- `ai_operations.bindings` rows `image` and `vision` (`scope`, `policy_sha256`) — continuous mode is ON in the live Agent
  (`AI_OPERATIONS_ENABLED=true`); `ai_operations.reserve` raises `AI_OPERATIONS_BINDING_CONFLICT` unless scope and policy
  match. `dialogue` and `review` bindings are unrelated to Ark image/vision and stay untouched.
- In continuous mode the allowance's limits/expiry are not enforced (only `revoked` and the digest); monthly caps come
  from `ai_operations.settings` (platform page). Monthly usage is counted per capability and month, not per scope, so this
  month's usage carries over.
- Live configuration (review33 v6 template): image `doubao-seedream-5-0-pro-260628` (the model v6 requires for wearable),
  vision `doubao-seed-2-1-pro-260628`, reference origin `https://staging.fcztcx.com`, image origin
  `https://ark-acg-cn-beijing.tos-cn-beijing.volces.com`, vision max output tokens 4000. v3 digest
  `b9d045b128adb358b828040950b73d06d2fd894fae899caf86e663ab8e54ee42` (pinned by the engine test and Codex's activation).
- Agent tables and `ai_operations` live in the same database (`app-db`, `ido_mobile_candidate_34bcd682…`): one
  transaction can change all three rows.

## Why a new allowance instead of re-binding the old one

`agent_model_allowance_provisions` keeps the original v3 manifest; re-binding the old id in place would leave it
inconsistent with the official `allowance_cli` (inspect/apply/revoke). A new id provisioned exactly like
`allowance_cli apply` (allowance row + provision row with the canonical v6 manifest and plan digest) keeps the official
tooling valid; the old allowance stays (unused, not revoked, history intact).

## Findings while building it (2026-11-08)

- The live-shaped 0148 database has no `agent_model_allowance_provisions` (engine migration 0006): the v3 allowance was
  provisioned without `allowance_cli`, so `allowance_cli apply` would fail live. `transition.py` records the provision
  row only where that table exists and reports `provisionRecorded`; the preflight takes the old configuration from the
  live Agent environment and proves it by reproducing the v3 digest in the Agent image.
- Digests (engine code, live configuration): v3 `b9d045b1…` (matches the recorded live value), v6
  `4dff895bf24c4298ce7c41f67b4d702bbbbe8a511957b175ea76875d4c73381d`. The host recomputes both in the exact Agent image.
- `test_transition.py` (7 cases, both table layouts) rehearses the transaction on the production-shaped repro database:
  commits once; the v6 Agent pair passes `ai_operations.reserve`, the old pair is refused; reruns, an unresolved model
  call or a changed binding refuse with nothing changed.

## Switch (same proven pattern as review33 recovery attempt 5)

1. Preflight (read-only): v6 live and healthy exactly as recorded; inside the exact Agent image (no network) compute the
   v3 digest from the live configuration and require `b9d045b1…`, then compute the v6 digest; the allowance row and both
   bindings carry the v3 digest and the old scope; no unresolved model invocation and no non-terminal AI job; the new
   allowance id is unused.
2. Switch (one operator command, one start): close admission, stop; backup with restore rehearsal (Codex `DB.backup`);
   temporary network-less database container on the volume; one transaction: verify identity, ledger head 0148, digests,
   drained state; insert the v6 allowance + provision; repoint `image`/`vision` bindings; return one status line;
   unknown commit state is treated as committed. Select review33 v7 = v6 with only the Agent environment changed
   (`DIRECT_ARK_POLICY_VERSION=6`, `DIRECT_ARK_ALLOWANCE_ID=<new id>`); start once; Codex's reopen checks; open admission.
   On failure: closed and stopped, `recovery-required`, no automatic retry or restore.
3. After: Agent manifest reports wearable display / vehicle film available; one real paid generation each (separate
   user approval); the user sets the monthly caps on「AI 运营设置」.

## Not changed

API image, API environment, edge, schema/migrations, `dialogue`/`review` bindings, the experience policy (inactive),
mobile client. No installation-package build.
