"""Offline SQL preparation only. No connection, service mutation, or provider calls.

A reviewed host controller must stop admission and workers before dispatch. SQL
requires paused operations, drained durable tasks and an exact readback snapshot.
No historical journal, receipt or monthly reservation is rewritten, even on rollback.
"""

import copy
import json
import re

from app.models.allowance_plan import parse_manifest
from app.models.invocations import digest


def require(value):
    if not value:
        raise ValueError("REVIEW_POLICY_TRANSITION_REFUSED")


def literal(value):
    # Standard-conforming strings is explicitly enabled before these literals run.
    return "'" + str(value).replace("'", "''") + "'"


def snapshot_query(scope):
    return f"""SELECT jsonb_build_object(
      'schema',(SELECT jsonb_agg(to_jsonb(s) ORDER BY version) FROM ai_operations.schema_version s),
      'settings',(SELECT to_jsonb(s) FROM ai_operations.settings s WHERE singleton),
      'allowance',(SELECT to_jsonb(a) FROM public.agent_model_allowances a WHERE id={literal(scope)}),
      'provision',(SELECT to_jsonb(p) FROM public.agent_model_allowance_provisions p WHERE allowance_id={literal(scope)}),
      'bindings',(SELECT jsonb_agg(to_jsonb(b) ORDER BY capability) FROM ai_operations.bindings b))"""


def readback_sql(scope):
    require(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,99}", scope))
    return f"""BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='5s';
SET LOCAL standard_conforming_strings=on;
{snapshot_query(scope)};
SELECT jsonb_build_object(
 'activeTasks',(SELECT count(*) FROM public.agent_runtime_tasks WHERE status IN ('queued','running')),
 'invocations',(SELECT count(*) FROM public.agent_model_invocations WHERE allowance_id={literal(scope)}),
 'unresolved',(SELECT count(*) FROM public.agent_model_invocations WHERE allowance_id={literal(scope)} AND receipt IS NULL),
 'monthlyLedger',(SELECT count(*) FROM ai_operations.calls));
ROLLBACK;
"""


def prepare(
    before,
    configuration,
    *,
    scope,
    old_version,
    new_version,
    schema_sha256,
    event_key,
    actor_id,
    authorization_ref,
):
    """Build a single-use CAS transaction from a fresh paused-state readback.

    Reverse uses the same function with versions swapped and a NEW readback/event.
    Never reuse a pre-switch snapshot after calls or operator configuration changes.
    """
    require((old_version, new_version) in ((3, 4), (4, 3)))
    require(type(old_version) is int and type(new_version) is int)
    require(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,99}", scope))
    require(re.fullmatch(r"review-policy:[A-Za-z0-9._:-]{1,100}", event_key))
    require(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,99}", authorization_ref))
    require(re.fullmatch(r"[0-9a-f-]{36}", actor_id))
    old = digest(configuration.policy(version=old_version))
    new = digest(configuration.policy(version=new_version))
    require(before["schema"] == [{"version": 1, "checksum": schema_sha256}])
    require(before["settings"]["enabled"] is False)
    allowance = before["allowance"]
    require(allowance["id"] == scope and allowance["policy_sha256"] == old)
    require(allowance["revoked"] is False)
    bindings = before["bindings"]
    require(
        len(bindings) == 4
        and {b["capability"] for b in bindings}
        == {"image", "vision", "dialogue", "review"}
    )
    require(
        all(
            b["scope"] == scope and b["policy_sha256"] == old
            for b in bindings
            if b["capability"] in ("image", "vision")
        )
    )
    after = copy.deepcopy(before)
    after["allowance"]["policy_sha256"] = new
    for binding in after["bindings"]:
        if binding["capability"] in ("image", "vision"):
            binding["policy_sha256"] = new
    provision = before["provision"]
    provision_update = ""
    if provision is not None:
        manifest = parse_manifest(json.dumps(provision["manifest"]).encode())
        require(manifest.version == old_version and manifest.allowance_id == scope)
        require(
            manifest.policy_sha256 == old
            and manifest.plan_sha256 == provision["plan_sha256"]
        )
        require(
            manifest.image_limit == allowance["image_limit"]
            and manifest.vision_limit == allowance["vision_limit"]
        )
        from datetime import datetime

        require(manifest.expiration == datetime.fromisoformat(allowance["expires_at"]))
        require(provision["revocation_ref"] is None and provision["revoked_at"] is None)
        revised = parse_manifest(
            json.dumps({**provision["manifest"], "version": new_version}).encode()
        )
        after["provision"]["manifest"] = revised.model_dump(mode="json")
        after["provision"]["plan_sha256"] = revised.plan_sha256
        provision_update = f"""UPDATE public.agent_model_allowance_provisions
 SET manifest={literal(json.dumps(after["provision"]["manifest"]))}::jsonb,
 plan_sha256={literal(revised.plan_sha256)} WHERE allowance_id={literal(scope)};"""
    metadata = {
        "authorizationRef": authorization_ref,
        "beforeVersion": old_version,
        "afterVersion": new_version,
        "scope": scope,
        "paidCalls": 0,
    }
    fingerprint = digest(
        {"before": before, "after": after, "metadata": metadata, "actor": actor_id}
    )
    metadata["fingerprint"] = fingerprint
    sql = f"""BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='15s';
SET LOCAL standard_conforming_strings=on;
SET LOCAL search_path=pg_catalog,public;
-- Fail closed on lock conflicts. All writers are stopped by the host controller.
LOCK TABLE public.agent_model_allowances, public.agent_model_allowance_provisions,
 public.agent_runtime_tasks, ai_operations.settings, ai_operations.bindings,
 ai_operations.schema_version IN EXCLUSIVE MODE;
DO $transition$
DECLARE actual jsonb;
BEGIN
 {snapshot_query(scope)} INTO actual;
 IF actual IS DISTINCT FROM {literal(json.dumps(before))}::jsonb THEN
  RAISE EXCEPTION 'REVIEW_POLICY_STATE_CHANGED'; END IF;
 IF EXISTS(SELECT 1 FROM public.agent_runtime_tasks WHERE status IN ('queued','running')) THEN
  RAISE EXCEPTION 'REVIEW_POLICY_TASKS_NOT_DRAINED'; END IF;
 IF EXISTS(SELECT 1 FROM public.platform_admin_audit_events WHERE source_event_key={literal(event_key)}) THEN
  RAISE EXCEPTION 'REVIEW_POLICY_ALREADY_DISPATCHED'; END IF;
 UPDATE public.agent_model_allowances SET policy_sha256={literal(new)} WHERE id={literal(scope)};
 UPDATE ai_operations.bindings SET policy_sha256={literal(new)}
 WHERE capability IN ('image','vision');
 {provision_update}
 {snapshot_query(scope)} INTO actual;
 IF actual IS DISTINCT FROM {literal(json.dumps(after))}::jsonb THEN
  RAISE EXCEPTION 'REVIEW_POLICY_AFTER_MISMATCH'; END IF;
 INSERT INTO public.platform_admin_audit_events
 (actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
 VALUES({literal(actor_id)}::uuid,'platform.ai.manage','ai.policy.transition','ai_operations',
 {literal(scope)},{literal(event_key)},{literal(authorization_ref)},
 {literal(json.dumps(before))}::jsonb,{literal(json.dumps(after))}::jsonb,
 {literal(json.dumps(metadata))}::jsonb);
END $transition$;
COMMIT;
"""
    # Prevent delimiter injection through operator-provided snapshot JSON.
    require(sql.count("$transition$") == 2)
    return {
        "sql": sql,
        "before": before,
        "after": after,
        "fingerprint": fingerprint,
        "event_key": event_key,
        "live_execution_authorized": False,
        "before_version": old_version,
        "after_version": new_version,
    }
