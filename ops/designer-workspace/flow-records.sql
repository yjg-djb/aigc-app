-- Fixed, bounded record evidence. No prompt, asset URL, raw identity or user ID output.
with recent_jobs as materialized (
 select j.*,a.agent from public.ai_generation_jobs j
 join public.ai_agent_app_tasks a on a.generation_id=j.id
 order by j.created_at desc,j.id desc limit 16
), sources as (
 select s.*,j.status job_status,
 exists(select 1 from public.ai_design_confirmations c
   where c.generation_id=s.generation_id and c.user_id=s.user_id) confirmed,
 coalesce(r.state='active' and r.expires_at>transaction_timestamp()
   and r.sha256=s.asset_sha256 and j.storage_path=r.object_key
   and j.image_url='/api/ai/private-results/'||j.id::text||'/content',false) usable_now
 from public.ai_confirmed_design_sources s
 join public.ai_generation_jobs j on j.id=s.generation_id and j.user_id=s.user_id
 left join public.ai_private_results r on r.generation_id=s.generation_id and r.user_id=s.user_id
), job_rows as (
 select j.created_at,j.id,jsonb_build_object(
 'ref',left(md5(j.id::text),12),'agent',j.agent,'createdAt',j.created_at,
 'status',j.status,'failureCode',case when j.error_code ~ '^[A-Za-z0-9_.:-]{1,96}$'
   then j.error_code when j.error_code is not null then 'NONSTANDARD_CODE_REDACTED' end,
 'attempts',j.attempt_count,
 'firstStartDelaySeconds',round(extract(epoch from j.started_at-j.created_at)::numeric,3),
 'startToTerminalSeconds',round(extract(epoch from j.completed_at-j.started_at)::numeric,3),
 'unfinishedAgeSeconds',case when j.status in('queued','processing','cancel_requested')
   then round(extract(epoch from transaction_timestamp()-j.created_at)::numeric,3) end,
 'sessionRef',left(md5(g.session_id::text),12),'sessionVersion',g.session_version,
 'explicitlyConfirmed',case when j.agent='creative' then coalesce(s.confirmed,false) end,
 'sourceImageUsableNow',case when j.agent='creative' then coalesce(s.usable_now,false) end,
 'displayMode',case when j.agent='display' then
   case when j.input->'display_agent'->>'mode'='try_on' then 'try_on' else 'confirmed_design' end end,
 'engineRef',left(md5(coalesce(ds.task_id,cs.task_id)::text),12),
 'dispatchState',coalesce(ds.state,cs.state),
 'selectedSource',case when j.agent='display' and j.input->'display_agent'->>'mode' is distinct from 'try_on'
   then jsonb_build_object(
    'ref',left(md5(c.generation_id::text),12),
    'confirmationFound',c.id is not null,
    'versionMatches',coalesce(j.input->'display_agent'->'selection'->>'sourceTaskVersion'=ss.task_version::text,false),
    'taskMatches',coalesce(j.input->'display_agent'->'selection'->>'sourceTaskId'=ss.task_id::text,false),
    'identityMatches',coalesce(j.input->'display_agent'->'selection'->>'identityFingerprintSha256'=ss.identity_sha256,false),
    'sourceUsableNow',coalesce(ss.usable_now,false),
    'dispatchBriefMatches',case when ds.generation_id is not null
      then coalesce(ds.request_body::jsonb->'design_brief'=ss.brief_json::jsonb,false) end) end,
 'tryOnItems',case when j.agent='display' and j.input->'display_agent'->>'mode'='try_on'
   then coalesce((select jsonb_agg(jsonb_build_object(
    'position',i.position,'source',i.source,'ref',left(md5(i.source_id::text),12),'slot',i.slot,
    'workConfirmed',case when i.source='work' then coalesce(w.confirmed,false) end,
    'workImageMatchesSnapshot',case when i.source='work'
      then coalesce(i.snapshot_json::jsonb->'asset'->'record'->>'sha256'=w.asset_sha256,false) end,
    'workSourceUsableNow',case when i.source='work' then coalesce(w.usable_now,false) end
   ) order by i.position) from public.ai_try_on_items i
     left join sources w on i.source='work' and w.generation_id=i.source_id and w.user_id=i.user_id
     where i.generation_id=j.id and i.user_id=j.user_id),'[]'::jsonb) end,
 'publicationState',p.state,
 'publishedAssets',(select count(*) from public.ai_display_publication_objects o
   where o.generation_id=j.id and o.user_id=j.user_id and o.state='published'),
 'unexpiredPublishedAssets',(select count(*) from public.ai_display_publication_objects o
   where o.generation_id=j.id and o.user_id=j.user_id and o.state='published'
     and o.expires_at>transaction_timestamp())
 ) value from recent_jobs j
 left join public.ai_designer_generations g on g.id=j.id and g.user_id=j.user_id
 left join sources s on s.generation_id=j.id and s.user_id=j.user_id
 left join public.ai_agent_submissions cs on cs.generation_id=j.id and cs.user_id=j.user_id
 left join public.ai_display_agent_submissions ds on ds.generation_id=j.id and ds.user_id=j.user_id
 left join public.ai_design_confirmations c
   on c.id::text=j.input->'display_agent'->'selection'->>'confirmationId' and c.user_id=j.user_id
 left join sources ss on ss.generation_id=c.generation_id and ss.user_id=j.user_id and ss.project_id=j.project_id
 left join public.ai_display_publications p on p.generation_id=j.id and p.user_id=j.user_id
), session_rows as (
 select s.updated_at,s.id,jsonb_build_object(
 'ref',left(md5(s.id::text),12),'version',s.version,'updatedAt',s.updated_at,
 'storedDraftRow',d.session_id is not null,'draftRevision',d.revision,
 'hasNonblankText',coalesce(d.text ~ '[^[:space:]　]',false),
 'pendingMarkerPresent',d.pending_turn_id is not null,
 'pendingMarkerAdmitted',case when d.pending_turn_id is not null then exists(
   select 1 from public.ai_designer_turns mt where mt.id=d.pending_turn_id
    and mt.session_id=s.id and mt.user_id=s.user_id) end,
 'latestTurn',case when t.id is not null then jsonb_build_object(
   'ref',left(md5(t.id::text),12),'expectedVersion',t.expected_version,'state',t.state,
   'failureCode',case when t.failure_code ~ '^[A-Za-z0-9_.:-]{1,96}$' then t.failure_code
     when t.failure_code is not null then 'NONSTANDARD_CODE_REDACTED' end,
   'createdAt',t.created_at,
   'startToTerminalSeconds',round(extract(epoch from t.finished_at-t.started_at)::numeric,3)) end,
 'latestGeneration',case when g.id is not null then jsonb_build_object(
   'ref',left(md5(g.id::text),12),'sessionVersion',g.session_version,'status',g.status,
   'explicitlyConfirmed',coalesce(g.confirmed,false)) end
 ) value
 from (select * from public.ai_designer_sessions order by updated_at desc,id desc limit 8) s
 left join designer_workspace.drafts d on d.session_id=s.id and d.user_id=s.user_id
 left join lateral (select * from public.ai_designer_turns where session_id=s.id and user_id=s.user_id
   order by created_at desc,id desc limit 1) t on true
 left join lateral (select g.id,g.session_version,j.status,ss.confirmed
   from public.ai_designer_generations g join public.ai_generation_jobs j on j.id=g.id and j.user_id=g.user_id
   left join sources ss on ss.generation_id=g.id and ss.user_id=g.user_id
   where g.session_id=s.id and g.user_id=s.user_id order by g.session_version desc,g.created_at desc,g.id desc limit 1) g on true
)
select jsonb_build_object(
 'checkedAt',transaction_timestamp(),'transactionReadOnly',current_setting('transaction_read_only'),
 'counts',jsonb_build_object(
   'sessions',(select count(*) from public.ai_designer_sessions),
   'storedDraftRows',(select count(*) from designer_workspace.drafts),
   'confirmedDistinctWorks',(select count(*) from sources where confirmed),
   'confirmedUsableImagesNow',(select count(*) from sources where confirmed and usable_now and job_status='completed'),
   'completedUnconfirmedCreatives',(select count(*) from public.ai_generation_jobs j
      join public.ai_agent_app_tasks a on a.generation_id=j.id and a.agent='creative'
      where j.status='completed' and not exists(select 1 from public.ai_design_confirmations c
        where c.generation_id=j.id and c.user_id=j.user_id))),
 'taskStates',coalesce((select jsonb_agg(to_jsonb(q) order by agent,status) from
   (select a.agent,j.status,count(*) amount from public.ai_generation_jobs j
    join public.ai_agent_app_tasks a on a.generation_id=j.id group by a.agent,j.status) q),'[]'::jsonb),
 'recentSessions',coalesce((select jsonb_agg(value order by updated_at desc,id desc) from session_rows),'[]'::jsonb),
 'recentTasks',coalesce((select jsonb_agg(value order by created_at desc,id desc) from job_rows),'[]'::jsonb)
) report;
