\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
SELECT
  set_config('ido.dq_target', :'expected_db', true),
  set_config('ido.dq_web', :'web_role', true),
  set_config('ido.dq_ops', :'operations_role', true) \gset

DO $guard$
BEGIN
  IF current_database() <> current_setting('ido.dq_target')
     OR to_regnamespace('ido_trust') IS NULL
     OR to_regnamespace('ido_management_ops') IS NULL
     OR to_regclass('public.trust_ai_quota_settings') IS NULL
     OR to_regclass('public.user_risk_controls') IS NULL
  THEN
    RAISE EXCEPTION 'Wrong installation target for production-daily-quota-20261212';
  END IF;
END $guard$;

-- 1. Additive schema upgrade (strictly non-destructive; preserves legacy columns & frozen baselines)
ALTER TABLE public.trust_ai_quota_settings
  ADD COLUMN IF NOT EXISTS unverified_daily_limit integer NOT NULL DEFAULT 15 CHECK (unverified_daily_limit BETWEEN 0 AND 10000),
  ADD COLUMN IF NOT EXISTS verified_daily_limit integer NOT NULL DEFAULT 30 CHECK (verified_daily_limit BETWEEN 0 AND 10000),
  ADD COLUMN IF NOT EXISTS buyer_daily_limit integer NOT NULL DEFAULT 50 CHECK (buyer_daily_limit BETWEEN 0 AND 10000),
  ADD COLUMN IF NOT EXISTS vip_daily_limit integer NOT NULL DEFAULT 100 CHECK (vip_daily_limit BETWEEN 0 AND 10000),
  ADD COLUMN IF NOT EXISTS zero_order_window_days integer NOT NULL DEFAULT 30 CHECK (zero_order_window_days BETWEEN 1 AND 365),
  ADD COLUMN IF NOT EXISTS unverified_zero_order_real_name_threshold integer NOT NULL DEFAULT 45 CHECK (unverified_zero_order_real_name_threshold BETWEEN 0 AND 100000),
  ADD COLUMN IF NOT EXISTS verified_zero_order_risk_alert_threshold integer NOT NULL DEFAULT 150 CHECK (verified_zero_order_risk_alert_threshold BETWEEN 0 AND 100000),
  ADD COLUMN IF NOT EXISTS auto_degrade_zero_order_risk boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS risk_degraded_daily_limit integer NOT NULL DEFAULT 5 CHECK (risk_degraded_daily_limit BETWEEN 0 AND 1000),
  ADD COLUMN IF NOT EXISTS buyer_alert_usage_percent integer NOT NULL DEFAULT 80 CHECK (buyer_alert_usage_percent BETWEEN 50 AND 100);

DO $chk$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.trust_ai_quota_settings'::regclass
      AND conname = 'trust_ai_quota_daily_order_chk'
  ) THEN
    ALTER TABLE public.trust_ai_quota_settings
      ADD CONSTRAINT trust_ai_quota_daily_order_chk
      CHECK (
        verified_daily_limit >= unverified_daily_limit
        AND buyer_daily_limit >= verified_daily_limit
        AND vip_daily_limit >= buyer_daily_limit
      );
  END IF;
END $chk$;

INSERT INTO public.trust_ai_quota_settings(
  singleton, unverified_monthly_limit, verified_monthly_limit,
  unverified_daily_limit, verified_daily_limit, buyer_daily_limit, vip_daily_limit
) VALUES (true, 15, 30, 15, 30, 50, 100)
ON CONFLICT (singleton) DO NOTHING;

-- Sync untouched default singleton from legacy 10/30 to new daily default 15/30/50/100.
UPDATE public.trust_ai_quota_settings
SET unverified_monthly_limit = 15,
    unverified_daily_limit = 15,
    verified_monthly_limit = 30,
    verified_daily_limit = 30,
    buyer_daily_limit = 50,
    vip_daily_limit = 100
WHERE singleton = true
  AND version = 1
  AND unverified_monthly_limit = 10
  AND verified_monthly_limit = 30;

ALTER TABLE public.user_risk_controls
  ADD COLUMN IF NOT EXISTS ai_quota_tier text NOT NULL DEFAULT 'auto'
    CHECK (ai_quota_tier IN ('auto', 'unverified', 'verified', 'buyer', 'vip', 'restricted')),
  ADD COLUMN IF NOT EXISTS ai_daily_limit_override integer
    CHECK (ai_daily_limit_override IS NULL OR ai_daily_limit_override BETWEEN 0 AND 10000),
  ADD COLUMN IF NOT EXISTS ai_risk_exempt boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.trust_ai_quota_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('zero_order_risk', 'buyer_quota_boost')),
  alert_day date NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'handled', 'dismissed')),
  tier text NOT NULL CHECK (tier IN ('unverified', 'verified', 'buyer', 'vip', 'restricted')),
  daily_used integer NOT NULL DEFAULT 0 CHECK (daily_used >= 0),
  daily_limit integer NOT NULL DEFAULT 0 CHECK (daily_limit >= 0),
  window_used integer NOT NULL DEFAULT 0 CHECK (window_used >= 0),
  valid_paid_orders integer NOT NULL DEFAULT 0 CHECK (valid_paid_orders >= 0),
  paid_amount_fen bigint NOT NULL DEFAULT 0 CHECK (paid_amount_fen >= 0),
  message text NOT NULL DEFAULT '',
  handled_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  handled_at timestamptz,
  handle_action text CHECK (handle_action IS NULL OR handle_action IN ('upgrade_vip', 'custom_limit', 'degrade_risk', 'exempt_risk', 'dismiss')),
  handle_note text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, kind, alert_day)
);
CREATE INDEX IF NOT EXISTS idx_trust_ai_quota_alerts_status_created
  ON public.trust_ai_quota_alerts(status, kind, updated_at DESC, id DESC);
ALTER TABLE public.trust_ai_quota_alerts ENABLE ROW LEVEL SECURITY;

-- 2. Single authoritative owner-only evaluator for 4-tier daily quotas & zero-order risk rules
CREATE OR REPLACE FUNCTION ido_trust.eval_user_ai_quota(target_user uuid, instant timestamptz DEFAULT clock_timestamp())
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $fn$
DECLARE
  cfg public.trust_ai_quota_settings%ROWTYPE;
  id_row public.user_identity_verifications%ROWTYPE;
  rc_row public.user_risk_controls%ROWTYPE;
  unverified_daily integer := 15;
  verified_daily integer := 30;
  buyer_daily integer := 50;
  vip_daily integer := 100;
  window_days integer := 30;
  unverified_zero_thr integer := 45;
  verified_zero_thr integer := 150;
  auto_degrade boolean := false;
  degraded_limit integer := 5;
  buyer_alert_pct integer := 80;
  is_l2 boolean := false;
  valid_orders integer := 0;
  paid_fen bigint := 0;
  is_buyer boolean := false;
  day_start timestamptz;
  next_day_start timestamptz;
  window_start timestamptz;
  day_label text;
  month_label text;
  daily_used integer := 0;
  window_used integer := 0;
  tier_override text := 'auto';
  limit_override integer := NULL;
  risk_exempt boolean := false;
  eff_tier text := 'unverified';
  tier_label text := 'L1 未实名体验';
  base_limit integer := 15;
  eff_limit integer := 15;
  eff_remaining integer := 15;
  require_rn boolean := false;
  zero_order_flagged boolean := false;
  risk_degraded boolean := false;
  can_upgrade_rn boolean := false;
  buyer_cutoff integer := 0;
  alert_buyer boolean := false;
BEGIN
  IF target_user IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO cfg FROM public.trust_ai_quota_settings WHERE singleton = true;
  IF FOUND THEN
    unverified_daily := coalesce(cfg.unverified_daily_limit, cfg.unverified_monthly_limit, 15);
    verified_daily := coalesce(cfg.verified_daily_limit, cfg.verified_monthly_limit, 30);
    buyer_daily := coalesce(cfg.buyer_daily_limit, 50);
    vip_daily := coalesce(cfg.vip_daily_limit, 100);
    window_days := coalesce(cfg.zero_order_window_days, 30);
    unverified_zero_thr := coalesce(cfg.unverified_zero_order_real_name_threshold, 45);
    verified_zero_thr := coalesce(cfg.verified_zero_order_risk_alert_threshold, 150);
    auto_degrade := coalesce(cfg.auto_degrade_zero_order_risk, false);
    degraded_limit := coalesce(cfg.risk_degraded_daily_limit, 5);
    buyer_alert_pct := coalesce(cfg.buyer_alert_usage_percent, 80);
  END IF;

  SELECT * INTO id_row FROM public.user_identity_verifications
  WHERE user_id = target_user AND status = 'approved'
  ORDER BY reviewed_at DESC NULLS LAST, updated_at DESC LIMIT 1;
  is_l2 := FOUND;

  SELECT * INTO rc_row FROM public.user_risk_controls WHERE user_id = target_user;
  IF FOUND THEN
    tier_override := coalesce(rc_row.ai_quota_tier, 'auto');
    limit_override := rc_row.ai_daily_limit_override;
    risk_exempt := coalesce(rc_row.ai_risk_exempt, false);
  END IF;

  SELECT count(*)::integer, coalesce(sum(round(o.total * 100)::bigint), 0)::bigint
  INTO valid_orders, paid_fen
  FROM public.orders o
  WHERE o.user_id = target_user
    AND o.payment_status = 'paid'
    AND o.status NOT IN ('pending_payment', 'cancelled', 'refunded')
    AND NOT EXISTS (
      SELECT 1 FROM public.after_sale_requests ar
      WHERE ar.order_id = o.id
        AND ar.request_type IN ('cancel_refund', 'refund_only', 'return_refund')
        AND ar.status NOT IN ('rejected', 'withdrawn')
        AND coalesce(ar.approved_amount, ar.requested_amount) >= o.total
    );
  is_buyer := valid_orders >= 1;

  day_start := date_trunc('day', instant AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai';
  next_day_start := (date_trunc('day', instant AT TIME ZONE 'Asia/Shanghai') + interval '1 day') AT TIME ZONE 'Asia/Shanghai';
  window_start := instant - make_interval(days => window_days);
  day_label := to_char(instant AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD');
  month_label := to_char(instant AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM');

  IF to_regclass('ai_experience_runtime.reservations') IS NOT NULL THEN
    IF is_l2 THEN
      SELECT
        count(DISTINCT r.generation_id) FILTER (WHERE r.admitted_at >= day_start)::integer,
        count(DISTINCT r.generation_id) FILTER (WHERE r.admitted_at >= window_start)::integer
      INTO daily_used, window_used
      FROM ai_experience_runtime.reservations r
      WHERE r.source = 'daily'
        AND r.state <> 'released'
        AND r.admitted_at >= least(day_start, window_start)
        AND NOT EXISTS (
          SELECT 1 FROM public.ai_generation_jobs j
          WHERE j.id = r.generation_id AND j.status IN ('cancelled', 'failed')
        )
        AND (
          r.user_id = target_user
          OR r.user_id IN (
            SELECT v.user_id FROM public.user_identity_verifications v
            WHERE v.id_number_hash = id_row.id_number_hash AND v.status = 'approved'
          )
        );
    ELSE
      SELECT
        count(DISTINCT r.generation_id) FILTER (WHERE r.admitted_at >= day_start)::integer,
        count(DISTINCT r.generation_id) FILTER (WHERE r.admitted_at >= window_start)::integer
      INTO daily_used, window_used
      FROM ai_experience_runtime.reservations r
      WHERE r.user_id = target_user
        AND r.source = 'daily'
        AND r.state <> 'released'
        AND r.admitted_at >= least(day_start, window_start)
        AND NOT EXISTS (
          SELECT 1 FROM public.ai_generation_jobs j
          WHERE j.id = r.generation_id AND j.status IN ('cancelled', 'failed')
        );
    END IF;
  END IF;

  IF tier_override = 'restricted' THEN
    eff_tier := 'restricted';
    base_limit := coalesce(limit_override, degraded_limit);
  ELSIF tier_override = 'vip' THEN
    eff_tier := 'vip';
    base_limit := coalesce(limit_override, vip_daily);
  ELSIF tier_override = 'buyer' THEN
    eff_tier := 'buyer';
    base_limit := coalesce(limit_override, buyer_daily);
  ELSIF tier_override = 'verified' THEN
    eff_tier := 'verified';
    base_limit := coalesce(limit_override, verified_daily);
  ELSIF tier_override = 'unverified' THEN
    eff_tier := 'unverified';
    base_limit := coalesce(limit_override, unverified_daily);
  ELSIF is_buyer THEN
    eff_tier := 'buyer';
    base_limit := coalesce(limit_override, buyer_daily);
  ELSIF is_l2 THEN
    eff_tier := 'verified';
    base_limit := coalesce(limit_override, verified_daily);
  ELSE
    eff_tier := 'unverified';
    base_limit := coalesce(limit_override, unverified_daily);
  END IF;

  eff_limit := base_limit;
  risk_degraded := (eff_tier = 'restricted');

  IF NOT is_buyer AND NOT risk_exempt AND eff_tier NOT IN ('vip', 'buyer') THEN
    IF NOT is_l2 AND eff_tier = 'unverified' AND unverified_zero_thr > 0 AND window_used >= unverified_zero_thr THEN
      require_rn := true;
    ELSIF is_l2 AND eff_tier = 'verified' AND verified_zero_thr > 0 AND window_used >= verified_zero_thr THEN
      zero_order_flagged := true;
      IF auto_degrade AND limit_override IS NULL THEN
        eff_tier := 'restricted';
        risk_degraded := true;
        eff_limit := least(base_limit, degraded_limit);
      END IF;
    END IF;
  END IF;

  tier_label := CASE eff_tier
    WHEN 'unverified' THEN 'L1 未实名体验'
    WHEN 'verified' THEN 'L2 已实名用户'
    WHEN 'buyer' THEN 'L3 真实下单用户'
    WHEN 'vip' THEN 'L4 核心 VIP 客户'
    ELSE '风控限流档'
  END;

  eff_remaining := CASE WHEN require_rn THEN 0 ELSE greatest(0, eff_limit - daily_used) END;
  can_upgrade_rn := (NOT is_l2) AND (require_rn OR (NOT is_buyer AND verified_daily > eff_limit));
  buyer_cutoff := CASE WHEN eff_limit > 0 THEN greatest(1, ceil((eff_limit::numeric * buyer_alert_pct::numeric) / 100.0)::integer) ELSE 0 END;
  alert_buyer := is_buyer AND eff_limit > 0 AND daily_used >= buyer_cutoff;

  RETURN jsonb_build_object(
    'level', CASE WHEN is_l2 THEN 'L2' ELSE 'L1' END,
    'tier', eff_tier,
    'tier_label', tier_label,
    'daily_limit', eff_limit,
    'daily_used', daily_used,
    'daily_remaining', eff_remaining,
    'day', day_label,
    'resets_at', to_char(next_day_start AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'unverified_daily_limit', unverified_daily,
    'verified_daily_limit', verified_daily,
    'buyer_daily_limit', buyer_daily,
    'vip_daily_limit', vip_daily,
    'valid_paid_orders', valid_orders,
    'paid_amount_fen', paid_fen,
    'window_days', window_days,
    'window_used', window_used,
    'is_buyer', is_buyer,
    'requires_real_name_for_quota', require_rn,
    'zero_order_risk_flagged', zero_order_flagged,
    'risk_degraded', risk_degraded,
    'can_upgrade_by_real_name', can_upgrade_rn,
    'should_alert_zero_order_risk', zero_order_flagged,
    'should_alert_buyer_boost', alert_buyer,
    'ai_quota_tier_override', tier_override,
    'ai_daily_limit_override', limit_override,
    'ai_risk_exempt', risk_exempt,
    'verified_zero_order_risk_alert_threshold', verified_zero_thr,
    'buyer_alert_usage_percent', buyer_alert_pct,
    'monthly_limit', eff_limit,
    'monthly_used', daily_used,
    'monthly_remaining', eff_remaining,
    'unverified_monthly_limit', unverified_daily,
    'verified_monthly_limit', verified_daily,
    'month', month_label
  );
END $fn$;

-- Internal owner-only alert upsert helper (server-side verified; never trusts client counters)
CREATE OR REPLACE FUNCTION ido_trust.upsert_user_ai_quota_alerts(target_user uuid, used_delta integer DEFAULT 0, hit_limit boolean DEFAULT false, instant timestamptz DEFAULT clock_timestamp())
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $fn$
DECLARE
  q jsonb;
  delta_n integer := greatest(0, coalesce(used_delta, 0));
  d_used integer;
  d_limit integer;
  w_used integer;
  w_days integer;
  v_orders integer;
  p_fen bigint;
  b_pct integer;
  b_cutoff integer;
  ver_thr integer;
  emit_zero_risk boolean := false;
  day_val date;
  tier_val text;
  msg text;
BEGIN
  q := ido_trust.eval_user_ai_quota(target_user, instant);
  IF q IS NULL THEN RETURN; END IF;
  d_used := coalesce((q->>'daily_used')::integer, 0) + delta_n;
  d_limit := coalesce((q->>'daily_limit')::integer, 0);
  w_used := coalesce((q->>'window_used')::integer, 0) + delta_n;
  w_days := coalesce((q->>'window_days')::integer, 30);
  v_orders := coalesce((q->>'valid_paid_orders')::integer, 0);
  p_fen := coalesce((q->>'paid_amount_fen')::bigint, 0);
  b_pct := coalesce((q->>'buyer_alert_usage_percent')::integer, 80);
  ver_thr := coalesce((q->>'verified_zero_order_risk_alert_threshold')::integer, 150);
  day_val := (q->>'day')::date;
  tier_val := coalesce(q->>'tier', 'verified');

  emit_zero_risk := ((q->>'zero_order_risk_flagged')::boolean IS TRUE)
    OR (
      (q->>'level') = 'L2'
      AND coalesce((q->>'is_buyer')::boolean, false) IS FALSE
      AND coalesce((q->>'ai_risk_exempt')::boolean, false) IS FALSE
      AND tier_val NOT IN ('vip', 'buyer')
      AND ver_thr > 0
      AND w_used >= ver_thr
    );

  IF emit_zero_risk THEN
    msg := '实名用户近 ' || w_days || ' 天免费生图 ' || w_used || ' 次且无有效支付订单，已触发只生图未下单风控提示';
    INSERT INTO public.trust_ai_quota_alerts(
      user_id, kind, alert_day, status, tier, daily_used, daily_limit, window_used, valid_paid_orders, paid_amount_fen, message
    ) VALUES (
      target_user, 'zero_order_risk', day_val, 'open', tier_val, d_used, d_limit, w_used, v_orders, p_fen, msg
    ) ON CONFLICT (user_id, kind, alert_day) DO UPDATE SET
      tier = excluded.tier,
      daily_used = greatest(public.trust_ai_quota_alerts.daily_used, excluded.daily_used),
      daily_limit = excluded.daily_limit,
      window_used = greatest(public.trust_ai_quota_alerts.window_used, excluded.window_used),
      valid_paid_orders = excluded.valid_paid_orders,
      paid_amount_fen = excluded.paid_amount_fen,
      message = excluded.message,
      updated_at = now();
  END IF;

  b_cutoff := CASE WHEN d_limit > 0 THEN greatest(1, ceil((d_limit::numeric * b_pct::numeric) / 100.0)::integer) ELSE 0 END;
  IF (q->>'is_buyer')::boolean IS TRUE AND (hit_limit IS TRUE OR (d_limit > 0 AND d_used >= b_cutoff)) THEN
    msg := '真实下单用户（' || v_orders || ' 笔有效订单，实付 ¥' || to_char(p_fen::numeric / 100.0, 'FM999999990.00') || '）今日免费 AI 已用 ' || d_used || '/' || d_limit || ' 次，建议评估提额或升级 VIP';
    INSERT INTO public.trust_ai_quota_alerts(
      user_id, kind, alert_day, status, tier, daily_used, daily_limit, window_used, valid_paid_orders, paid_amount_fen, message
    ) VALUES (
      target_user, 'buyer_quota_boost', day_val, 'open', tier_val, d_used, d_limit, w_used, v_orders, p_fen, msg
    ) ON CONFLICT (user_id, kind, alert_day) DO UPDATE SET
      tier = excluded.tier,
      daily_used = greatest(public.trust_ai_quota_alerts.daily_used, excluded.daily_used),
      daily_limit = excluded.daily_limit,
      window_used = greatest(public.trust_ai_quota_alerts.window_used, excluded.window_used),
      valid_paid_orders = excluded.valid_paid_orders,
      paid_amount_fen = excluded.paid_amount_fen,
      message = excluded.message,
      updated_at = now();
  END IF;
END $fn$;

-- 3. Consumer-facing restricted functions
CREATE OR REPLACE FUNCTION ido_trust.consumer_ai_quota_status()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $fn$
DECLARE
  actor uuid := nullif(current_setting('app.account_id', true), '')::uuid;
BEGIN
  IF actor IS NULL THEN RETURN NULL; END IF;
  RETURN ido_trust.eval_user_ai_quota(actor, clock_timestamp());
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.record_ai_quota_alert(
  kind_in text, tier_in text, daily_used_in integer, daily_limit_in integer,
  window_used_in integer, valid_paid_orders_in integer, paid_amount_fen_in bigint, message_in text
) RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $fn$
DECLARE
  actor uuid := nullif(current_setting('app.account_id', true), '')::uuid;
  now_ts timestamptz := clock_timestamp();
  q jsonb;
  actually_hit_limit boolean := false;
BEGIN
  IF actor IS NULL OR kind_in NOT IN ('zero_order_risk', 'buyer_quota_boost') THEN RETURN; END IF;
  q := ido_trust.eval_user_ai_quota(actor, now_ts);
  IF q IS NULL THEN RETURN; END IF;
  actually_hit_limit := (kind_in = 'buyer_quota_boost') AND coalesce((q->>'daily_remaining')::integer, 1) <= 0;
  PERFORM ido_trust.upsert_user_ai_quota_alerts(actor, 0, actually_hit_limit, now_ts);
END $fn$;

-- 4. Platform Admin restricted functions
CREATE OR REPLACE FUNCTION ido_trust.admin_get_ai_quota()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $fn$
DECLARE
  scope text := current_setting('ido.book.scope', true);
  cfg public.trust_ai_quota_settings%ROWTYPE;
BEGIN
  IF scope NOT IN ('platform.ai.read', 'platform.ai.manage')
     OR NOT EXISTS (SELECT 1 FROM ido_management_ops.platform_actor(scope)) THEN
    RAISE insufficient_privilege;
  END IF;
  SELECT * INTO cfg FROM public.trust_ai_quota_settings WHERE singleton = true;
  RETURN jsonb_build_object(
    'unverified_daily_limit', coalesce(cfg.unverified_daily_limit, cfg.unverified_monthly_limit, 15),
    'verified_daily_limit', coalesce(cfg.verified_daily_limit, cfg.verified_monthly_limit, 30),
    'buyer_daily_limit', coalesce(cfg.buyer_daily_limit, 50),
    'vip_daily_limit', coalesce(cfg.vip_daily_limit, 100),
    'zero_order_window_days', coalesce(cfg.zero_order_window_days, 30),
    'unverified_zero_order_real_name_threshold', coalesce(cfg.unverified_zero_order_real_name_threshold, 45),
    'verified_zero_order_risk_alert_threshold', coalesce(cfg.verified_zero_order_risk_alert_threshold, 150),
    'auto_degrade_zero_order_risk', coalesce(cfg.auto_degrade_zero_order_risk, false),
    'risk_degraded_daily_limit', coalesce(cfg.risk_degraded_daily_limit, 5),
    'buyer_alert_usage_percent', coalesce(cfg.buyer_alert_usage_percent, 80),
    'unverified_monthly_limit', coalesce(cfg.unverified_daily_limit, cfg.unverified_monthly_limit, 15),
    'verified_monthly_limit', coalesce(cfg.verified_daily_limit, cfg.verified_monthly_limit, 30),
    'version', coalesce(cfg.version, 1),
    'updated_at', coalesce(cfg.updated_at, statement_timestamp())
  );
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.admin_update_ai_quota_v2(
  payload jsonb, expected_ver integer, reason_in text, idem uuid, fp text
) RETURNS TABLE(outcome text, snapshot jsonb) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $fn$
DECLARE
  actor uuid;
  old_row public.trust_ai_quota_settings%ROWTYPE;
  new_row public.trust_ai_quota_settings%ROWTYPE;
  audit_key text;
  prior jsonb;
  snap jsonb;
  v_unverified integer;
  v_verified integer;
  v_buyer integer;
  v_vip integer;
  v_window integer;
  v_unv_thr integer;
  v_ver_thr integer;
  v_auto_deg boolean;
  v_deg_lim integer;
  v_buy_pct integer;
BEGIN
  SELECT actor_id INTO actor FROM ido_management_ops.platform_actor('platform.ai.manage');
  IF actor IS NULL THEN RAISE insufficient_privilege; END IF;
  IF idem IS NULL OR coalesce(fp, '') !~ '^[a-f0-9]{64}$' OR payload IS NULL OR jsonb_typeof(payload) <> 'object' THEN
    RAISE invalid_parameter_value;
  END IF;
  v_unverified := (payload->>'unverified_daily_limit')::integer;
  v_verified := (payload->>'verified_daily_limit')::integer;
  v_buyer := (payload->>'buyer_daily_limit')::integer;
  v_vip := (payload->>'vip_daily_limit')::integer;
  v_window := (payload->>'zero_order_window_days')::integer;
  v_unv_thr := (payload->>'unverified_zero_order_real_name_threshold')::integer;
  v_ver_thr := (payload->>'verified_zero_order_risk_alert_threshold')::integer;
  v_auto_deg := coalesce((payload->>'auto_degrade_zero_order_risk')::boolean, false);
  v_deg_lim := (payload->>'risk_degraded_daily_limit')::integer;
  v_buy_pct := (payload->>'buyer_alert_usage_percent')::integer;

  IF v_unverified NOT BETWEEN 0 AND 10000
     OR v_verified NOT BETWEEN v_unverified AND 10000
     OR v_buyer NOT BETWEEN v_verified AND 10000
     OR v_vip NOT BETWEEN v_buyer AND 10000
     OR v_window NOT BETWEEN 1 AND 365
     OR v_unv_thr NOT BETWEEN 0 AND 100000
     OR v_ver_thr NOT BETWEEN 0 AND 100000
     OR v_deg_lim NOT BETWEEN 0 AND 1000
     OR v_buy_pct NOT BETWEEN 50 AND 100
  THEN
    RAISE invalid_parameter_value;
  END IF;

  audit_key := 'trust-ai-quota:' || actor || ':' || idem;
  PERFORM pg_advisory_xact_lock(hashtextextended(audit_key, 0));
  SELECT metadata INTO prior FROM public.platform_admin_audit_events WHERE source_event_key = audit_key;
  IF FOUND THEN
    IF prior->>'fingerprint' IS DISTINCT FROM fp THEN RETURN QUERY SELECT 'conflict'::text, NULL::jsonb;
    ELSE RETURN QUERY SELECT 'replay'::text, prior->'snapshot'; END IF;
    RETURN;
  END IF;

  SELECT * INTO old_row FROM public.trust_ai_quota_settings WHERE singleton = true FOR UPDATE;
  IF NOT FOUND OR old_row.version <> expected_ver THEN RETURN QUERY SELECT 'stale'::text, NULL::jsonb; RETURN; END IF;

  UPDATE public.trust_ai_quota_settings
  SET unverified_monthly_limit = v_unverified,
      verified_monthly_limit = v_verified,
      unverified_daily_limit = v_unverified,
      verified_daily_limit = v_verified,
      buyer_daily_limit = v_buyer,
      vip_daily_limit = v_vip,
      zero_order_window_days = v_window,
      unverified_zero_order_real_name_threshold = v_unv_thr,
      verified_zero_order_risk_alert_threshold = v_ver_thr,
      auto_degrade_zero_order_risk = v_auto_deg,
      risk_degraded_daily_limit = v_deg_lim,
      buyer_alert_usage_percent = v_buy_pct,
      version = version + 1,
      updated_by = actor,
      updated_at = now()
  WHERE singleton = true RETURNING * INTO new_row;

  snap := jsonb_build_object(
    'unverified_daily_limit', new_row.unverified_daily_limit,
    'verified_daily_limit', new_row.verified_daily_limit,
    'buyer_daily_limit', new_row.buyer_daily_limit,
    'vip_daily_limit', new_row.vip_daily_limit,
    'zero_order_window_days', new_row.zero_order_window_days,
    'unverified_zero_order_real_name_threshold', new_row.unverified_zero_order_real_name_threshold,
    'verified_zero_order_risk_alert_threshold', new_row.verified_zero_order_risk_alert_threshold,
    'auto_degrade_zero_order_risk', new_row.auto_degrade_zero_order_risk,
    'risk_degraded_daily_limit', new_row.risk_degraded_daily_limit,
    'buyer_alert_usage_percent', new_row.buyer_alert_usage_percent,
    'unverified_monthly_limit', new_row.unverified_daily_limit,
    'verified_monthly_limit', new_row.verified_daily_limit,
    'version', new_row.version,
    'updated_at', new_row.updated_at
  );
  INSERT INTO public.platform_admin_audit_events(actor_id, permission, action, resource_type, resource_id, source_event_key, reason, before_state, after_state, metadata)
  VALUES (actor, 'platform.ai.manage', 'trust.ai_quota.update', 'trust_ai_quota', 'global', audit_key, reason_in, to_jsonb(old_row), snap, jsonb_build_object('fingerprint', fp, 'snapshot', snap));
  RETURN QUERY SELECT 'ok'::text, snap;
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.admin_list_ai_quota_alerts(kind_filter text DEFAULT 'all', status_filter text DEFAULT 'all', max_rows integer DEFAULT 50)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $fn$
DECLARE
  scope text := current_setting('ido.book.scope', true);
  items_json jsonb;
  open_buyer integer := 0;
  open_risk integer := 0;
BEGIN
  IF scope NOT IN ('platform.ai.read', 'platform.ai.manage')
     OR NOT EXISTS (SELECT 1 FROM ido_management_ops.platform_actor(scope)) THEN
    RAISE insufficient_privilege;
  END IF;
  SELECT
    count(*) FILTER (WHERE status = 'open' AND kind = 'buyer_quota_boost')::integer,
    count(*) FILTER (WHERE status = 'open' AND kind = 'zero_order_risk')::integer
  INTO open_buyer, open_risk
  FROM public.trust_ai_quota_alerts;

  SELECT coalesce(jsonb_agg(item ORDER BY ord_status, ord_updated DESC, ord_id DESC), '[]'::jsonb)
  INTO items_json
  FROM (
    SELECT
      jsonb_build_object(
        'id', a.id, 'user_id', a.user_id, 'display_name', coalesce(p.display_name, ''),
        'kind', a.kind, 'alert_day', to_char(a.alert_day, 'YYYY-MM-DD'),
        'status', a.status, 'tier', a.tier,
        'daily_used', a.daily_used, 'daily_limit', a.daily_limit,
        'window_used', a.window_used, 'valid_paid_orders', a.valid_paid_orders,
        'paid_amount_fen', a.paid_amount_fen, 'message', a.message,
        'handle_action', a.handle_action, 'handle_note', a.handle_note,
        'handled_at', a.handled_at, 'version', a.version,
        'created_at', a.created_at, 'updated_at', a.updated_at
      ) AS item,
      CASE a.status WHEN 'open' THEN 0 WHEN 'handled' THEN 1 ELSE 2 END AS ord_status,
      a.updated_at AS ord_updated,
      a.id AS ord_id
    FROM public.trust_ai_quota_alerts a
    LEFT JOIN public.profiles p ON p.id = a.user_id
    WHERE (kind_filter = 'all' OR a.kind = kind_filter)
      AND (status_filter = 'all' OR a.status = status_filter)
    ORDER BY ord_status, a.updated_at DESC, a.id DESC
    LIMIT greatest(1, least(coalesce(max_rows, 50), 100))
  ) rows;

  RETURN jsonb_build_object(
    'items', items_json,
    'counts', jsonb_build_object(
      'open_buyer_boost', open_buyer,
      'open_zero_order_risk', open_risk,
      'open_total', open_buyer + open_risk
    )
  );
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.admin_handle_ai_quota_alert(
  alert_id uuid, action_in text, daily_limit_in integer, reason_in text, expected_ver integer, idem uuid, fp text
) RETURNS TABLE(outcome text, item jsonb) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $fn$
DECLARE
  actor uuid;
  rec public.trust_ai_quota_alerts%ROWTYPE;
  updated public.trust_ai_quota_alerts%ROWTYPE;
  cfg public.trust_ai_quota_settings%ROWTYPE;
  user_name text := '';
  audit_key text;
  prior jsonb;
  snap jsonb;
  next_status text;
BEGIN
  SELECT actor_id INTO actor FROM ido_management_ops.platform_actor('platform.ai.manage');
  IF actor IS NULL THEN RAISE insufficient_privilege; END IF;
  IF alert_id IS NULL OR idem IS NULL OR coalesce(fp, '') !~ '^[a-f0-9]{64}$'
     OR action_in NOT IN ('upgrade_vip', 'custom_limit', 'degrade_risk', 'exempt_risk', 'dismiss')
     OR (daily_limit_in IS NOT NULL AND daily_limit_in NOT BETWEEN 0 AND 10000)
     OR (action_in = 'custom_limit' AND daily_limit_in IS NULL)
  THEN
    RAISE invalid_parameter_value;
  END IF;

  audit_key := 'trust-ai-quota-alert:' || actor || ':' || idem;
  PERFORM pg_advisory_xact_lock(hashtextextended(audit_key, 0));
  SELECT metadata INTO prior FROM public.platform_admin_audit_events WHERE source_event_key = audit_key;
  IF FOUND THEN
    IF prior->>'fingerprint' IS DISTINCT FROM fp THEN RETURN QUERY SELECT 'conflict'::text, NULL::jsonb;
    ELSE RETURN QUERY SELECT 'replay'::text, prior->'item'; END IF;
    RETURN;
  END IF;

  SELECT * INTO rec FROM public.trust_ai_quota_alerts WHERE id = alert_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'missing'::text, NULL::jsonb; RETURN; END IF;
  IF rec.version <> expected_ver THEN RETURN QUERY SELECT 'stale'::text, NULL::jsonb; RETURN; END IF;

  SELECT coalesce(p.display_name, '') INTO user_name FROM public.profiles p WHERE p.id = rec.user_id;
  SELECT * INTO cfg FROM public.trust_ai_quota_settings WHERE singleton = true;

  IF action_in <> 'dismiss' THEN
    INSERT INTO public.user_risk_controls(user_id) VALUES (rec.user_id) ON CONFLICT (user_id) DO NOTHING;
    IF action_in = 'upgrade_vip' THEN
      UPDATE public.user_risk_controls
      SET ai_quota_tier = 'vip',
          ai_daily_limit_override = daily_limit_in,
          ai_risk_exempt = true,
          risk_note = CASE WHEN coalesce(reason_in, '') <> '' THEN reason_in ELSE risk_note END,
          version = version + 1, updated_by = actor, updated_at = now()
      WHERE user_id = rec.user_id;
    ELSIF action_in = 'custom_limit' THEN
      UPDATE public.user_risk_controls
      SET ai_daily_limit_override = daily_limit_in,
          ai_quota_tier = CASE WHEN ai_quota_tier = 'restricted' THEN 'buyer' ELSE ai_quota_tier END,
          risk_note = CASE WHEN coalesce(reason_in, '') <> '' THEN reason_in ELSE risk_note END,
          version = version + 1, updated_by = actor, updated_at = now()
      WHERE user_id = rec.user_id;
    ELSIF action_in = 'degrade_risk' THEN
      UPDATE public.user_risk_controls
      SET ai_quota_tier = 'restricted',
          ai_daily_limit_override = coalesce(daily_limit_in, cfg.risk_degraded_daily_limit, 5),
          ai_risk_exempt = false,
          risk_note = CASE WHEN coalesce(reason_in, '') <> '' THEN reason_in ELSE risk_note END,
          version = version + 1, updated_by = actor, updated_at = now()
      WHERE user_id = rec.user_id;
    ELSIF action_in = 'exempt_risk' THEN
      UPDATE public.user_risk_controls
      SET ai_risk_exempt = true,
          ai_quota_tier = CASE WHEN ai_quota_tier = 'restricted' THEN 'auto' ELSE ai_quota_tier END,
          ai_daily_limit_override = CASE WHEN ai_quota_tier = 'restricted' THEN NULL ELSE ai_daily_limit_override END,
          risk_note = CASE WHEN coalesce(reason_in, '') <> '' THEN reason_in ELSE risk_note END,
          version = version + 1, updated_by = actor, updated_at = now()
      WHERE user_id = rec.user_id;
    END IF;
  END IF;

  next_status := CASE WHEN action_in = 'dismiss' THEN 'dismissed' ELSE 'handled' END;
  UPDATE public.trust_ai_quota_alerts
  SET status = next_status,
      handled_by = actor,
      handled_at = now(),
      handle_action = action_in,
      handle_note = coalesce(reason_in, ''),
      version = version + 1,
      updated_at = now()
  WHERE id = alert_id RETURNING * INTO updated;

  snap := jsonb_build_object(
    'id', updated.id, 'user_id', updated.user_id, 'display_name', user_name,
    'kind', updated.kind, 'alert_day', to_char(updated.alert_day, 'YYYY-MM-DD'),
    'status', updated.status, 'tier', updated.tier,
    'daily_used', updated.daily_used, 'daily_limit', updated.daily_limit,
    'window_used', updated.window_used, 'valid_paid_orders', updated.valid_paid_orders,
    'paid_amount_fen', updated.paid_amount_fen, 'message', updated.message,
    'handle_action', updated.handle_action, 'handle_note', updated.handle_note,
    'handled_at', updated.handled_at, 'version', updated.version,
    'created_at', updated.created_at, 'updated_at', updated.updated_at
  );
  INSERT INTO public.platform_admin_audit_events(actor_id, permission, action, resource_type, resource_id, source_event_key, reason, before_state, after_state, metadata)
  VALUES (actor, 'platform.ai.manage', 'trust.ai_quota_alert.' || action_in, 'trust_ai_quota_alert', alert_id::text, audit_key, coalesce(reason_in, ''), to_jsonb(rec), snap, jsonb_build_object('fingerprint', fp, 'item', snap));
  RETURN QUERY SELECT 'ok'::text, snap;
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.admin_user_trust(target_user uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $fn$
DECLARE
  id_row public.user_identity_verifications%ROWTYPE;
  cr_row public.creator_certifications%ROWTYPE;
  rc_row public.user_risk_controls%ROWTYPE;
  as_30d integer := 0;
  ord_30d integer := 0;
  cancels_24h integer := 0;
  pending_orders integer := 0;
  quota_json jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM ido_management_ops.platform_actor('platform.trust.read')) THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO id_row FROM public.user_identity_verifications WHERE user_id = target_user
  ORDER BY CASE status WHEN 'approved' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, submitted_at DESC LIMIT 1;
  SELECT * INTO cr_row FROM public.creator_certifications WHERE user_id = target_user
  ORDER BY CASE status WHEN 'approved' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, submitted_at DESC LIMIT 1;
  SELECT * INTO rc_row FROM public.user_risk_controls WHERE user_id = target_user;
  SELECT count(*)::integer INTO as_30d FROM public.after_sale_requests WHERE user_id = target_user AND created_at >= now() - interval '30 days' AND status <> 'withdrawn';
  SELECT count(*)::integer INTO ord_30d FROM public.orders WHERE user_id = target_user AND created_at >= now() - interval '30 days' AND payment_status IN ('paid','refunding','refunded');
  SELECT count(*)::integer INTO cancels_24h FROM public.orders WHERE user_id = target_user AND status = 'cancelled' AND coalesce(cancelled_at, updated_at) >= now() - interval '24 hours';
  SELECT count(*)::integer INTO pending_orders FROM public.orders WHERE user_id = target_user AND status = 'pending_payment';
  quota_json := ido_trust.eval_user_ai_quota(target_user, clock_timestamp());
  RETURN jsonb_build_object(
    'user_id', target_user,
    'identity', CASE WHEN id_row.id IS NULL THEN jsonb_build_object('level','L1','status','unverified')
      ELSE jsonb_build_object('id',id_row.id,'level',CASE WHEN id_row.status='approved' THEN 'L2' ELSE 'L1' END,'status',id_row.status,'masked_real_name',id_row.masked_real_name,'masked_id_number',id_row.masked_id_number,'front_file_id',id_row.front_file_id,'back_file_id',id_row.back_file_id,'submitted_at',id_row.submitted_at,'reviewed_at',id_row.reviewed_at,'reject_reason',id_row.reject_reason,'version',id_row.version) END,
    'creator', CASE WHEN cr_row.id IS NULL THEN jsonb_build_object('status','none')
      ELSE jsonb_build_object('id',cr_row.id,'status',cr_row.status,'display_title',cr_row.display_title,'specialties',to_jsonb(cr_row.specialties),'submitted_at',cr_row.submitted_at,'reviewed_at',cr_row.reviewed_at,'version',cr_row.version) END,
    'ai_quota', quota_json,
    'risk_controls', jsonb_build_object(
      'restrict_review_direct', coalesce(rc_row.restrict_review_direct, false),
      'restrict_fast_refund', coalesce(rc_row.restrict_fast_refund, false),
      'restrict_checkout', coalesce(rc_row.restrict_checkout, false),
      'risk_note', coalesce(rc_row.risk_note, ''),
      'ai_quota_tier', coalesce(rc_row.ai_quota_tier, 'auto'),
      'ai_daily_limit_override', rc_row.ai_daily_limit_override,
      'ai_risk_exempt', coalesce(rc_row.ai_risk_exempt, false),
      'version', coalesce(rc_row.version, 1),
      'updated_at', rc_row.updated_at
    ),
    'risk_metrics', jsonb_build_object(
      'after_sales_30d', as_30d,
      'paid_orders_30d', ord_30d,
      'refund_rate_30d', CASE WHEN ord_30d > 0 THEN round((as_30d::numeric / ord_30d::numeric) * 100, 1) ELSE 0 END,
      'cancels_24h', cancels_24h,
      'pending_payment_orders', pending_orders
    )
  );
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.admin_set_user_risk_controls_v2(
  target_user uuid, payload jsonb, expected_ver integer, reason_in text, idem uuid, fp text
) RETURNS TABLE(outcome text, snapshot jsonb) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $fn$
DECLARE
  actor uuid;
  old_row public.user_risk_controls%ROWTYPE;
  new_row public.user_risk_controls%ROWTYPE;
  audit_key text;
  prior jsonb;
  snap jsonb;
  next_tier text;
  next_override integer;
  next_exempt boolean;
BEGIN
  SELECT actor_id INTO actor FROM ido_management_ops.platform_actor('platform.trust.review');
  IF actor IS NULL THEN RAISE insufficient_privilege; END IF;
  IF target_user IS NULL OR idem IS NULL OR coalesce(fp, '') !~ '^[a-f0-9]{64}$' OR payload IS NULL OR jsonb_typeof(payload) <> 'object' THEN
    RAISE invalid_parameter_value;
  END IF;

  audit_key := 'trust-user-risk:' || actor || ':' || idem;
  PERFORM pg_advisory_xact_lock(hashtextextended(audit_key, 0));
  SELECT metadata INTO prior FROM public.platform_admin_audit_events WHERE source_event_key = audit_key;
  IF FOUND THEN
    IF prior->>'fingerprint' IS DISTINCT FROM fp THEN RETURN QUERY SELECT 'conflict'::text, NULL::jsonb;
    ELSE RETURN QUERY SELECT 'replay'::text, prior->'snapshot'; END IF;
    RETURN;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = target_user AND account_domain = 'consumer') THEN
    RETURN QUERY SELECT 'missing'::text, NULL::jsonb;
    RETURN;
  END IF;
  INSERT INTO public.user_risk_controls(user_id) VALUES (target_user) ON CONFLICT (user_id) DO NOTHING;
  SELECT * INTO old_row FROM public.user_risk_controls WHERE user_id = target_user FOR UPDATE;
  IF old_row.version <> expected_ver THEN RETURN QUERY SELECT 'stale'::text, NULL::jsonb; RETURN; END IF;

  next_tier := CASE WHEN payload ? 'ai_quota_tier' THEN coalesce(payload->>'ai_quota_tier', 'auto') ELSE old_row.ai_quota_tier END;
  IF next_tier NOT IN ('auto', 'unverified', 'verified', 'buyer', 'vip', 'restricted') THEN RAISE invalid_parameter_value; END IF;
  next_override := CASE
    WHEN payload ? 'ai_daily_limit_override' THEN
      CASE WHEN jsonb_typeof(payload->'ai_daily_limit_override') = 'null' THEN NULL ELSE (payload->>'ai_daily_limit_override')::integer END
    ELSE old_row.ai_daily_limit_override
  END;
  IF next_override IS NOT NULL AND next_override NOT BETWEEN 0 AND 10000 THEN RAISE invalid_parameter_value; END IF;
  next_exempt := CASE WHEN payload ? 'ai_risk_exempt' THEN coalesce((payload->>'ai_risk_exempt')::boolean, false) ELSE old_row.ai_risk_exempt END;

  UPDATE public.user_risk_controls
  SET restrict_review_direct = coalesce((payload->>'restrict_review_direct')::boolean, false),
      restrict_fast_refund = coalesce((payload->>'restrict_fast_refund')::boolean, false),
      restrict_checkout = coalesce((payload->>'restrict_checkout')::boolean, false),
      risk_note = left(coalesce(payload->>'risk_note', ''), 500),
      ai_quota_tier = next_tier,
      ai_daily_limit_override = next_override,
      ai_risk_exempt = next_exempt,
      version = version + 1,
      updated_by = actor,
      updated_at = now()
  WHERE user_id = target_user RETURNING * INTO new_row;

  snap := jsonb_build_object(
    'restrict_review_direct', new_row.restrict_review_direct,
    'restrict_fast_refund', new_row.restrict_fast_refund,
    'restrict_checkout', new_row.restrict_checkout,
    'risk_note', new_row.risk_note,
    'ai_quota_tier', new_row.ai_quota_tier,
    'ai_daily_limit_override', new_row.ai_daily_limit_override,
    'ai_risk_exempt', new_row.ai_risk_exempt,
    'version', new_row.version,
    'updated_at', new_row.updated_at
  );
  INSERT INTO public.platform_admin_audit_events(actor_id, permission, action, resource_type, resource_id, source_event_key, reason, before_state, after_state, metadata)
  VALUES (actor, 'platform.trust.review', 'trust.user_risk.update', 'user_risk_control', target_user::text, audit_key, reason_in, to_jsonb(old_row), snap, jsonb_build_object('fingerprint', fp, 'snapshot', snap));
  RETURN QUERY SELECT 'ok'::text, snap;
END $fn$;

-- 5. Align ido_management_ops.user_experience with 4-tier daily quotas
CREATE OR REPLACE FUNCTION ido_management_ops.user_experience(target uuid, account_limit integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $fn$
DECLARE
  moment timestamptz := clock_timestamp();
  revision record;
  policy jsonb;
  daily_total integer;
  zone text;
  reset_hour integer;
  starts timestamptz;
  ends timestamptz;
  cycle record;
  used integer;
  bonus integer;
  active integer;
  recent integer;
  first_recent timestamptz;
  last_admission timestamptz;
  cap integer;
  cooldown timestamptz;
  blocked text := NULL;
  retry timestamptz := NULL;
  effective_daily_limit integer;
  effective_daily_remaining integer;
  q jsonb;
BEGIN
  IF to_regnamespace('ai_experience_runtime') IS NULL OR to_regnamespace('ai_experience_policy') IS NULL THEN RETURN NULL; END IF;
  SELECT r.version, r.policy INTO revision FROM ai_experience_policy.releases r
  WHERE r.cancelled_at IS NULL AND r.effective_at <= moment ORDER BY r.effective_at DESC, r.version DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  policy := revision.policy;
  zone := policy#>>'{reset,timezone}';
  reset_hour := (policy#>>'{reset,hour}')::integer;
  daily_total := CASE WHEN policy ? 'daily' THEN (policy#>>'{daily,total}')::integer
    ELSE (policy#>>'{creation,daily}')::integer + (policy#>>'{display,daily}')::integer END;
  IF daily_total IS NULL OR daily_total < 0 OR zone IS NULL OR zone NOT IN ('UTC','Asia/Shanghai')
     OR reset_hour IS NULL OR reset_hour NOT BETWEEN 0 AND 23 THEN RAISE EXCEPTION 'EXPERIENCE_RUNTIME_POLICY_INVALID'; END IF;
  starts := (date_trunc('day', (moment AT TIME ZONE zone) - make_interval(hours => reset_hour)) + make_interval(hours => reset_hour)) AT TIME ZONE zone;
  ends := starts + interval '24 hours';
  SELECT c.starts_at, c.ends_at INTO cycle FROM ai_experience_runtime.cycles c WHERE c.user_id = target;
  IF FOUND AND cycle.ends_at > moment THEN starts := cycle.starts_at; ends := cycle.ends_at;
  ELSIF FOUND AND cycle.ends_at > starts THEN starts := cycle.ends_at; END IF;
  SELECT count(*) INTO used FROM ai_experience_runtime.reservations r WHERE r.user_id = target AND r.source = 'daily' AND r.state <> 'released' AND r.admitted_at >= starts;
  SELECT coalesce(sum(greatest(0, g.creation - (SELECT count(*) FROM ai_experience_runtime.reservations r WHERE r.order_id = g.order_id AND r.feature = 'creation' AND r.state <> 'released'))), 0)
  INTO bonus FROM ai_experience_runtime.grants g WHERE g.user_id = target AND g.expires_at > moment;
  SELECT count(*) INTO active FROM public.ai_generation_jobs j WHERE j.user_id = target AND j.status IN ('queued','processing','cancel_requested');
  SELECT count(*) FILTER(WHERE r.admitted_at > moment - interval '1 minute'),
         min(r.admitted_at) FILTER(WHERE r.admitted_at > moment - interval '1 minute'),
         max(r.admitted_at)
  INTO recent, first_recent, last_admission FROM ai_experience_runtime.reservations r WHERE r.user_id = target;
  cap := least(account_limit, (policy#>>'{protection,concurrent}')::integer);
  cooldown := last_admission + make_interval(secs => (policy#>>'{protection,cooldownSeconds}')::integer);
  IF active >= cap THEN blocked := 'AI_ACTIVE_LIMIT_EXCEEDED';
  ELSIF recent >= (policy#>>'{protection,requestsPerMinute}')::integer OR cooldown > moment THEN
    blocked := 'AI_EXPERIENCE_RATE_LIMIT';
    retry := greatest(cooldown, CASE WHEN recent >= (policy#>>'{protection,requestsPerMinute}')::integer THEN first_recent + interval '1 minute' END);
  END IF;
  q := ido_trust.eval_user_ai_quota(target, moment);
  IF q IS NOT NULL THEN
    effective_daily_limit := CASE WHEN daily_total = 0 THEN 0 ELSE (q->>'daily_limit')::integer END;
    effective_daily_remaining := CASE WHEN daily_total = 0 THEN 0 ELSE (q->>'daily_remaining')::integer END;
  ELSE
    effective_daily_limit := daily_total;
    effective_daily_remaining := greatest(0, daily_total - used);
  END IF;
  RETURN jsonb_build_object(
    'version', revision.version, 'feature', 'creation',
    'dailyLimit', effective_daily_limit, 'dailyRemaining', effective_daily_remaining,
    'bonusRemaining', bonus,
    'resetsAt', coalesce(q->>'resets_at', to_char(ends AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
    'activeCount', active, 'activeLimit', cap, 'blockedReason', blocked,
    'retryAt', to_char(retry AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );
END $fn$;

-- 6. Upgrade ido_agent_runtime.reserve_generation_funding (when installed) to use 4-tier daily quotas + alert upserts
DO $funding_upgrade$
BEGIN
  IF to_regnamespace('ido_agent_runtime') IS NOT NULL
     AND to_regprocedure('ido_agent_runtime.reserve_generation_funding(uuid,uuid,integer,text)') IS NOT NULL
  THEN
    EXECUTE $body$
      CREATE OR REPLACE FUNCTION ido_agent_runtime.reserve_generation_funding(actor uuid, generation uuid, price_credits integer, feature_kind text)
      RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $fn$
      DECLARE
        account public.ai_credit_accounts%ROWTYPE;
        instant timestamptz;
        start_ts timestamptz;
        end_ts timestamptz;
        prior_end timestamptz;
        prior_start timestamptz;
        revision integer;
        p jsonb;
        policy_zone text;
        policy_hour integer;
        active_count integer;
        used integer;
        recent integer;
        earliest timestamptz;
        latest timestamptz;
        cooldown_until timestamptz;
        retry_at timestamptz;
        purchase_id uuid;
        source_name text;
        failure text;
        dimension record;
        trust_id_hash text;
        trust_is_l2 boolean := false;
        q jsonb;
        trust_enabled boolean := false;
        trust_remaining integer := 15;
        trust_require_rn boolean := false;
        detail_payload jsonb;
      BEGIN
        IF actor IS NULL OR generation IS NULL OR price_credits IS NULL OR price_credits <= 0 OR feature_kind IS NULL OR feature_kind NOT IN ('creation', 'display') THEN
          RAISE EXCEPTION 'AI_FUNDING_ARGUMENT_INVALID';
        END IF;
        SELECT * INTO STRICT account FROM public.ai_credit_accounts WHERE user_id = actor FOR UPDATE;
        PERFORM FROM public.profiles WHERE id = actor AND account_status = 'active' FOR SHARE;
        IF NOT FOUND THEN RAISE EXCEPTION 'ACCOUNT_ACCESS_DISABLED'; END IF;
        IF EXISTS (SELECT FROM public.ai_generation_jobs WHERE id = generation) THEN RAISE EXCEPTION 'AI_GENERATION_RECEIPT_ALREADY_EXISTS'; END IF;
        instant := clock_timestamp();
        SELECT count(*) INTO active_count FROM public.ai_generation_jobs WHERE user_id = actor AND status IN ('queued', 'processing', 'cancel_requested');

        IF to_regprocedure('ido_trust.eval_user_ai_quota(uuid,timestamptz)') IS NOT NULL THEN
          SELECT v.id_number_hash INTO trust_id_hash FROM public.user_identity_verifications v
          WHERE v.user_id = actor AND v.status = 'approved' ORDER BY v.reviewed_at DESC NULLS LAST, v.updated_at DESC LIMIT 1;
          trust_is_l2 := FOUND;
          IF trust_is_l2 AND trust_id_hash IS NOT NULL THEN
            PERFORM pg_advisory_xact_lock(hashtextextended('ai-daily-quota:id:' || trust_id_hash, 0));
          ELSE
            PERFORM pg_advisory_xact_lock(hashtextextended('ai-daily-quota:user:' || actor::text, 0));
          END IF;
          q := ido_trust.eval_user_ai_quota(actor, instant);
          IF q IS NOT NULL THEN
            trust_enabled := true;
            trust_remaining := coalesce((q->>'daily_remaining')::integer, 0);
            trust_require_rn := coalesce((q->>'requires_real_name_for_quota')::boolean, false);
          END IF;
        END IF;

        IF to_regnamespace('ai_experience_runtime') IS NOT NULL THEN
          IF (SELECT count(*) <> 1 OR count(*) FILTER (WHERE version = 1 AND checksum = 'f991db14aca334cacf6b7c626bb9e26c82bcf7aa72d6b07bbd1760cc45d44c99') <> 1
              FROM ai_experience_runtime.schema_version) THEN RAISE EXCEPTION 'EXPERIENCE_RUNTIME_SCHEMA_MISMATCH'; END IF;
          SELECT r.version, r.policy INTO revision, p FROM ai_experience_policy.releases r
          WHERE r.cancelled_at IS NULL AND r.effective_at <= instant ORDER BY r.effective_at DESC, r.version DESC LIMIT 1;
        END IF;

        IF revision IS NULL THEN
          IF account.cycle_ends_at <= instant THEN RAISE EXCEPTION 'AI_CREDITS_EXPIRED'; END IF;
          IF account.available_credits < price_credits THEN RAISE EXCEPTION 'AI_CREDITS_INSUFFICIENT'; END IF;
          IF active_count >= account.active_limit THEN RAISE EXCEPTION 'AI_ACTIVE_LIMIT_EXCEEDED'; END IF;
          SELECT count(*) INTO used FROM public.ai_generation_jobs WHERE user_id = actor AND created_at >= date_trunc('day', instant);
          IF used >= account.daily_limit THEN RAISE EXCEPTION 'AI_DAILY_QUOTA_EXCEEDED'; END IF;
          IF trust_enabled AND (trust_require_rn OR trust_remaining <= 0) AND coalesce(account.plan_key, '') <> 'paid' THEN
            RAISE EXCEPTION USING
              MESSAGE = CASE WHEN trust_require_rn THEN 'AI_REAL_NAME_REQUIRED_FOR_QUOTA' ELSE 'AI_DAILY_IDENTITY_QUOTA_EXCEEDED' END,
              DETAIL = (q || jsonb_build_object('retryAt', CASE WHEN trust_require_rn THEN NULL ELSE q->'resets_at' END, 'resetsAt', q->'resets_at'))::text;
          END IF;
          IF trust_enabled THEN
            PERFORM ido_trust.upsert_user_ai_quota_alerts(actor, 1, false, instant);
          END IF;
          RETURN 'legacy';
        END IF;

        IF NOT (p ? 'daily') AND jsonb_typeof(p->'creation') = 'object' AND jsonb_typeof(p->'display') = 'object' THEN
          IF jsonb_typeof(p#>'{creation,daily}') IS DISTINCT FROM 'number' OR jsonb_typeof(p#>'{display,daily}') IS DISTINCT FROM 'number' THEN
            RAISE EXCEPTION 'EXPERIENCE_RUNTIME_POLICY_INVALID';
          END IF;
          p := (p - 'creation' - 'display') || jsonb_build_object('daily', jsonb_build_object('total', (p#>>'{creation,daily}')::numeric + (p#>>'{display,daily}')::numeric));
        END IF;
        IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - ARRAY['daily','reset','protection','purchase'] <> '{}'::jsonb
           OR (p->'daily') - ARRAY['total'] <> '{}'::jsonb OR (p->'reset') - ARRAY['hour','timezone'] <> '{}'::jsonb
           OR (p->'protection') - ARRAY['concurrent','requestsPerMinute','cooldownSeconds'] <> '{}'::jsonb
           OR (p->'purchase') - ARRAY['enabled','minimumPaidFen','creation','display','monthlyOrderCap','expiresDays'] <> '{}'::jsonb
           OR jsonb_typeof(p#>'{purchase,enabled}') IS DISTINCT FROM 'boolean'
           OR COALESCE(p#>>'{reset,timezone}', '') NOT IN ('Asia/Shanghai', 'UTC') THEN
          RAISE EXCEPTION 'EXPERIENCE_RUNTIME_POLICY_INVALID';
        END IF;
        FOR dimension IN SELECT * FROM (VALUES (p#>'{daily,total}',0,1000),(p#>'{reset,hour}',0,23),
          (p#>'{protection,concurrent}',1,10),(p#>'{protection,requestsPerMinute}',1,60),(p#>'{protection,cooldownSeconds}',0,3600),
          (p#>'{purchase,minimumPaidFen}',1,100000000),(p#>'{purchase,creation}',0,1000),(p#>'{purchase,display}',0,1000),
          (p#>'{purchase,monthlyOrderCap}',1,100),(p#>'{purchase,expiresDays}',1,365)) d(v,lo,hi) LOOP
          IF jsonb_typeof(dimension.v) IS DISTINCT FROM 'number' OR (dimension.v::numeric <> trunc(dimension.v::numeric))
             OR dimension.v::numeric NOT BETWEEN dimension.lo AND dimension.hi THEN
            RAISE EXCEPTION 'EXPERIENCE_RUNTIME_POLICY_INVALID';
          END IF;
        END LOOP;
        IF (p#>'{purchase,enabled}') = 'true'::jsonb AND (p#>'{purchase,creation}')::numeric + (p#>'{purchase,display}')::numeric = 0 THEN
          RAISE EXCEPTION 'EXPERIENCE_RUNTIME_POLICY_INVALID';
        END IF;

        policy_zone := p#>>'{reset,timezone}';
        policy_hour := (p#>'{reset,hour}')::integer;
        start_ts := date_bin(interval '24 hours', instant, timestamptz '1970-01-01 00:00:00+00' +
          make_interval(hours => policy_hour - CASE WHEN policy_zone = 'Asia/Shanghai' THEN 8 ELSE 0 END));
        end_ts := start_ts + interval '24 hours';
        SELECT starts_at, ends_at INTO prior_start, prior_end FROM ai_experience_runtime.cycles WHERE user_id = actor;
        IF prior_end > instant THEN start_ts := prior_start; end_ts := prior_end;
        ELSIF prior_end > start_ts THEN start_ts := prior_end; END IF;

        SELECT count(*) FILTER(WHERE admitted_at > instant - interval '1 minute'),
               min(admitted_at) FILTER(WHERE admitted_at > instant - interval '1 minute'),
               max(admitted_at),
               count(*) FILTER(WHERE source = 'daily' AND state <> 'released' AND admitted_at >= start_ts)
        INTO recent, earliest, latest, used FROM ai_experience_runtime.reservations WHERE user_id = actor;
        cooldown_until := latest + make_interval(secs => (p#>'{protection,cooldownSeconds}')::integer);

        IF active_count >= least(account.active_limit, (p#>'{protection,concurrent}')::integer) THEN
          failure := 'AI_ACTIVE_LIMIT_EXCEEDED';
        ELSIF recent >= (p#>'{protection,requestsPerMinute}')::integer OR cooldown_until > instant THEN
          failure := 'AI_EXPERIENCE_RATE_LIMIT';
          retry_at := greatest(cooldown_until, CASE WHEN recent >= (p#>'{protection,requestsPerMinute}')::integer THEN earliest + interval '1 minute' END);
        ELSIF (p#>'{daily,total}')::integer > 0 AND ((trust_enabled AND NOT trust_require_rn AND trust_remaining > 0) OR (NOT trust_enabled AND used < (p#>'{daily,total}')::integer)) THEN
          source_name := 'daily';
        ELSE
          SELECT g.order_id INTO purchase_id FROM ai_experience_runtime.grants g WHERE g.user_id = actor AND g.expires_at > instant
            AND (CASE WHEN feature_kind = 'creation' THEN g.creation ELSE g.display END) >
              (SELECT count(*) FROM ai_experience_runtime.reservations r WHERE r.order_id = g.order_id AND r.feature = feature_kind AND r.state <> 'released')
          ORDER BY g.expires_at, g.order_id LIMIT 1;
          IF purchase_id IS NOT NULL THEN
            source_name := 'purchase';
          ELSIF account.available_credits >= price_credits AND account.cycle_ends_at > instant THEN
            source_name := 'credits';
          ELSIF trust_enabled AND (trust_require_rn OR trust_remaining <= 0) THEN
            failure := CASE WHEN trust_require_rn THEN 'AI_REAL_NAME_REQUIRED_FOR_QUOTA' ELSE 'AI_DAILY_IDENTITY_QUOTA_EXCEEDED' END;
            detail_payload := q || jsonb_build_object('retryAt', CASE WHEN trust_require_rn THEN NULL ELSE q->'resets_at' END, 'resetsAt', q->'resets_at');
          ELSE
            failure := 'AI_EXPERIENCE_LIMIT';
            IF (p#>'{daily,total}')::integer > 0 THEN retry_at := end_ts; END IF;
          END IF;
        END IF;

        IF failure IS NOT NULL THEN
          RAISE EXCEPTION USING MESSAGE = failure, DETAIL = coalesce(detail_payload, jsonb_build_object('retryAt', retry_at, 'resetsAt', end_ts))::text;
        END IF;

        INSERT INTO ai_experience_runtime.cycles(user_id, starts_at, ends_at) VALUES (actor, start_ts, end_ts)
        ON CONFLICT (user_id) DO UPDATE SET starts_at = excluded.starts_at, ends_at = excluded.ends_at;
        INSERT INTO ai_experience_runtime.reservations(generation_id, attempt, user_id, feature, source, order_id, policy_version, cycle_start, cycle_end, admitted_at)
        VALUES (generation, 1, actor, feature_kind, source_name, purchase_id, revision, start_ts, end_ts, instant);

        IF source_name = 'daily' AND trust_enabled THEN
          -- Reservation is already inserted above; use delta=0 so ledger counts are never double-counted.
          PERFORM ido_trust.upsert_user_ai_quota_alerts(actor, 0, false, instant);
        END IF;
        RETURN source_name;
      END $fn$;
    $body$;
    REVOKE ALL ON FUNCTION ido_agent_runtime.reserve_generation_funding(uuid, uuid, integer, text) FROM PUBLIC;
  END IF;
END $funding_upgrade$;

-- 7. Strict least-privilege ACLs (owner-only internals; exact grants only)
REVOKE ALL ON FUNCTION
  ido_trust.eval_user_ai_quota(uuid, timestamptz),
  ido_trust.upsert_user_ai_quota_alerts(uuid, integer, boolean, timestamptz),
  ido_trust.consumer_ai_quota_status(),
  ido_trust.record_ai_quota_alert(text, text, integer, integer, integer, integer, bigint, text),
  ido_trust.admin_get_ai_quota(),
  ido_trust.admin_update_ai_quota_v2(jsonb, integer, text, uuid, text),
  ido_trust.admin_list_ai_quota_alerts(text, text, integer),
  ido_trust.admin_handle_ai_quota_alert(uuid, text, integer, text, integer, uuid, text),
  ido_trust.admin_user_trust(uuid),
  ido_trust.admin_set_user_risk_controls_v2(uuid, jsonb, integer, text, uuid, text)
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  ido_trust.consumer_ai_quota_status(),
  ido_trust.record_ai_quota_alert(text, text, integer, integer, integer, integer, bigint, text)
TO :"web_role";

GRANT EXECUTE ON FUNCTION
  ido_trust.admin_get_ai_quota(),
  ido_trust.admin_update_ai_quota_v2(jsonb, integer, text, uuid, text),
  ido_trust.admin_list_ai_quota_alerts(text, text, integer),
  ido_trust.admin_handle_ai_quota_alert(uuid, text, integer, text, integer, uuid, text),
  ido_trust.admin_user_trust(uuid),
  ido_trust.admin_set_user_risk_controls_v2(uuid, jsonb, integer, text, uuid, text)
TO :"operations_role";

COMMIT;
