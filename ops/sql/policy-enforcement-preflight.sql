-- Read-only staging evidence for policy-enforcement migrations 80-82.
-- Run with a database role that can inspect catalog metadata. Do not add
-- business payloads or database statement text to the captured evidence.

-- 1. Migration presence and ordering.
with expected(version) as (
  values
    ('20260731161303'),
    ('20260731163743'),
    ('20260731170548'),
    ('20260801023033'),
    ('20260801060925')
), applied as (
  select version::text
  from supabase_migrations.schema_migrations
)
select pg_catalog.jsonb_build_object(
  'observedMigrationVersion',(select pg_catalog.max(version) from applied),
  'missingMigrationVersions',coalesce(
    (select pg_catalog.jsonb_agg(expected.version order by expected.version)
     from expected
     where not exists (
       select 1 from applied where applied.version=expected.version
     )),
    '[]'::jsonb
  )
) as migration_evidence;

-- 2. Exact function discovery, invoker mode, fixed search_path and grants.
with expected(signature) as (
  values
    ('public.evaluate_sensitive_policy_v1(text,text)'),
    ('public.evaluate_product_rights_v1(uuid,uuid,uuid,uuid,timestamp with time zone)'),
    ('public.lock_policy_governance_mutation_v2()'),
    ('public.assert_sensitive_policy_snapshot_v2(text,text,text,uuid[],integer,boolean,text)'),
    ('public.assert_product_rights_v2(uuid,uuid,uuid,uuid,timestamp with time zone)'),
    ('public.evaluate_sensitive_policy_batch_v1(text,jsonb)'),
    ('public.get_product_review_policy_inputs_v1(jsonb)'),
    ('public.build_product_review_snapshot(uuid)'),
    ('public.get_merchant_product_mutation_replay_v2(uuid,uuid,text,uuid,text)'),
    ('public.create_merchant_product_idempotent_v2(uuid,uuid,uuid,text,jsonb,text)'),
    ('public.update_merchant_product_idempotent_v2(uuid,uuid,uuid,uuid,text,timestamp with time zone,jsonb,text)'),
    ('public.review_product_version_v2(uuid,uuid,text,text,uuid,text,text,uuid[],integer,boolean,text)'),
    ('public.review_product_versions_batch_idempotent_v2(uuid,text,text,jsonb,uuid,text)'),
    ('public.upsert_content_publication_idempotent_v2(uuid,uuid,integer,jsonb,text,text,uuid[],integer,boolean,text,text,text)'),
    ('public.assert_sensitive_policy_snapshot_match_v3(text,text,text,uuid[],integer,boolean,text)'),
    ('public.create_content_comment_idempotent_v2(uuid,uuid,uuid,text,text,text,uuid[],integer,boolean,text,text,text)'),
    ('public.validate_atomic_ai_safety_event_v3(jsonb,uuid,uuid,text,text,text,integer,boolean)'),
    ('public.insert_atomic_ai_safety_event_v3(jsonb,uuid)'),
    ('public.get_ai_generation_admission_replay_v3(uuid,uuid,text,text)'),
    ('public.admit_new_ai_generation_job_v3(jsonb,integer,integer,integer,text,text,text,uuid[],integer,boolean,text,jsonb)'),
    ('public.admit_retry_ai_generation_job_v3(uuid,uuid,integer,integer,integer,text,text,text,uuid[],integer,boolean,text,jsonb)'),
    ('public.retry_ai_generation_from_task_idempotent_v2(uuid,uuid,text,text,integer,integer,integer,text,text,text,uuid[],integer,boolean,text,jsonb)')
), resolved as (
  select expected.signature,pg_catalog.to_regprocedure(expected.signature) as function_oid
  from expected
), audited as (
  select
    resolved.signature,
    resolved.function_oid,
    procedure.prosecdef,
    procedure.proconfig,
    procedure.proacl,
    procedure.proowner,
    case when resolved.function_oid is null then false
      else pg_catalog.has_function_privilege('anon',resolved.function_oid,'EXECUTE') end
      as anon_execute,
    case when resolved.function_oid is null then false
      else pg_catalog.has_function_privilege('authenticated',resolved.function_oid,'EXECUTE') end
      as authenticated_execute,
    case when resolved.function_oid is null then false
      else pg_catalog.has_function_privilege('service_role',resolved.function_oid,'EXECUTE') end
      as service_role_execute
  from resolved
  left join pg_catalog.pg_proc procedure on procedure.oid=resolved.function_oid
), summarized as (
  select
    *,
    coalesce(
      exists (
        select 1
        from pg_catalog.unnest(coalesce(proconfig,'{}'::text[])) setting
        where setting in ('search_path=','search_path=""')
      ),
      false
    ) as empty_search_path,
    coalesce(
      exists (
        select 1
        from pg_catalog.aclexplode(
          coalesce(proacl,pg_catalog.acldefault('f',proowner))
        ) privilege
        where privilege.grantee=0 and privilege.privilege_type='EXECUTE'
      ),
      false
    ) as public_execute
  from audited
)
select pg_catalog.jsonb_build_object(
  'expectedFunctionCount',(select pg_catalog.count(*) from expected),
  'discoveredFunctionCount',pg_catalog.count(function_oid),
  'missingSignatures',coalesce(
    pg_catalog.jsonb_agg(signature order by signature)
      filter (where function_oid is null),'[]'::jsonb
  ),
  'securityDefinerSignatures',coalesce(
    pg_catalog.jsonb_agg(signature order by signature)
      filter (where coalesce(prosecdef,false)),'[]'::jsonb
  ),
  'unsafeSearchPathSignatures',coalesce(
    pg_catalog.jsonb_agg(signature order by signature)
      filter (where function_oid is not null and not empty_search_path),'[]'::jsonb
  ),
  'publicExecutableSignatures',coalesce(
    pg_catalog.jsonb_agg(signature order by signature)
      filter (where public_execute),'[]'::jsonb
  ),
  'anonExecutableSignatures',coalesce(
    pg_catalog.jsonb_agg(signature order by signature)
      filter (where anon_execute),'[]'::jsonb
  ),
  'authenticatedExecutableSignatures',coalesce(
    pg_catalog.jsonb_agg(signature order by signature)
      filter (where authenticated_execute),'[]'::jsonb
  ),
  'serviceRoleMissingSignatures',coalesce(
    pg_catalog.jsonb_agg(signature order by signature)
      filter (where function_oid is not null and not service_role_execute),'[]'::jsonb
  )
) as function_contract_evidence
from summarized;

-- 3. Policy-summary constraints must exist and be validated.
with expected(table_schema,table_name,constraint_name) as (
  values
    ('public','products','products_policy_summary_v2_check'),
    ('public','creation_projects','creation_publication_policy_summary_v2_check'),
    ('public','content_publication_events','content_event_policy_summary_v2_check'),
    ('public','content_comments','content_comments_policy_summary_v2_check')
), audited as (
  select
    expected.*,
    constraint_row.oid as constraint_oid,
    constraint_row.convalidated,
    constraint_row.contype
  from expected
  left join pg_catalog.pg_namespace namespace
    on namespace.nspname=expected.table_schema
  left join pg_catalog.pg_class relation
    on relation.relnamespace=namespace.oid and relation.relname=expected.table_name
  left join pg_catalog.pg_constraint constraint_row
    on constraint_row.conrelid=relation.oid
    and constraint_row.conname=expected.constraint_name
)
select pg_catalog.jsonb_build_object(
  'expectedConstraintCount',pg_catalog.count(*),
  'discoveredConstraintCount',pg_catalog.count(constraint_oid),
  'missingConstraints',coalesce(
    pg_catalog.jsonb_agg(table_schema||'.'||table_name||'.'||constraint_name
      order by table_schema,table_name,constraint_name)
      filter (where constraint_oid is null),'[]'::jsonb
  ),
  'unvalidatedConstraints',coalesce(
    pg_catalog.jsonb_agg(table_schema||'.'||table_name||'.'||constraint_name
      order by table_schema,table_name,constraint_name)
      filter (where constraint_oid is not null
        and (not convalidated or contype<>'c')),'[]'::jsonb
  )
) as constraint_evidence
from audited;

-- 4. Privacy-minimized lock snapshot. Capture totals before and after the
-- isolated concurrency test; never capture query text or business arguments.
select pg_catalog.jsonb_build_object(
  'capturedAt',pg_catalog.clock_timestamp(),
  'deadlocksTotal',coalesce(database_stats.deadlocks,0),
  'lockWaiterCount',coalesce(activity.lock_waiter_count,0),
  'oldestLockWaitMs',coalesce(activity.oldest_lock_wait_ms,0),
  'advisoryLockCount',coalesce(lock_stats.advisory_lock_count,0)
) as lock_evidence
from (
  select deadlocks
  from pg_catalog.pg_stat_database
  where datname=pg_catalog.current_database()
) database_stats
cross join (
  select
    pg_catalog.count(*) filter (where wait_event_type='Lock') as lock_waiter_count,
    coalesce(
      pg_catalog.max(
        pg_catalog.extract(epoch from (pg_catalog.clock_timestamp()-query_start))*1000
      ) filter (where wait_event_type='Lock'),
      0
    ) as oldest_lock_wait_ms
  from pg_catalog.pg_stat_activity
  where datname=pg_catalog.current_database()
    and pid<>pg_catalog.pg_backend_pid()
) activity
cross join (
  select pg_catalog.count(*) as advisory_lock_count
  from pg_catalog.pg_locks
  where locktype='advisory'
) lock_stats;
