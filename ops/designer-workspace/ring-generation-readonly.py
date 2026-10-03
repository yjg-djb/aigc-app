"""Read the requesting user's named ring draft. No writes, generation or restart."""

import json
import os
import re
import socket
import subprocess
import sys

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


def main():
    require(
        os.geteuid() == 0
        and socket.gethostname().split(".")[0] == "ido-staging-app-01",
        "WRONG_HOST",
    )
    phone = sys.argv[1] if len(sys.argv) == 2 else ""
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
    print(json.dumps(data, ensure_ascii=False, indent=2))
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
