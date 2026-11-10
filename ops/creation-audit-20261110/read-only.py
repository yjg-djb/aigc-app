"""User-run read-only inspection of the two reported accounts. No model calls."""
import json
import os
import re
import socket
import subprocess
import unicodedata

DEPLOYMENT = '34bcd68236c945dcaa6c181b1d505867'
ACCOUNTS = ('1862094C', '2E95F483')
ENV = {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C.UTF-8', 'LC_ALL': 'C.UTF-8'}

def require(ok, code):
    if not ok:
        raise ValueError(code)

def run(args, data=None):
    p = subprocess.run(['/usr/bin/docker', '--host', 'unix:///var/run/docker.sock', *args],
        input=data, text=True, encoding='utf-8', capture_output=True, timeout=30, env=ENV)
    require(p.returncode == 0 and len(p.stdout.encode()) < 524288, 'READ_FAILED')
    return p.stdout

def inspect():
    result = {}
    for role in ('api', 'agent', 'app-db'):
        fields = '{{json .Id}}|{{json .Image}}|{{json .State.Running}}|{{json (index .Config.Labels "io.ido.mobile-candidate-deployment")}}|{{json (index .Config.Labels "io.ido.mobile-candidate-role")}}'
        values = [json.loads(v) for v in run(['inspect', '--type', 'container', '--format', fields,
            'ido-mobile-candidate-v1-' + DEPLOYMENT + '-' + role]).strip().split('|')]
        require(values[2:] == [True, DEPLOYMENT, role], 'RUNTIME_NOT_READY')
        result[role] = {'id': values[0], 'image': values[1]}
    return result

def query(container, sql):
    text = "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout='8s'; SET LOCAL lock_timeout='2s'; SET LOCAL search_path=pg_catalog,public;\n" + sql + '\nROLLBACK;'
    return json.loads(run(['exec', '-i', '--user', 'postgres', container, 'psql', '-X', '--no-password',
        '-h', '/var/run/postgresql', '-U', 'postgres', '-d', 'ido_mobile_candidate_' + DEPLOYMENT,
        '-qAt', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=sqlstate'], text))

REPORT = r"""
with chosen as materialized (
 select s.* from public.ai_designer_sessions s where s.user_id='__OWNER__'::uuid
 and s.updated_at>='2026-11-10T12:20:00Z' and s.updated_at<'2026-11-11T00:00:00Z'
 order by s.updated_at desc limit 6
), jobs as materialized (
 select j.*,g.session_id,g.session_version from public.ai_generation_jobs j
 join public.ai_designer_generations g on g.id=j.id and g.user_id=j.user_id
 join chosen s on s.id=g.session_id
 where j.user_id='__OWNER__'::uuid and j.created_at>='2026-11-10T12:20:00Z'
 order by j.created_at desc limit 12
), tasks as (
 select j.created_at,jsonb_build_object('ref',left(md5(j.id::text),12),'sessionRef',left(md5(j.session_id::text),12),
  'at',j.created_at,'status',j.status,'version',j.session_version,'error',j.error_code,
  'providerInvoked',j.provider_invoked,'attempts',j.attempt_count,'submission',s.state,
  'billing',(select jsonb_agg(jsonb_build_object('state',b.status,'credits',b.credits))
    from public.ai_credit_reservations b where b.generation_id=j.id and b.user_id=j.user_id),
  'failure',f.reason,'engineState',e.status,'engineError',e.snapshot->>'error',
  'events',(select jsonb_agg(v.event order by v.sequence) from (
   select t.sequence,jsonb_build_object('type',t.event->>'event_type','node',t.event->>'node',
    'at',t.event->>'occurred_at','details',(select jsonb_object_agg(k,v) from jsonb_each(coalesce(t.event->'data','{}'::jsonb)) kv(k,v)
      where k in('stage','failure_code','error_type','http_status','review_failure_code','image_count','quality_passed',
       'visual_reviewed','visual_passed','failed_asset_reviews','missing_requirement_count','violation_count',
       'model_stage','attempt','outcome','duration_ms','capability','asset_kind','generation_variant','asset_index','role')
      and (jsonb_typeof(v) in('number','boolean','null') or (jsonb_typeof(v)='string' and v#>>'{}' ~ '^[A-Za-z0-9_.:-]{1,96}$')))) event
   from public.agent_runtime_task_traces t where t.task_id=e.id order by t.sequence desc limit 16) v),
  'reviews',(select jsonb_agg(v.value order by v.started_at) from (
   select m.started_at,jsonb_build_object('at',m.started_at,'review',(select jsonb_object_agg(k,v)
    from jsonb_each(case when jsonb_typeof(m.receipt->'output')='object' then m.receipt->'output' else '{}'::jsonb end) kv(k,v)
    where k in('passed','core_intent_preserved','product_structure_valid','hard_constraints_satisfied','concept_translation_valid',
      'manufacturing_plausible','user_intent_score','category_fit_score','missing_requirements','violations','rationale'))) value
   from public.agent_model_invocations m where m.task_id=e.id and m.user_id=j.user_id and m.project_id=j.project_id
    and m.capability='vision' order by m.started_at desc limit 4) v)
 ) value from jobs j
 left join public.ai_agent_submissions s on s.generation_id=j.id and s.user_id=j.user_id
 left join public.ai_agent_app_failures f on f.generation_id=j.id and f.user_id=j.user_id
 left join public.agent_runtime_tasks e on e.id=s.task_id and e.user_id=j.user_id and e.project_id=j.project_id
)
select jsonb_build_object('readOnly',current_setting('transaction_read_only'),'checkedAt',transaction_timestamp(),
 'sessions',coalesce((select jsonb_agg(jsonb_build_object('ref',left(md5(s.id::text),12),'title',left(s.template->>'title',60),
  'version',s.version,'turns',(select jsonb_agg(v.value order by v.created_at) from (
   select t.created_at,jsonb_build_object('at',t.created_at,'state',t.state,'failure',t.failure_code,'expectedVersion',t.expected_version,
    'designStatus',t.result->>'status','conceptCount',case when jsonb_typeof(t.result->'concepts')='array' then jsonb_array_length(t.result->'concepts') end,
    'intentState',i.state,'intentFailure',i.failure_code,'intentHasTask',i.task_id is not null) value
   from public.ai_designer_turns t left join designer_generation.intents i on i.id=t.id and i.user_id=t.user_id
   where t.session_id=s.id and t.user_id=s.user_id order by t.created_at desc limit 4) v))) from chosen s),'[]'::jsonb),
 'tasks',coalesce((select jsonb_agg(value order by created_at) from tasks),'[]'::jsonb),
 'works',coalesce((select jsonb_agg(v.value order by v.created_at) from (
   select r.created_at,jsonb_build_object('ref',left(md5(r.generation_id::text),12),'createdAt',r.created_at,
     'state',r.state,'storedExpiresAt',r.expires_at,'savedExpiresAt',p.expires_at,
     'retained',saved_work.retained(r.generation_id),'bytes',r.byte_length,'mime',r.content_type,
     'jobState',j.status,'sourceMatches',d.asset_sha256=r.sha256,
     'jobPathMatches',j.storage_path=r.object_key,'hasCleanup',exists(select 1 from public.ai_private_cleanup_jobs x where x.generation_id=r.generation_id)) value
   from public.ai_private_results r join public.ai_design_confirmations c on c.generation_id=r.generation_id and c.user_id=r.user_id
   join public.ai_generation_jobs j on j.id=r.generation_id and j.user_id=r.user_id
   left join public.ai_confirmed_design_sources d on d.generation_id=r.generation_id and d.user_id=r.user_id
   left join saved_work.private_results p on p.generation_id=r.generation_id and p.user_id=r.user_id
   where r.user_id='__OWNER__'::uuid order by r.created_at desc limit 8) v),'[]'::jsonb));
"""

def sanitize(value):
    if isinstance(value, dict):
        return {k: sanitize(v) for k, v in value.items()}
    if isinstance(value, list):
        return [sanitize(v) for v in value[:24]]
    if isinstance(value, str):
        value = ''.join(' ' if unicodedata.category(c).startswith('C') else c for c in value)
        value = re.sub(r'(?i)(?:[a-z][a-z0-9+.-]*://|www\.)[^\s<>\"\']+', '[URL]', value)
        value = re.sub(r'(?:\+?86[- ]?)?1[3-9][0-9]{9}', '[PHONE]', value)
        value = re.sub(r'[A-Za-z0-9_.+-]+@[A-Za-z0-9.-]+', '[EMAIL]', value)
        value = re.sub(r'(?i)\b[a-f0-9]{8}-[a-f0-9-]{27,}\b', '[ID]', value)
        return value[:600]
    return value

def main():
    require(os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'WRONG_HOST')
    before = inspect()
    db = before['app-db']['id']
    results = []
    for ido in ACCOUNTS:
        owners = query(db, "select coalesce(jsonb_agg(id),'[]'::jsonb) from public.profiles where account_domain='consumer' and upper(left(id::text,8))='" + ido + "';")
        require(len(owners) == 1 and re.fullmatch(r'[a-f0-9-]{36}', owners[0]), 'ACCOUNT_NOT_UNIQUE_' + ido)
        report = query(db, REPORT.replace('__OWNER__', owners[0]))
        require(report.get('readOnly') == 'on', 'NOT_READ_ONLY')
        results.append({'ido': ido, **sanitize(report)})
    require(inspect() == before, 'RUNTIME_CHANGED')
    print('IDO_CREATION_AUDIT_READONLY_OK')
    print(json.dumps({'images': {k: v['image'] for k, v in before.items()}}, ensure_ascii=False))
    for result in results:
        print(json.dumps(result, ensure_ascii=False, separators=(',', ':')))
    print('databaseWrites=0 servicesRestarted=0 paidCalls=0 mobileBuilds=0')

if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        code = str(error) if isinstance(error, ValueError) and re.fullmatch(r'[A-Z0-9_]{1,96}', str(error)) else type(error).__name__
        print(json.dumps({'status': 'readonly-check-failed', 'code': code}))
        raise SystemExit(1)
