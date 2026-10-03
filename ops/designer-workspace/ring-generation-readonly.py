"""Read the requesting user's named ring draft. No writes, generation or restart."""

import hashlib
import json
import os
import re
import socket
import subprocess
import sys
import unicodedata

ID = "34bcd68236c945dcaa6c181b1d505867"
REALM = "ido-candidate-" + ID
ISSUER = "https://staging.fcztcx.com/mobile-candidate/auth/realms/" + REALM
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
IMAGES = {
    "agent": "sha256:5cfda3f9908f6cae1206e21b7af1fa556091fab51be692ef8957588cb09d5304",
    "api": "sha256:bedddee8eaeebc29679637c8c10bba99d122f7976b1d94105531f336291b7085",
    "app-db": "sha256:77cd1f6423f3d87f6e237aaaef44684bca94fa95c71f000aac945cb64dec6d0b",
}


def require(ok, code):
    if not ok:
        raise ValueError(code)


def run(args, data=None):
    p = subprocess.run(
        ["/usr/bin/docker", "--host", "unix:///var/run/docker.sock", *args],
        input=data,
        text=True,
        encoding="utf-8",
        capture_output=True,
        check=False,
        timeout=20,
        env=ENV,
    )
    require(p.returncode == 0 and len(p.stdout.encode()) <= 262144, "READ_FAILED")
    return p.stdout


def inspect():
    answer = {}
    for role in ["api", "agent", "app-db", "identity-db"]:
        fmt = '{{json .Id}}|{{json .Image}}|{{json .State.Running}}|{{json (index .Config.Labels "io.ido.mobile-candidate-deployment")}}|{{json (index .Config.Labels "io.ido.mobile-candidate-role")}}'
        value = [
            json.loads(v)
            for v in run(
                [
                    "inspect",
                    "--type",
                    "container",
                    "--format",
                    fmt,
                    "ido-mobile-candidate-v1-" + ID + "-" + role,
                ]
            )
            .strip()
            .split("|")
        ]
        require(
            value[2:] == [True, ID, role]
            and (role not in IMAGES or value[1] == IMAGES[role]),
            "RUNTIME_CHANGED",
        )
        answer[role] = value[0]
    return answer


def query(container, db, user, sql):
    text = (
        "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout='8s'; SET LOCAL lock_timeout='2s'; SET LOCAL search_path=pg_catalog,public;\n"
        + sql
        + "\nROLLBACK;"
    )
    return json.loads(
        run(
            [
                "exec",
                "-i",
                "--user",
                "postgres",
                container,
                "psql",
                "-X",
                "--no-password",
                "-h",
                "/var/run/postgresql",
                "-U",
                user,
                "-d",
                db,
                "-qAt",
                "-v",
                "ON_ERROR_STOP=1",
                "-v",
                "VERBOSITY=sqlstate",
            ],
            text,
        )
    )


def report_sql(profile):
    require(re.fullmatch(r"[a-f0-9-]{36}", profile), "PROFILE_INVALID")
    return REPORT_SQL.replace("__OWNER__", profile)


REPORT_SQL = r"""
with chosen as materialized (
 select s.id,s.user_id,s.template,s.version,s.updated_at
 from public.ai_designer_sessions s
 where s.user_id='__OWNER__'::uuid and s.template->>'title' like '%戒%'
 and exists(select 1 from public.ai_designer_turns t where t.session_id=s.id and t.user_id=s.user_id
  and t.message ~ '(zz&pp|pp&zz)' and t.created_at>transaction_timestamp()-interval '7 days')
 order by s.updated_at desc,s.id desc limit 4
), turns as materialized (
 select t.*,s.template,s.version session_version from chosen s
 cross join lateral(select t.* from public.ai_designer_turns t
  where t.session_id=s.id and t.user_id=s.user_id
  order by t.created_at desc,t.id desc limit 4) t
), jobs as materialized (
 select j.*,g.session_id,g.session_version from public.ai_generation_jobs j
 join public.ai_designer_generations g on g.id=j.id and g.user_id=j.user_id
 join chosen s on s.id=g.session_id and s.user_id=g.user_id
 where j.user_id='__OWNER__'::uuid
 order by j.created_at desc,j.id desc limit 12
), reports as (
 select j.created_at,j.id,jsonb_build_object(
  'ref',left(md5(j.id::text),12),'sessionRef',left(md5(j.session_id::text),12),
  'createdAt',j.created_at,'completedAt',j.completed_at,'sessionVersion',j.session_version,
  'status',j.status,'errorCode',case when j.error_code ~ '^[A-Za-z0-9_.:-]{1,96}$' then j.error_code
    when j.error_code is not null then 'REDACTED' end,
  'attempts',j.attempt_count,'providerInvoked',j.provider_invoked,
  'billing',(select jsonb_agg(jsonb_build_object('attempt',c.attempt_count,'credits',c.credits,
    'state',c.status,'settledAt',c.settled_at) order by c.attempt_count)
    from public.ai_credit_reservations c where c.generation_id=j.id and c.user_id=j.user_id),
  'submissionState',sub.state,'failureReason',failure.reason,
  'contentReviewDecision',failure.proof_json::jsonb->>'decision',
  'sourceUsableNow',exists(select 1 from saved_work.private_results p where p.generation_id=j.id
    and p.user_id=j.user_id and p.state='active' and p.expires_at>transaction_timestamp()),
  'engine',case when engine.id is not null then jsonb_build_object(
   'ref',left(md5(engine.id::text),12),'status',engine.status,'version',engine.task_version,
   'errorType',case when engine.snapshot->>'error' ~ '^[A-Za-z0-9_.:-]{1,96}$'
     then engine.snapshot->>'error' when engine.snapshot->>'error' is not null then 'REDACTED' end,
   'events',coalesce((select jsonb_agg(q.event order by q.sequence) from (
    select e.sequence,jsonb_build_object('sequence',e.sequence,'type',e.event->>'event_type',
     'status',e.event->>'status','node',e.event->>'node','at',e.event->>'occurred_at',
     'details',coalesce((select jsonb_object_agg(k,v) from jsonb_each(coalesce(e.event->'data','{}'::jsonb)) kv(k,v)
       where k in('stage','failure_code','error_type','http_status','review_failure_code',
         'image_count','quality_passed','visual_reviewed','visual_passed','failed_asset_reviews',
         'missing_requirement_count','violation_count','model_stage','attempt','outcome','duration_ms','capability','asset_kind',
         'generation_variant','asset_index','role')
       and (jsonb_typeof(v) in('number','boolean','null') or
         (jsonb_typeof(v)='string' and v#>>'{}' ~ '^[A-Za-z0-9_.:-]{1,96}$'))),'{}'::jsonb)) event
    from public.agent_runtime_task_traces e where e.task_id=engine.id
    order by e.sequence desc limit 24) q),'[]'::jsonb)) end
 ) value from jobs j
 left join public.ai_agent_submissions sub on sub.generation_id=j.id and sub.user_id=j.user_id
 left join public.ai_agent_app_failures failure on failure.generation_id=j.id and failure.user_id=j.user_id
 left join public.agent_runtime_tasks engine on engine.id=sub.task_id and engine.user_id=j.user_id
   and engine.project_id=j.project_id
)
select jsonb_build_object('checkedAt',transaction_timestamp(),'readOnly',current_setting('transaction_read_only'),
 'scope','confirmed-account-recent-ring-sessions','sessions',coalesce((select jsonb_agg(jsonb_build_object(
  'ref',left(md5(id::text),12),'title',left(template->>'title',100),'version',version,'updatedAt',updated_at)
  order by updated_at desc,id desc) from chosen),'[]'::jsonb),
 'turns',coalesce((select jsonb_agg(jsonb_build_object('ref',left(md5(t.id::text),12),
  'sessionRef',left(md5(t.session_id::text),12),'createdAt',t.created_at,'state',t.state,
  'message',left(t.message,240),'designStatus',t.result->>'status',
  'expectedVersion',t.expected_version,'intentState',i.state,
  'intentFailure',i.failure_code,'failureCode',t.failure_code) order by t.created_at)
  from turns t left join designer_generation.intents i on i.id=t.id and i.user_id=t.user_id),'[]'::jsonb),
 'tasks',coalesce((select jsonb_agg(value order by created_at,id) from reports),'[]'::jsonb));
"""


FOCUS_REF = "a7f2ad48a470"
COMPARISON_REF = "21da502c829b"
DETAIL_KEYS = (
    "stage", "failure_code", "error_type", "http_status", "review_failure_code",
    "image_count", "quality_passed", "visual_reviewed", "visual_passed",
    "failed_asset_reviews", "missing_requirement_count", "violation_count",
    "model_stage", "attempt", "outcome", "duration_ms", "capability", "asset_kind",
    "generation_variant", "asset_index", "role",
)


def compact_code(value):
    """Only diagnostic tokens; never free-form text, identifiers or URLs."""
    if value is None:
        return "none"
    if not isinstance(value, str):
        return "REDACTED"
    if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_.:-]{0,95}", value):
        return "REDACTED"
    if re.fullmatch(r"[a-fA-F0-9-]{36}", value) or re.search(r"1[3-9][0-9]{9}", value):
        return "REDACTED"
    return value


def compact_ref(value):
    return value if isinstance(value, str) and re.fullmatch(r"[a-f0-9]{12}", value) else "unknown"


def compact_scalar(value):
    if value is None:
        return "none"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)) and -10**15 < value < 10**15:
        token = str(value)
        return "REDACTED" if re.search(r"1[3-9][0-9]{9}", token) else token
    return compact_code(value)


def compact_time(value):
    if isinstance(value, str) and re.fullmatch(
        r"[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}(?:[.][0-9]{1,6})?(?:Z|[+-][0-9]{2}(?::?[0-9]{2})?)", value
    ):
        return value.replace(" ", "T")
    return "none" if value is None else "REDACTED"


def compact_lines(data):
    """Render only allowlisted evidence after owner and runtime verification.

    The query remains unchanged: each engine contributes its latest 24 events.
    Within that window every failure is shown first, without a second event cap.
    """
    lines = []

    def emit(label, **values):
        line = label
        for key, value in values.items():
            token = f"{key}={value}"
            if len(line) + len(token) + 1 > 180:
                lines.append(line)
                line = label
            require(len(line) + len(token) + 1 <= 180, "COMPACT_LINE_INVALID")
            line += " " + token
        lines.append(line)

    tasks = [item for item in data.get("tasks", []) if isinstance(item, dict)]
    focus = next((item for item in tasks if item.get("ref") == FOCUS_REF), None)
    comparison = next((item for item in tasks if item.get("ref") == COMPARISON_REF), None)
    emit("CHECK", at=compact_time(data.get("checkedAt")), readOnly=compact_code(data.get("readOnly")), tasks=len(tasks))
    emit("FOCUS", ref=FOCUS_REF, found=compact_scalar(focus is not None))

    def detail(task):
        ref = compact_ref(task.get("ref"))
        emit("TASK", ref=ref, status=compact_code(task.get("status")), sessionRef=compact_ref(task.get("sessionRef")))
        emit("TIME", createdAt=compact_time(task.get("createdAt")), completedAt=compact_time(task.get("completedAt")))
        for key in ("errorCode", "failureReason", "contentReviewDecision", "submissionState"):
            emit("FAIL", **{key: compact_code(task.get(key))})
        emit("STATE", attempts=compact_scalar(task.get("attempts")), providerInvoked=compact_scalar(task.get("providerInvoked")), sourceUsableNow=compact_scalar(task.get("sourceUsableNow")))
        engine = task.get("engine") if isinstance(task.get("engine"), dict) else {}
        emit("ENGINE", ref=compact_ref(engine.get("ref")), status=compact_code(engine.get("status")), version=compact_scalar(engine.get("version")))
        emit("ENGINE", errorType=compact_code(engine.get("errorType")))
        billing = [item for item in (task.get("billing") or []) if isinstance(item, dict)]
        if not billing:
            emit("BILL", rows=0)
        for item in billing:
            emit("BILL", attempt=compact_scalar(item.get("attempt")), credits=compact_scalar(item.get("credits")), state=compact_code(item.get("state")), settledAt=compact_time(item.get("settledAt")))
        events = [item for item in engine.get("events", []) if isinstance(item, dict)]
        failures = [event for event in events if str(event.get("type", "")).endswith("_failed") or event.get("status") == "failed"]
        failures.sort(key=lambda event: (event.get("type") != "node_failed", -(event.get("sequence") if isinstance(event.get("sequence"), int) else 0)))
        other_events = [event for event in events if event not in failures]
        recent = other_events[-4:]
        emit("TRACE_WINDOW", latest=24, received=len(events), windowFull=compact_scalar(len(events) == 24), olderEventsNotQueried="true", failuresInWindow=len(failures), omittedNonFailure=max(0, len(other_events) - len(recent)))
        if not failures:
            emit("FAILURE_TRACE", result="NONE_IN_WINDOW")
        for event in failures + recent:
            details = event.get("details") if isinstance(event.get("details"), dict) else {}
            emit("TRACE", sequence=compact_scalar(event.get("sequence")), type=compact_code(event.get("type")), node=compact_code(details.get("stage") or event.get("node")), status=compact_code(event.get("status")))
            if event in failures:
                emit("TRACE_DATA sequence=" + compact_scalar(event.get("sequence")), **{key: compact_scalar(details[key]) for key in DETAIL_KEYS if key in details})
        for capability in ("image", "vision"):
            stages = [event for event in events if event.get("type") in ("model_stage_completed", "model_stage_failed") and isinstance(event.get("details"), dict) and event["details"].get("capability") == capability]
            if stages:
                event = stages[-1]
                emit("MODEL_LAST", capability=capability, event=compact_code(event.get("type")), variant=compact_code(event["details"].get("generation_variant")), duration_ms=compact_scalar(event["details"].get("duration_ms")))
        assets = [event for event in events if event.get("type") in ("asset_stage_completed", "asset_stage_failed") and isinstance(event.get("details"), dict)]
        if assets:
            event = assets[-1]
            emit("ASSET_LAST", role=compact_code(event["details"].get("role")), variant=compact_code(event["details"].get("generation_variant")), event=compact_code(event.get("type")), duration_ms=compact_scalar(event["details"].get("duration_ms")))

    if focus is not None:
        detail(focus)
    else:
        emit("FOCUS", result="NOT_IN_OWNED_RECENT_QUERY")
        # No global hash lookup: show only failed records returned by the same owned query.
        for task in tasks:
            if task.get("status") == "failed":
                detail(task)
    if comparison is not None:
        engine = comparison.get("engine") if isinstance(comparison.get("engine"), dict) else {}
        emit("COMPARE", ref=COMPARISON_REF, status=compact_code(comparison.get("status")), engineStatus=compact_code(engine.get("status")), sourceUsableNow=compact_scalar(comparison.get("sourceUsableNow")))
        for item in comparison.get("billing") or []:
            if isinstance(item, dict):
                emit("COMPARE_BILL", state=compact_code(item.get("state")), credits=compact_scalar(item.get("credits")))
    else:
        emit("COMPARE", ref=COMPARISON_REF, found="false")
    emit("SCOPE", source="verified_account_recent_ring_sessions", otherTasks=max(0, len(tasks) - int(focus is not None) - int(comparison is not None)))
    return lines


ENGINE_REF = "9272e989bfa1"
REVIEW_FLAGS = (
    "reviewed", "passed", "core_intent_preserved", "product_structure_valid",
    "hard_constraints_satisfied", "concept_translation_valid", "manufacturing_plausible",
)
REVIEW_SCORES = ("user_intent_score", "category_fit_score")
UUID_PATTERN = r"[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}"


def review_target_sql(profile):
    require(isinstance(profile, str) and re.fullmatch(UUID_PATTERN, profile), "PROFILE_INVALID")
    return f"""
select j.id generation_id,engine.id task_id,j.user_id,j.project_id
from public.ai_generation_jobs j
join public.ai_designer_generations g on g.id=j.id and g.user_id=j.user_id
join public.ai_designer_sessions s on s.id=g.session_id and s.user_id=g.user_id
join public.ai_agent_submissions sub on sub.generation_id=j.id and sub.user_id=j.user_id
join public.agent_runtime_tasks engine on engine.id=sub.task_id and engine.user_id=j.user_id
 and engine.project_id=j.project_id
where j.user_id='{profile}'::uuid and left(md5(j.id::text),12)='{FOCUS_REF}'
 and left(md5(engine.id::text),12)='{ENGINE_REF}' and j.status='failed' and engine.status='failed'
limit 2
"""


def review_identity_sql(profile):
    return "with target as materialized (" + review_target_sql(profile) + """
)
select jsonb_build_object('readOnly',current_setting('transaction_read_only'),
 'targets',coalesce((select jsonb_agg(to_jsonb(t)) from target t),'[]'::jsonb));
"""


def invocation_sha(target, variant):
    require(variant in ("initial", "refine-1"), "REVIEW_VARIANT_INVALID")
    identity = {key: target.get(key) for key in ("task_id", "user_id", "project_id")}
    require(all(isinstance(value, str) and re.fullmatch(UUID_PATTERN, value)
                for value in identity.values()), "REVIEW_IDENTITY_INVALID")
    identity.update(capability="vision", asset_kind="design", generation_variant=variant, asset_index="0")
    return hashlib.sha256(json.dumps(identity, sort_keys=True, separators=(",", ":"),
                                    ensure_ascii=False, allow_nan=False).encode()).hexdigest()


def review_receipts_sql(target):
    require(isinstance(target.get("generation_id"), str)
            and re.fullmatch(UUID_PATTERN, target["generation_id"]), "REVIEW_IDENTITY_INVALID")
    values = ",".join(f"('{variant}','{invocation_sha(target, variant)}')"
                      for variant in ("initial", "refine-1"))
    flags = ",".join(f"'{key}',m.receipt->'output'->'{key}'" for key in REVIEW_FLAGS + REVIEW_SCORES)
    return "with target as materialized (" + review_target_sql(target["user_id"]) + f"""
), bound as materialized (
 select * from target where generation_id='{target['generation_id']}'::uuid
 and task_id='{target['task_id']}'::uuid and project_id='{target['project_id']}'::uuid
), variants(variant,identity_sha) as (values {values}), records as (
 select v.variant,jsonb_build_object(
  'variant',v.variant,'matches',coalesce((select jsonb_agg(q.value) from (
   select jsonb_build_object('complete',m.completed_at is not null and m.receipt is not null,
    'shapeValid',jsonb_typeof(m.receipt->'output')='object' and m.receipt->>'capability'='vision'
     and jsonb_typeof(m.receipt->'output'->'missing_requirements')='array'
     and jsonb_typeof(m.receipt->'output'->'violations')='array'
     and jsonb_typeof(m.receipt->'output'->'rationale')='string',
    'flags',jsonb_build_object({flags}),
    'missingCount',case when jsonb_typeof(m.receipt->'output'->'missing_requirements')='array'
     then jsonb_array_length(m.receipt->'output'->'missing_requirements') end,
    'violationCount',case when jsonb_typeof(m.receipt->'output'->'violations')='array'
     then jsonb_array_length(m.receipt->'output'->'violations') end,
    'missing',coalesce((select jsonb_agg(jsonb_build_object('text',left(x.value#>>'{{}}',220),
      'truncated',length(x.value#>>'{{}}')>220)) from (
       select value from jsonb_array_elements(case
        when jsonb_typeof(m.receipt->'output'->'missing_requirements')='array'
        then m.receipt->'output'->'missing_requirements' else '[]'::jsonb end)
       with ordinality a(value,position) where position<=3 and jsonb_typeof(value)='string'
       order by position) x),'[]'::jsonb),
    'violations',coalesce((select jsonb_agg(jsonb_build_object('text',left(x.value#>>'{{}}',220),
      'truncated',length(x.value#>>'{{}}')>220)) from (
       select value from jsonb_array_elements(case
        when jsonb_typeof(m.receipt->'output'->'violations')='array'
        then m.receipt->'output'->'violations' else '[]'::jsonb end)
       with ordinality a(value,position) where position<=3 and jsonb_typeof(value)='string'
       order by position) x),'[]'::jsonb),
    'rationale',left(m.receipt->'output'->>'rationale',220),
    'rationaleTruncated',length(m.receipt->'output'->>'rationale')>220) value
   from public.agent_model_invocations m join bound t on m.task_id=t.task_id
    and m.user_id=t.user_id and m.project_id=t.project_id
   where m.capability='vision' and m.invocation_sha256=v.identity_sha
   order by m.started_at desc,m.allowance_id limit 2) q),'[]'::jsonb)) value
 from variants v
)
select jsonb_build_object('readOnly',current_setting('transaction_read_only'),
 'targetCount',(select count(*) from bound),'checkedAt',transaction_timestamp(),
 'reviews',coalesce((select jsonb_agg(value order by variant) from records),'[]'::jsonb));
"""


def review_text(value):
    require(isinstance(value, str), "REVIEW_TEXT_INVALID")
    # Vendor commentary is untrusted prose, never executable instructions or terminal control.
    value = re.sub(r"\x1b\[[0-?]*[ -/]*[@-~]", " ", value)
    value = "".join(" " if unicodedata.category(char).startswith("C") else char for char in value)
    value = re.sub(r"(?i)(?:[a-z][a-z0-9+.-]*://|www\.)[^\s<>\"']+", "[URL]", value)
    value = re.sub(r"(?i)\b(?:[a-z0-9-]+\.)+(?:com|cn|net|org|io|test|local)(?:/[^\s<>\"']*)?", "[URL]", value)
    value = re.sub(UUID_PATTERN, "[ID]", value, flags=re.IGNORECASE)
    value = re.sub(r"(?i)\b[a-f0-9]{24,}\b", "[ID]", value)
    value = re.sub(r"(?:\+?86[- ]?)?1[3-9][0-9]{9}", "[PHONE]", value)
    value = re.sub(r"[A-Za-z0-9_.+-]+@[A-Za-z0-9.-]+", "[EMAIL]", value)
    return " ".join(value.split())[:220]


def review_lines(data):
    require(data.get("readOnly") == "on" and data.get("targetCount") == 1, "REVIEW_TARGET_CHANGED")
    reviews = data.get("reviews")
    require(isinstance(reviews, list) and len(reviews) == 2
            and {item.get("variant") for item in reviews if isinstance(item, dict)}
            == {"initial", "refine-1"}, "REVIEW_RECEIPTS_INVALID")
    lines = [f"REVIEW task={FOCUS_REF} engine={ENGINE_REF} source=persisted_vision_receipt",
             "SCOPE same_account_task_project asset=design index=0 commentary=model_opinion"]
    for item in reviews:
        variant = item["variant"]
        matches = item.get("matches")
        require(isinstance(matches, list) and len(matches) <= 2, "REVIEW_RECEIPTS_INVALID")
        require(len(matches) < 2, "REVIEW_RECEIPTS_AMBIGUOUS")
        if not matches:
            lines.append(f"REVIEW {variant} receipt=not_recorded")
            continue
        row = matches[0]
        require(isinstance(row, dict), "REVIEW_RECEIPTS_INVALID")
        if row.get("complete") is not True:
            lines.append(f"REVIEW {variant} receipt=incomplete")
            continue
        require(row.get("shapeValid") is True, "REVIEW_RECEIPT_SHAPE_INVALID")
        flags = row.get("flags", {})
        require(isinstance(flags, dict) and all(type(flags.get(key)) is bool for key in REVIEW_FLAGS)
                and all(type(flags.get(key)) in (float, int) and 0 <= flags[key] <= 1
                        for key in REVIEW_SCORES), "REVIEW_RECEIPT_SHAPE_INVALID")
        for key, count_key in (("missing", "missingCount"), ("violations", "violationCount")):
            count = row.get(count_key)
            require(type(count) is int and 0 <= count <= 30 and isinstance(row.get(key), list)
                    and len(row[key]) == min(count, 3), "REVIEW_RECEIPT_SHAPE_INVALID")
        lines.append(f"REVIEW {variant} missing={row['missingCount']} violations={row['violationCount']}")
        for names in (REVIEW_FLAGS[:4], REVIEW_FLAGS[4:] + REVIEW_SCORES):
            lines.append(variant + " " + " ".join(f"{key}={compact_scalar(flags[key])}" for key in names))
        for key in ("missing", "violations"):
            for number, entry in enumerate(row[key], 1):
                require(isinstance(entry, dict) and type(entry.get("truncated")) is bool,
                        "REVIEW_RECEIPT_SHAPE_INVALID")
                lines.append(f"{variant} {key}[{number}] " + review_text(entry.get("text"))
                             + (" [truncated]" if entry["truncated"] else ""))
            if row["missingCount" if key == "missing" else "violationCount"] > 3:
                lines.append(f"{variant} {key} additional_entries_omitted=true")
        lines.append(variant + " rationale " + review_text(row.get("rationale"))
                     + (" [truncated]" if row.get("rationaleTruncated") else ""))
    return lines


def read_review_details(before, profile):
    identity = query(before["app-db"], "ido_mobile_candidate_" + ID, "postgres", review_identity_sql(profile))
    require(identity.get("readOnly") == "on" and isinstance(identity.get("targets"), list)
            and len(identity["targets"]) == 1, "REVIEW_TARGET_NOT_UNIQUE")
    target = identity["targets"][0]
    require(isinstance(target, dict) and target.get("user_id") == profile, "REVIEW_OWNER_CHANGED")
    data = query(before["app-db"], "ido_mobile_candidate_" + ID, "postgres", review_receipts_sql(target))
    lines = review_lines(data)
    require(inspect() == before, "RUNTIME_CHANGED")
    print("IDO_RING_REVIEW_READONLY_OK")
    for line in lines:
        print(line)
    print("databaseWrites=0 servicesRestarted=0 paidCalls=0 mobileBuilds=0")


def main():
    require(
        os.geteuid() == 0
        and socket.gethostname().split(".")[0] == "ido-staging-app-01",
        "WRONG_HOST",
    )
    args = sys.argv[1:]
    review_details = bool(args and args[-1] == "--review-details")
    if args and args[-1] in ("--compact", "--review-details"):
        args = args[:-1]
    phone = args[0] if len(args) == 1 else ""
    require(re.fullmatch(r"1[3-9][0-9]{9}", phone), "PHONE_REQUIRED")
    before = inspect()
    # Operator-created password accounts use the phone as username without phone attributes.
    # Match only the supplied login identifier or a verified phone binding in this consumer realm.
    owner = query(
        before["identity-db"],
        "keycloak",
        "keycloak",
        f"""
select coalesce(jsonb_agg(u.id),'[]'::jsonb) from user_entity u join realm r on r.id=u.realm_id
where r.name='{REALM}' and u.enabled=true
and (u.username in('{phone}','+86{phone}') or (
 exists(select 1 from user_attribute a where a.user_id=u.id and a.name='phone_number' and a.value in('{phone}','+86{phone}'))
 and exists(select 1 from user_attribute a where a.user_id=u.id and a.name='phone_number_verified' and a.value='true')));
""",
    )
    require(len(owner) > 0, "ACCOUNT_NOT_FOUND")
    require(len(owner) == 1, "ACCOUNT_AMBIGUOUS")
    require(re.fullmatch(r"[a-f0-9-]{36}", owner[0]), "ACCOUNT_ID_INVALID")
    profiles = query(
        before["app-db"],
        "ido_mobile_candidate_" + ID,
        "postgres",
        f"""
select coalesce(jsonb_agg(id),'[]'::jsonb) from public.profiles
where identity_subject='{owner[0]}' and identity_issuer='{ISSUER}' and account_domain='consumer';
""",
    )
    require(
        len(profiles) == 1 and re.fullmatch(r"[a-f0-9-]{36}", profiles[0]),
        "PROFILE_NOT_UNIQUE",
    )
    if review_details:
        return read_review_details(before, profiles[0])
    data = query(
        before["app-db"],
        "ido_mobile_candidate_" + ID,
        "postgres",
        report_sql(profiles[0]),
    )
    require(
        data.get("readOnly") == "on" and data.get("sessions"), "RING_RECORDS_NOT_FOUND"
    )
    require(inspect() == before, "RUNTIME_CHANGED")
    print("IDO_RING_GENERATION_READONLY_OK")
    for line in compact_lines(data):
        print(line)
    print("databaseWrites=0 servicesRestarted=0 paidCalls=0 mobileBuilds=0")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError, subprocess.SubprocessError) as error:
        code = (
            str(error)
            if isinstance(error, ValueError)
            and re.fullmatch("[A-Z_]{1,64}", str(error))
            else type(error).__name__
        )
        print("IDO_RING_GENERATION_READONLY_FAILED " + code)
        raise SystemExit(1)
