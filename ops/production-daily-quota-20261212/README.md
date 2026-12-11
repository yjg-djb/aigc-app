# Production Daily 4-Tier AI Quota & Risk Alert Upgrade (`2026-12-12`)

## Purpose
Non-destructive, idempotent SQL upgrade installed **after** `ops/consumer-permissions-20261210` and `ops/consumer-web-runtime-20261206/install-designer-funding.sql`. Never modifies frozen `20261207`/`20261210` files or the 5 live legal pages.

## What It Upgrades
1. **4-Tier Daily Free AI Quotas (Asia/Shanghai 00:00 reset)** on `public.trust_ai_quota_settings`:
   - `unverified_daily_limit`: default `15` (L1)
   - `verified_daily_limit`: default `30` (L2, shared per approved `id_number_hash`)
   - `buyer_daily_limit`: default `50` (L3, auto-promoted on `>= 1` valid paid order excluding unpaid/cancelled/refunded)
   - `vip_daily_limit`: default `100` (L4, admin-promoted or custom override)
2. **Two Zero-Order Risk Parameters + Buyer Boost Alert**:
   - `zero_order_window_days`: default `30`
   - `unverified_zero_order_real_name_threshold`: default `45` (blocks further free generation for L1 0-order users and requires Real-Name Verification)
   - `verified_zero_order_risk_alert_threshold`: default `150` (creates deduplicated daily `zero_order_risk` platform alert; `auto_degrade_zero_order_risk` defaults to `false`, toggleable to auto-cap to `risk_degraded_daily_limit = 5`)
   - `buyer_alert_usage_percent`: default `80` (creates deduplicated daily `buyer_quota_boost` alert for real buyers approaching/hitting daily limit)
3. **Per-User Quota Tier Controls** on `public.user_risk_controls`:
   - `ai_quota_tier` (`auto | unverified | verified | buyer | vip | restricted`)
   - `ai_daily_limit_override` (`0..10000 | NULL`)
   - `ai_risk_exempt` (`boolean`)
4. **Restricted Runtime Functions**:
   - Owner-only `ido_trust.eval_user_ai_quota` & `ido_trust.upsert_user_ai_quota_alerts`
   - Updated `ido_trust.consumer_ai_quota_status`, `ido_trust.record_ai_quota_alert`, `ido_trust.admin_get_ai_quota`, `ido_trust.admin_update_ai_quota_v2`, `ido_trust.admin_list_ai_quota_alerts`, `ido_trust.admin_handle_ai_quota_alert`, `ido_trust.admin_user_trust`, `ido_trust.admin_set_user_risk_controls_v2`, `ido_management_ops.user_experience`, and `ido_agent_runtime.reserve_generation_funding`.

## Installation Command (on `ido_production` after `20261210` & `install-designer-funding.sql`)
```bash
psql -v expected_db=ido_production \
     -v web_role=<production_web_role> \
     -v operations_role=<production_operations_role> \
     -f ops/production-daily-quota-20261212/upgrade.sql
```
