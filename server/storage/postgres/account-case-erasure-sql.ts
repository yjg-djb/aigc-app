export const accountCaseSql=String.raw`
create table account_erasure.case_schema(version integer primary key check(version=1),checksum text not null,authority text not null);
create table account_erasure.case_batches(request_id uuid primary key references account_erasure.jobs(request_id),owner_id uuid not null references public.profiles(id),captured_at timestamptz not null default clock_timestamp(),completed_at timestamptz);
create table account_erasure.case_sources(relation text not null,source_id uuid not null,privacy_payload jsonb not null,source_sha256 text,masked_sha256 text not null,terminal_at timestamptz not null,retain_until timestamptz not null,minimized_at timestamptz,expired_at timestamptz,primary key(relation,source_id),check(retain_until>terminal_at),check(isfinite(retain_until)),check((expired_at is null)=(source_sha256 is not null)));
create table account_erasure.case_owners(request_id uuid not null references account_erasure.jobs(request_id),owner_id uuid not null references public.profiles(id),relation text not null,source_id uuid not null,primary key(request_id,relation,source_id),foreign key(relation,source_id) references account_erasure.case_sources(relation,source_id));
create index account_case_due on account_erasure.case_sources(retain_until,relation,source_id) where expired_at is null;
revoke all on account_erasure.case_schema,account_erasure.case_batches,account_erasure.case_sources,account_erasure.case_owners from public;
create function account_erasure.case_hash(value jsonb) returns text language sql immutable set search_path=pg_catalog as $$select encode(sha256(convert_to(value::text,'UTF8')),'hex')$$;
create function account_erasure.case_resource_owner(kind text,key uuid) returns uuid language sql stable security definer set search_path=pg_catalog,public as $$
 select case kind when 'creation' then (select user_id from public.creation_projects where id=key) when 'comment' then (select user_id from public.content_comments where id=key) end
$$;
create function account_erasure.case_context(owner uuid,phase text) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select current_setting('role',true)='ido_account_erasure_coordinator' and phase=current_setting('app.erasure_step',true) and owner=nullif(current_setting('app.account_id',true),'')::uuid and exists(select 1 from account_erasure.jobs j join public.profiles p on p.id=j.user_id join public.account_deletion_requests d on d.id=j.request_id and d.user_id=p.id where j.user_id=owner and p.account_domain='consumer' and p.account_status='deletion_executing' and d.status='executing' and j.state='leased' and j.next_step=phase and j.lease_until>clock_timestamp() and j.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and j.token=nullif(current_setting('app.erasure_token',true),'')::uuid and p.identity_issuer=current_setting('app.erasure_issuer',true) and p.identity_subject=current_setting('app.erasure_subject',true))
$$;
create function account_erasure.case_after_sale_terminal(key uuid) returns timestamptz language plpgsql stable security definer set search_path=pg_catalog,public as $$declare r public.after_sale_requests;t timestamptz;begin
 select * into r from public.after_sale_requests where id=key;
 if not found or r.status not in('refund_confirmed','resolved','rejected','withdrawn') then raise exception 'ACCOUNT_ERASURE_CASE_OPEN';end if;
 t:=case when r.status='refund_confirmed' then r.refund_confirmed_at else r.resolved_at end;
 if t is null or not isfinite(t) or t<r.created_at or t>clock_timestamp() or exists(select 1 from public.payment_refunds where after_sale_id=key and (status<>'succeeded' or completed_at is null)) then raise exception 'ACCOUNT_ERASURE_CASE_OUTCOME_UNCONFIRMED';end if;
 select greatest(t,max(completed_at)) into t from public.payment_refunds where after_sale_id=key;
 return t;
end $$;
create function account_erasure.case_candidates(owner uuid) returns table(relation text,source_id uuid) language sql stable security definer set search_path=pg_catalog,public as $$
 select 'after_sale_requests',r.id from public.after_sale_requests r where r.user_id=owner
 union select 'after_sale_events',e.id from public.after_sale_events e join public.after_sale_requests r on r.id=e.request_id where r.user_id=owner
 union select 'after_sale_messages',m.id from public.after_sale_messages m join public.after_sale_requests r on r.id=m.request_id where r.user_id=owner
 union select 'content_reports',r.id from public.content_reports r where r.reporter_id=owner or account_erasure.case_resource_owner(r.resource_type,r.resource_id)=owner
 union select 'content_moderation_appeals',r.id from public.content_moderation_appeals r where r.submitted_by=owner or account_erasure.case_resource_owner(r.resource_type,r.resource_id)=owner
 union select 'content_moderation_events',r.id from public.content_moderation_events r where r.actor_id=owner or account_erasure.case_resource_owner(r.resource_type,r.resource_id)=owner or exists(select 1 from public.content_reports p where p.id=r.report_id and p.reporter_id=owner) or exists(select 1 from public.content_moderation_appeals a where a.id=r.appeal_id and a.submitted_by=owner)
 union select q.relation,q.source_id from account_erasure.case_owners q where q.owner_id=owner and q.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid
$$;
create function account_erasure.case_row(kind text,key uuid) returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public set timezone='UTC' as $$declare v jsonb;begin
 if kind not in('after_sale_requests','after_sale_events','after_sale_messages','content_reports','content_moderation_appeals','content_moderation_events') then raise exception 'ACCOUNT_ERASURE_CASE_SCOPE_REQUIRED';end if;
 execute format('select to_jsonb(r) from public.%I r where id=$1',kind) into v using key;
 if v is null then raise exception 'ACCOUNT_ERASURE_CASE_SOURCE_MISSING';end if;return v;
end $$;
create function account_erasure.case_mask(kind text,v jsonb) returns jsonb language plpgsql immutable set search_path=pg_catalog as $$begin
 if kind='after_sale_requests' then return v||jsonb_build_object('reason','','consumer_evidence','{}'::jsonb,'merchant_response','','platform_decision','','return_address','{}'::jsonb,'return_tracking_carrier',null,'return_tracking_no',null,'inspection_note',null,'replacement_tracking_carrier',null,'replacement_tracking_no',null);
 elsif kind='after_sale_events' then return v||jsonb_build_object('note','','evidence','{}'::jsonb,'source_event_key','erased-case:'||(v->>'id'));
 elsif kind='after_sale_messages' then return v||jsonb_build_object('body','','attachments','[]'::jsonb,'source_event_key','erased-case:'||(v->>'id'));
 elsif kind='content_reports' then return v||jsonb_build_object('details','','resolution',null,'request_fingerprint','erased-case:'||(v->>'id'),'source_event_key','erased-case:'||(v->>'id'));
 elsif kind='content_moderation_appeals' then return v||jsonb_build_object('reason','','resolution_note',null,'source_event_key','erased-case:'||(v->>'id'));
 elsif kind='content_moderation_events' then return v||jsonb_build_object('reason',null,'metadata','{}'::jsonb,'source_event_key','erased-case:'||(v->>'id'));
 else raise exception 'ACCOUNT_ERASURE_CASE_SCOPE_REQUIRED';end if;
end $$;
create function account_erasure.case_privacy(kind text,v jsonb) returns jsonb language plpgsql immutable set search_path=pg_catalog as $$begin
 if kind='after_sale_requests' then return (select jsonb_object_agg(key,value) from jsonb_each(v) where key=any(array['reason','consumer_evidence','merchant_response','platform_decision','return_address','return_tracking_carrier','return_tracking_no','inspection_note','replacement_tracking_carrier','replacement_tracking_no']));
 elsif kind='after_sale_events' then return (select jsonb_object_agg(key,value) from jsonb_each(v) where key=any(array['note','evidence','source_event_key']));
 elsif kind='after_sale_messages' then return (select jsonb_object_agg(key,value) from jsonb_each(v) where key=any(array['body','attachments','source_event_key']));
 elsif kind='content_reports' then return (select jsonb_object_agg(key,value) from jsonb_each(v) where key=any(array['details','resolution','request_fingerprint','source_event_key']));
 elsif kind='content_moderation_appeals' then return (select jsonb_object_agg(key,value) from jsonb_each(v) where key=any(array['reason','resolution_note','source_event_key']));
 elsif kind='content_moderation_events' then return (select jsonb_object_agg(key,value) from jsonb_each(v) where key=any(array['reason','metadata','source_event_key']));
 else raise exception 'ACCOUNT_ERASURE_CASE_SCOPE_REQUIRED';end if;
end $$;
-- No guessed attachment ownership. Unknown native/file evidence takes an explicit review path.
create function account_erasure.case_preflight(owner uuid) returns void language plpgsql stable security definer set search_path=pg_catalog,public set timezone='UTC' as $$declare c record;v jsonb;t timestamptz;s account_erasure.case_sources;bytes integer:=0;size integer;begin
 if not exists(select 1 from public.profiles where id=owner and account_domain='consumer' and account_status='deletion_executing') then raise exception 'ACCOUNT_ERASURE_CASE_OWNER_REQUIRED';end if;
 if exists(select 1 from public.after_sale_events e join public.after_sale_requests r on r.id=e.request_id where e.actor_id=owner and r.user_id<>owner)
 or exists(select 1 from public.after_sale_messages m join public.after_sale_requests r on r.id=m.request_id where m.sender_id=owner and r.user_id<>owner)
 or exists(select 1 from public.content_reports where assigned_to=owner) or exists(select 1 from public.content_moderation_appeals where reviewed_by=owner)
 then raise exception 'ACCOUNT_ERASURE_CASE_FOREIGN_ROLE_REVIEW_REQUIRED';end if;
 if exists(select 1 from public.after_sale_idempotency i where i.actor_id=owner and (i.scope not in('create','action:'||i.response_id::text) or not exists(select 1 from public.after_sale_requests r where r.id=i.response_id and r.user_id=owner) or i.response_payload is not null and i.response_payload<>'{}'::jsonb)) then raise exception 'ACCOUNT_ERASURE_CASE_IDEMPOTENCY_REVIEW_REQUIRED';end if;
 if exists(select 1 from public.after_sale_message_reads m join public.after_sale_requests r on r.id=m.request_id where m.user_id=owner and r.user_id<>owner) or exists(select 1 from public.after_sale_message_read_authority m join public.after_sale_requests r on r.id=m.request_id where m.user_id=owner and r.user_id<>owner) then raise exception 'ACCOUNT_ERASURE_CASE_FOREIGN_ROLE_REVIEW_REQUIRED';end if;
 if (select count(*) from (select 1 from account_erasure.case_candidates(owner) limit 1001) q)>1000 then raise exception 'ACCOUNT_ERASURE_CASE_BATCH_LIMIT';end if;
 for c in select * from account_erasure.case_candidates(owner) order by relation,source_id loop
  v:=account_erasure.case_row(c.relation,c.source_id);
  select * into s from account_erasure.case_sources where relation=c.relation and source_id=c.source_id;
  if found then
   if s.expired_at is null and account_erasure.case_hash(v||s.privacy_payload)<>s.source_sha256 then raise exception 'ACCOUNT_ERASURE_CASE_ARCHIVE_CHANGED';end if;
   if (s.minimized_at is null and s.source_sha256<>account_erasure.case_hash(v)) or (s.minimized_at is not null and s.masked_sha256<>account_erasure.case_hash(v)) then raise exception 'ACCOUNT_ERASURE_CASE_SOURCE_CHANGED';end if;continue;
  end if;
  if c.relation like 'after_sale_%' then
   t:=account_erasure.case_after_sale_terminal(case when c.relation='after_sale_requests' then c.source_id else (v->>'request_id')::uuid end);
   if c.relation='after_sale_requests' and (v->'consumer_evidence'<>'{}'::jsonb or jsonb_typeof(v->'return_address')<>'object' or exists(select 1 from jsonb_each(v->'return_address') a where jsonb_typeof(a.value) not in('string','null'))) or c.relation='after_sale_events' and v->'evidence'<>'{}'::jsonb or c.relation='after_sale_messages' and v->'attachments'<>'[]'::jsonb then raise exception 'ACCOUNT_ERASURE_CASE_ATTACHMENT_REVIEW_REQUIRED';end if;
  elsif c.relation='content_reports' then
   if v->>'status' not in('resolved','dismissed') then raise exception 'ACCOUNT_ERASURE_CASE_OPEN';end if;t:=(v->>'resolved_at')::timestamptz;
  elsif c.relation='content_moderation_appeals' then
   if v->>'status' not in('approved','rejected') then raise exception 'ACCOUNT_ERASURE_CASE_OPEN';end if;t:=(v->>'reviewed_at')::timestamptz;
  else
   if v->'metadata'<>'{}'::jsonb then raise exception 'ACCOUNT_ERASURE_CASE_EVENT_METADATA_REVIEW_REQUIRED';end if;
   if exists(select 1 from public.content_reports r where r.resource_type=v->>'resource_type' and r.resource_id=(v->>'resource_id')::uuid and r.status not in('resolved','dismissed')) or exists(select 1 from public.content_moderation_appeals r where r.resource_type=v->>'resource_type' and r.resource_id=(v->>'resource_id')::uuid and r.status='pending') then raise exception 'ACCOUNT_ERASURE_CASE_OPEN';end if;
   t:=(v->>'created_at')::timestamptz;
  end if;
  if c.relation in('after_sale_events','after_sale_messages') then t:=greatest(t,(v->>'created_at')::timestamptz);end if;
  if t is null or not isfinite(t) or t>clock_timestamp() or t<(v->>'created_at')::timestamptz then raise exception 'ACCOUNT_ERASURE_CASE_OUTCOME_UNCONFIRMED';end if;
  if account_erasure.case_privacy(c.relation,v)::text ~* '(https?://|oss://|data:|/api/|objectKey|storageIdentity)' then raise exception 'ACCOUNT_ERASURE_CASE_ATTACHMENT_REVIEW_REQUIRED';end if;
 end loop;
end $$;
create function account_erasure.case_capture(owner uuid) returns void language plpgsql security definer set search_path=pg_catalog,public set timezone='UTC' as $$declare c record;v jsonb;t timestamptz;request uuid:=nullif(current_setting('app.erasure_request',true),'')::uuid;begin
 if not account_erasure.case_context(owner,'private_data') then raise exception 'ACCOUNT_ERASURE_CASE_AUTHORITY_REQUIRED';end if;
 perform account_erasure.case_preflight(owner);
 for c in select * from account_erasure.case_candidates(owner) order by relation,source_id loop
  v:=account_erasure.case_row(c.relation,c.source_id);
  if c.relation like 'after_sale_%' then t:=account_erasure.case_after_sale_terminal(case when c.relation='after_sale_requests' then c.source_id else (v->>'request_id')::uuid end);
   -- The buyer's transaction retention period is based on the later real order/refund/case end.
   select greatest(t,o.completed_at,o.cancelled_at,o.refunded_at) into t from public.orders o join public.after_sale_requests r on r.order_id=o.id where r.id=case when c.relation='after_sale_requests' then c.source_id else (v->>'request_id')::uuid end;
  else t:=case c.relation when 'content_reports' then (v->>'resolved_at')::timestamptz when 'content_moderation_appeals' then (v->>'reviewed_at')::timestamptz else (v->>'created_at')::timestamptz end;end if;
  if c.relation in('after_sale_events','after_sale_messages') then t:=greatest(t,(v->>'created_at')::timestamptz);end if;
  insert into account_erasure.case_sources(relation,source_id,privacy_payload,source_sha256,masked_sha256,terminal_at,retain_until)
   values(c.relation,c.source_id,account_erasure.case_privacy(c.relation,v),account_erasure.case_hash(v),account_erasure.case_hash(account_erasure.case_mask(c.relation,v)),t,t+case when c.relation like 'after_sale_%' then interval '3 years' else interval '6 months' end) on conflict do nothing;
  insert into account_erasure.case_owners values(request,owner,c.relation,c.source_id) on conflict do nothing;
 end loop;
 insert into account_erasure.case_batches(request_id,owner_id) values(request,owner) on conflict do nothing;
end $$;
create function account_erasure.case_minimize_allowed(kind text,before_row jsonb,after_row jsonb) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select account_erasure.case_context(nullif(current_setting('app.account_id',true),'')::uuid,'database') and account_erasure.purchase_independent_plan_ready(nullif(current_setting('app.account_id',true),'')::uuid,nullif(current_setting('app.erasure_request',true),'')::uuid)
 and after_row=account_erasure.case_mask(kind,before_row) and exists(select 1 from account_erasure.case_sources s join account_erasure.case_owners q using(relation,source_id) where s.relation=kind and s.source_id=(before_row->>'id')::uuid and q.owner_id=nullif(current_setting('app.account_id',true),'')::uuid and q.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and s.source_sha256=account_erasure.case_hash(before_row) and s.masked_sha256=account_erasure.case_hash(after_row) and s.minimized_at is null)
$$;
create function account_erasure.case_financial_guard() returns trigger language plpgsql set search_path=pg_catalog,public as $$begin
 if TG_TABLE_SCHEMA='public' and TG_TABLE_NAME='after_sale_events' and TG_OP='UPDATE' and account_erasure.case_minimize_allowed(TG_TABLE_NAME,to_jsonb(OLD),to_jsonb(NEW)) then return NEW;end if;
 raise exception 'FINANCIAL_EVIDENCE_IMMUTABLE';
end $$;
drop trigger after_sale_events_immutable on public.after_sale_events;
create trigger after_sale_events_immutable before update or delete on public.after_sale_events for each row execute function account_erasure.case_financial_guard();
create function account_erasure.case_guard_write() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$declare v jsonb;owner uuid;key uuid;begin
 if TG_OP='UPDATE' and TG_TABLE_NAME in('after_sale_requests','after_sale_events','after_sale_messages','content_reports','content_moderation_appeals','content_moderation_events') and account_erasure.case_minimize_allowed(TG_TABLE_NAME,to_jsonb(OLD),to_jsonb(NEW)) then return NEW;end if;
 if TG_OP='DELETE' and TG_TABLE_NAME in('after_sale_message_reads','after_sale_message_read_authority','after_sale_idempotency') and account_erasure.case_context((to_jsonb(OLD)->>'user_id')::uuid,'database') then return OLD;end if;
 if TG_OP='DELETE' and TG_TABLE_NAME='after_sale_idempotency' and account_erasure.case_context((to_jsonb(OLD)->>'actor_id')::uuid,'database') then return OLD;end if;
 for v in select x from unnest(case TG_OP when 'INSERT' then array[to_jsonb(NEW)] when 'DELETE' then array[to_jsonb(OLD)] else array[to_jsonb(OLD),to_jsonb(NEW)] end) x loop
  if TG_TABLE_NAME='after_sale_requests' then owner:=(v->>'user_id')::uuid;
  elsif TG_TABLE_NAME in('after_sale_events','after_sale_messages','after_sale_message_reads','after_sale_message_read_authority') then select user_id into owner from public.after_sale_requests where id=(v->>'request_id')::uuid;
  elsif TG_TABLE_NAME='after_sale_idempotency' then owner:=(v->>'actor_id')::uuid;
  else owner:=coalesce((v->>'reporter_id')::uuid,(v->>'submitted_by')::uuid,(v->>'actor_id')::uuid);end if;
  if owner is not null then perform 1 from public.profiles where id=owner and account_status in('active','deletion_scheduled') for update;if not found then raise exception 'ACCOUNT_ERASURE_CASE_OWNER_FROZEN';end if;end if;
  if TG_TABLE_NAME in('content_reports','content_moderation_appeals','content_moderation_events') then
   owner:=account_erasure.case_resource_owner(v->>'resource_type',(v->>'resource_id')::uuid);
   if owner is null and TG_OP='INSERT' then raise exception 'ACCOUNT_ERASURE_CASE_RESOURCE_UNCONFIRMED';end if;
   if owner is not null then perform 1 from public.profiles where id=owner and account_status in('active','deletion_scheduled') for update;if not found then raise exception 'ACCOUNT_ERASURE_CASE_OWNER_FROZEN';end if;end if;
  end if;
  if TG_TABLE_NAME in('after_sale_requests','after_sale_events','after_sale_messages','content_reports','content_moderation_appeals','content_moderation_events') and exists(select 1 from account_erasure.case_sources where relation=TG_TABLE_NAME and source_id=(v->>'id')::uuid) then raise exception 'ACCOUNT_ERASURE_CASE_RETAINED_SOURCE_LOCKED';end if;
 end loop;
 if TG_OP='DELETE' then return OLD;end if;return NEW;
end $$;
create trigger account_case_write_guard before insert or update or delete on public.after_sale_requests for each row execute function account_erasure.case_guard_write();
create trigger account_case_write_guard before insert or update or delete on public.after_sale_events for each row execute function account_erasure.case_guard_write();
create trigger account_case_write_guard before insert or update or delete on public.after_sale_messages for each row execute function account_erasure.case_guard_write();
create trigger account_case_write_guard before insert or update or delete on public.content_reports for each row execute function account_erasure.case_guard_write();
create trigger account_case_write_guard before insert or update or delete on public.content_moderation_appeals for each row execute function account_erasure.case_guard_write();
create trigger account_case_write_guard before insert or update or delete on public.content_moderation_events for each row execute function account_erasure.case_guard_write();
create trigger account_case_write_guard before insert or update or delete on public.after_sale_idempotency for each row execute function account_erasure.case_guard_write();
create trigger account_case_write_guard before insert or update or delete on public.after_sale_message_reads for each row execute function account_erasure.case_guard_write();
create trigger account_case_write_guard before insert or update or delete on public.after_sale_message_read_authority for each row execute function account_erasure.case_guard_write();
create function account_erasure.case_minimize(owner uuid) returns bigint language plpgsql security definer set search_path=pg_catalog,public as $$declare c record;remaining bigint;request uuid:=nullif(current_setting('app.erasure_request',true),'')::uuid;begin
 if not account_erasure.case_context(owner,'database') or not account_erasure.purchase_independent_plan_ready(owner,request) then raise exception 'ACCOUNT_ERASURE_CASE_AUTHORITY_REQUIRED';end if;
 perform account_erasure.case_preflight(owner);
 if not exists(select 1 from account_erasure.case_batches where request_id=request and owner_id=owner) then raise exception 'ACCOUNT_ERASURE_CASE_CAPTURE_REQUIRED';end if;
 for c in select s.* from account_erasure.case_sources s join account_erasure.case_owners q using(relation,source_id) where q.owner_id=owner and q.request_id=request and s.minimized_at is null order by s.relation,s.source_id limit 100 for update of s loop
  if c.relation='after_sale_requests' then update public.after_sale_requests r set reason='',consumer_evidence='{}'::jsonb,merchant_response='',platform_decision='',return_address='{}'::jsonb,return_tracking_carrier=null,return_tracking_no=null,inspection_note=null,replacement_tracking_carrier=null,replacement_tracking_no=null where r.id=c.source_id;
  elsif c.relation='after_sale_events' then update public.after_sale_events r set note='',evidence='{}'::jsonb,source_event_key='erased-case:'||r.id::text where r.id=c.source_id;
  elsif c.relation='after_sale_messages' then update public.after_sale_messages r set body='',attachments='[]'::jsonb,source_event_key='erased-case:'||r.id::text where r.id=c.source_id;
  elsif c.relation='content_reports' then update public.content_reports r set details='',resolution=null,request_fingerprint='erased-case:'||r.id::text,source_event_key='erased-case:'||r.id::text where r.id=c.source_id;
  elsif c.relation='content_moderation_appeals' then update public.content_moderation_appeals r set reason='',resolution_note=null,source_event_key='erased-case:'||r.id::text where r.id=c.source_id;
  elsif c.relation='content_moderation_events' then update public.content_moderation_events r set reason=null,metadata='{}'::jsonb,source_event_key='erased-case:'||r.id::text where r.id=c.source_id;
  else raise exception 'ACCOUNT_ERASURE_CASE_SCOPE_REQUIRED';end if;
  if not found then raise exception 'ACCOUNT_ERASURE_CASE_SOURCE_MISSING';end if;
  if c.masked_sha256<>account_erasure.case_hash(account_erasure.case_row(c.relation,c.source_id)) then raise exception 'ACCOUNT_ERASURE_CASE_MINIMUM_UNCONFIRMED';end if;
  update account_erasure.case_sources set minimized_at=clock_timestamp() where relation=c.relation and source_id=c.source_id;
 end loop;
 delete from public.after_sale_message_read_authority where user_id=owner;
 delete from public.after_sale_message_reads where user_id=owner;
 delete from public.after_sale_idempotency where actor_id=owner;
 select count(*) into remaining from account_erasure.case_sources s join account_erasure.case_owners q using(relation,source_id) where q.request_id=request and s.minimized_at is null;
 if remaining=0 then update account_erasure.case_batches set completed_at=coalesce(completed_at,clock_timestamp()) where request_id=request;end if;return remaining;
end $$;
create function account_erasure.case_closed(owner uuid,request uuid) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$select exists(select 1 from account_erasure.case_batches where request_id=request and owner_id=owner and completed_at is not null) and not exists(select 1 from account_erasure.case_owners q join account_erasure.case_sources s using(relation,source_id) where q.request_id=request and (s.minimized_at is null or s.masked_sha256<>account_erasure.case_hash(account_erasure.case_row(s.relation,s.source_id))))$$;
create function account_erasure.case_prune() returns bigint language plpgsql security definer set search_path=pg_catalog,public as $$declare n bigint;begin
 if current_setting('role',true)<>'ido_account_case_retention_worker' then raise exception 'ACCOUNT_ERASURE_CASE_AUTHORITY_REQUIRED';end if;
 with due as(select s.relation,s.source_id from account_erasure.case_sources s where s.expired_at is null and s.minimized_at is not null and s.retain_until<=clock_timestamp() and s.masked_sha256=account_erasure.case_hash(account_erasure.case_row(s.relation,s.source_id)) and s.source_sha256=account_erasure.case_hash(account_erasure.case_row(s.relation,s.source_id)||s.privacy_payload) and not exists(select 1 from account_erasure.case_owners q join account_erasure.jobs j on j.request_id=q.request_id join public.profiles p on p.id=q.owner_id where q.relation=s.relation and q.source_id=s.source_id and (j.state<>'completed' or p.account_status<>'deleted')) order by s.retain_until,s.relation,s.source_id limit 100 for update of s skip locked),pruned as(update account_erasure.case_sources s set privacy_payload='{}'::jsonb,source_sha256=null,expired_at=clock_timestamp() from due d where s.relation=d.relation and s.source_id=d.source_id returning 1) select count(*) into n from pruned;return n;
end $$;
do $$declare f record;begin for f in select oid::regprocedure signature from pg_proc where pronamespace='account_erasure'::regnamespace and proname like 'case_%' loop execute format('revoke all on function %s from public',f.signature);end loop;end $$;
grant usage on schema account_erasure to ido_account_erasure_coordinator,ido_account_case_retention_worker,ido_account_content_erasure_worker;
grant execute on function account_erasure.case_preflight(uuid) to ido_account_content_erasure_worker;
grant execute on function account_erasure.case_capture(uuid),account_erasure.case_minimize(uuid),account_erasure.case_preflight(uuid),account_erasure.case_closed(uuid,uuid) to ido_account_erasure_coordinator;
grant execute on function account_erasure.case_prune() to ido_account_case_retention_worker;
`;
