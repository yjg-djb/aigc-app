# Plan B: Agent Ark policy v3 → v6 (2026-11-08)

User decisions 2026-11-08: upgrade the Agent's Ark policy so wearable display and vehicle film become available; monthly
caps images 500 / vision review 2000 / alert 80 % (set afterwards on the platform page「AI 运营设置」); the shared per-user
daily allowance (30, creation + display) is separate and stays inactive until a compatible APP ships.

## What binds the policy (verified in source)

- `agent_model_allowances.policy_sha256` — `app/models/invocations.py` refuses every model call unless the row of
  `DIRECT_ARK_ALLOWANCE_ID` carries exactly the provider's policy digest, `digest(ark_policy(config, version=DIRECT_ARK_POLICY_VERSION))`.
- `ai_operations.bindings` rows `image` and `vision` (`scope`, `policy_sha256`) — continuous mode is ON in the live Agent
  (`AI_OPERATIONS_ENABLED=true`); `ai_operations.reserve` raises `AI_OPERATIONS_BINDING_CONFLICT` unless both match.
  `dialogue` and `review` bindings are unrelated and stay untouched.
- In continuous mode the allowance's limits/expiry are not enforced (only `revoked` and the digest); monthly caps come
  from `ai_operations.settings` (platform page). Monthly usage is counted per capability and month, so it carries over.
- Wearable display needs policy 6 and image model `doubao-seedream-5-0-pro-260628` (`ArkModelProvider.supports_wearable_display`);
  vehicle film needs policy 5 or 6. The live configuration already uses that image model.
- Live configuration (review33 v6 template): vision `doubao-seed-2-1-pro-260628`, reference origin `https://staging.fcztcx.com`,
  image origin `https://ark-acg-cn-beijing.tos-cn-beijing.volces.com`, vision max output tokens 4000. Digests: v3
  `b9d045b1…` (the recorded live value), v6 `4dff895bf24c4298ce7c41f67b4d702bbbbe8a511957b175ea76875d4c73381d`.
- Agent tables and `ai_operations` live in the same database (`app-db`, `ido_mobile_candidate_34bcd682…`), so one
  transaction changes all rows. The Agent connects as `postgres` (agent-start.py), which is the manifest's target role.

## Findings while building it

- **Correction:** the live database *does* have `agent_model_allowance_provisions` (engine migration 0006):
  `agent-start.py` refuses to start without it, and the live Agent runs. Only the local repro copy lacks it. The
  transaction records the provision row when the table exists (`provisionRecorded`), so it is right for both layouts;
  the preflight reports which one the live database has.
- A new allowance id instead of re-binding the old one: the old row (and its provision, if any) keep the v3 history; a
  new id provisioned like `allowance_cli apply` keeps the official tooling consistent. The old allowance is not revoked.
- review33 v7 derives with Codex's own derivation plus one step after its `UNIFIED_UNEXPECTED_TEMPLATE_CHANGE` check:
  only `DIRECT_ARK_POLICY_VERSION=6` and `DIRECT_ARK_ALLOWANCE_ID=ai-staging-20261108-v6-34bcd682` change (v7 manifest
  `0ff16fc3…`, template `5b88dbe9…` from the verified live review32 copy; v6 reproduces the live `c6e71c59…/89c7bfa1…`).
- The recovery-v5 retention timer only prunes while v6 is selected; after v7 the same unit names must run plan B's
  controller (Codex's `RETENTION.disable_own`/`restore_previous` would touch the wrong units, so plan B overrides them).

- First server preflight (package v1, commit 5069b67b7) refused with `MAINLINE_STAGED_EXTRA_FILE` before any change: it
  applied Codex's inert-tree check `verify_staged` to the live v6 directory, whose admission gate is open. The checks
  before it passed on the host (the host-derived v6 equals the live pins; v7 pins equal the exporter's). Fixed with
  `live_tree` (derived files byte for byte, other files reported as `v6NonDerivedFiles`); lesson E21. Package v2.

- Second server preflight (package v2, a5d4dbd68) refused with `PLAN_B_AI_STATE_CHANGED`, no change. A read-only query
  (`05只读排查-AI状态.txt`) showed everything as expected (v3 allowance, v3 bindings, master switch on, provisions table
  with rows for all three allowances, no active job) except 4 calls without receipt (image 09-13, 10-19; vision 09-24,
  09-27), all under `failed` tasks. Completed/failed tasks are immutable (`agent_runtime_task_guard`), so those calls
  can never resume. Only unresolved calls of queued/running (or missing) tasks block now; ended ones are counted
  (`endedUnresolvedCalls`) and must not change. A refusal now prints which fields differ. Lesson E22. Package v3.

- Switch attempt 1 (package v3, eeac70bcf, folder `creation-review33-plan-b-20261108-v1`) failed in backup-and-rehearsal
  with `BrokenPipeError`: no stop, no database change, v6 reopened (`plan-b-restored-v6`). Codex's restore fixture has
  only its superuser, and the 0148 dump names role `ido_display_source_eraser_v1` (owner of `erase_display_payloads_v1`),
  so `pg_restore --exit-on-error` stopped while the dump was still being written. Reproduced locally. The controller now
  reads the live roles (`ROLES_SQL`) and creates them `NOLOGIN` in the disposable fixture before `pg_restore` (a
  one-step patch of Codex's restore, `RESTORE_ROLES`); attempt 2 uses folder `creation-review33-plan-b-20261109-v2` and
  the preflight verifies attempt 1 ended before the stop and that no restore fixture is left. Lesson E23. Package v4.

## Switch (`switch.py`, sealed by `prepare-switch.py`)

Embeds the exact sealed recovery-v5 controller (`3bbd67e0…`, which embeds Codex v2 `9132969d…`) and reuses its
derivation, Host, health, unit selection, state worker, backup/restore rehearsal, schema verifier, native checks.

1. `preflight-plan-b` (read-only; only writes the inert v7 directory): v6 selected, ready and open as recorded;
   recovery-v5 `complete.json` and retention take-over intact, its timer enabled; images and receipts; in the exact Agent
   image, offline, the engine computes the v3 digest from the live configuration (must be `b9d045b1…`), the v6 digest,
   the plan digest, and confirms its settings accept version 6; the live allowance/bindings are the v3 pair, the new id
   is unused, no unresolved model call, no active AI job; the running Agent reports both capabilities unavailable.
2. `switch-plan-b` (one intent, window 3600 s): close admission → idle → encrypted backup whose isolated restore
   rehearses the forward transaction *and its reverse* on the copy → stop → one transaction in a network-less database
   container on the volume → select v7 → start once → the Agent reports both capabilities available and carries the two
   variables → retention units handed to plan B's runner → Codex's reopen (all post-start checks, open, more checks,
   timer enabled, `complete.json`).
3. Failure handling (never a retry, never a database restore):
   - before the stop: reopen v6 as it is (no restart);
   - after the stop, transaction not committed: select/start v6 once, reopen;
   - committed (or a lost acknowledgement that reads back as committed), and no model call or reservation used the new
     allowance: the reverse transaction (exact inverse, refused otherwise), retention units back to recovery-v5, v6 again;
   - anything else (new allowance already used, unknown commit state, window expired): closed, stopped,
     `recovery-required`.
4. After success: one real paid generation each for wearable and vehicle (separate user approval); the user sets the
   monthly caps on「AI 运营设置」.

## Tests

- `test_transition.py` (15, needs the repro container): both table layouts; commit once; the v6 Agent pair reserves,
  the old pair is refused; reruns, unresolved calls, changed bindings refuse with nothing changed; the reverse restores
  the exact v3 state and refuses once a reservation used the new pair; the controller's own state query reads each state.
  `PLAN_B_TEST_CONTAINER=ido-repro0148-pg <engine-venv python> -B -m unittest ops/plan-b-ark-policy-v6-20261108/test_transition.py`
- `test_switch.py` (31): derivation vs the live copies, engine digests, the exact in-image program, the sealed export,
  and the control flow with a fake host (success order and every failure branch; preflight refusals change nothing).
  `<engine-venv python> -I -B ops/plan-b-ark-policy-v6-20261108/test_switch.py <recovery-v5 archive> .tmp/live-runtime/live-review32`

## Not changed

API image, API environment, edge, schema/migrations, `dialogue`/`review` bindings, the experience policy (inactive),
mobile client. No installation-package build.
