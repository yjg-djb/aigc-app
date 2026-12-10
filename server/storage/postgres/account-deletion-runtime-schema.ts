import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { MOBILE_AUTH_RETENTION } from "../../context/mobile-auth-retention.ts";
import { ACCOUNT_DELETION_TABLES } from "./account-deletion-execution.ts";
import { assertDisplayErasureCoverage } from "./account-display-erasure.ts";
import { displaySourceErasureFunctions } from "./display-source-erasure-candidate.ts";
import { displayPayloadErasureFunctions } from "./display-payload-erasure-candidate.ts";
import { isolatedReceiptChecksum, selectIsolatedReceiptGuard, verifyContentMutationReceiptSchema } from "./content-mutation-receipt-schema.ts";

const workerFunctions = ["ready()", "claim()", "erase(uuid,uuid)", "defer(uuid)", "inspect(uuid,uuid)", "report_health(text,text,boolean)"];
const identityFunctions=["identity_for_removal(uuid,uuid)","identity_removed(uuid,uuid,text)","prune_auth()"];
const schema = "account_deletion_runtime";
const timeout = "set lock_timeout='3s' set statement_timeout='60s'";
function routine(name: string, args: string, result: string, body: string) {
  return `create function ${schema}.${name}(${args}) returns ${result} language plpgsql security definer
    set search_path=pg_catalog,pg_temp set row_security=off ${timeout} as $procedure$${body}$procedure$;`;
}
const workScope = `if not exists(select 1 from account_deletion_runtime.binding where worker=session_user::name) then
  raise exception 'ACCOUNT_DELETION_WRONG_WORKER'; end if;`;
const identityScope = `if not exists(select 1 from account_deletion_runtime.binding where agent=session_user::name) then
    raise exception 'ACCOUNT_DELETION_WRONG_IDENTITY';end if;`;
const eventHash = "encode(sha256(convert_to(p_id::text,'UTF8')),'hex')";
function event(kind: string, summary: string) {
  return `insert into public.account_security_events(user_id,subject_hash,event_type,summary)
    values(p_id,${eventHash},'deletion.${kind}',${summary});`;
}
function counted(key: string, sql: string) {
  return `${sql}; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('${key}',affected);`;
}
const clears = ACCOUNT_DELETION_TABLES.map(({table,owner}) =>
  counted(table,`delete from ${table} where ${owner.map(field=>`${field}=p_id`).join(" or ")}`)).join("\n");
const requirements = ["profiles","account_deletion_requests","account_security_events","creation_projects","creation_assets",
  "content_creation_events","content_publication_events","creative_materials","ai_private_results","ai_generation_jobs",
  "platform_admin_role_assignments","stores","orders","account_roles","after_sale_requests","payment_refunds",
  "order_item_reviews","product_reviews","content_blocked_authors","content_hidden_creations",
  ...ACCOUNT_DELETION_TABLES.map(rule=>rule.table.slice(7))];
const tableList = [...new Set(requirements)].map(n=>`'public.${n}'`).join(",");
const display = [...displaySourceErasureFunctions,...displayPayloadErasureFunctions];
const routineDigest = "encode(sha256(convert_to(concat_ws('|',p.prosrc,p.proowner::text,p.prolang::text,p.prosecdef::text,p.proconfig::text,p.prorettype::oid::text,p.proargtypes::text,p.prokind::text,p.provolatile::text,p.proacl::text),'UTF8')),'hex')";
const hooks = ["guard_web_request()", "guard_web_profile()"];
const cooling = (q: string) => `${q}.scheduled_for>=${q}.requested_at+interval '168 hours' and ${q}.scheduled_for<=clock_timestamp()`;
const sql = [
  routine("guard_web_request","","trigger",`begin
    if not exists(select 1 from account_deletion_runtime.binding where web=session_user::name) then return new; end if;
    if tg_op='INSERT' then
      if new.status<>'scheduled' or new.version<>1 or new.cancelled_at is not null or
        new.subject_hash<>encode(sha256(convert_to(new.user_id::text,'UTF8')),'hex') then raise exception 'ACCOUNT_DELETION_INVALID_ADMISSION'; end if;
      new.requested_at:=clock_timestamp(); new.scheduled_for:=new.requested_at+interval '168 hours'; new.updated_at:=new.requested_at;
    elsif old.status<>'scheduled' or new.status<>'cancelled' or new.version<>old.version+1 or new.user_id is distinct from old.user_id
      or new.id<>old.id or new.subject_hash<>old.subject_hash or new.requested_at<>old.requested_at or new.scheduled_for<>old.scheduled_for then
      raise exception 'ACCOUNT_DELETION_INVALID_TRANSITION';
    else new.cancelled_at:=clock_timestamp(); new.updated_at:=new.cancelled_at;
    end if; return new; end;`),
  routine("guard_web_profile","","trigger",`begin
    if not exists(select 1 from account_deletion_runtime.binding where web=session_user::name) then return new; end if;
    if tg_op='UPDATE' and old.account_status in('deletion_scheduled','deletion_executing','deleted') and
      (new.id<>old.id or new.identity_issuer is distinct from old.identity_issuer or new.identity_subject is distinct from old.identity_subject or new.account_domain<>old.account_domain) then
      raise exception 'ACCOUNT_DELETION_IDENTITY_MAPPING_IMMUTABLE'; end if;
    if (tg_op='INSERT' or old.account_status is distinct from new.account_status) and (
      new.account_status in('deletion_executing','deleted') or (tg_op='UPDATE' and old.account_status in('deletion_executing','deleted')) or
      (new.account_status='deletion_scheduled' and not exists(select 1 from public.account_deletion_requests where user_id=new.id and status='scheduled')) or
      (tg_op='UPDATE' and old.account_status='deletion_scheduled' and exists(select 1 from public.account_deletion_requests where user_id=new.id and status='scheduled'))) then
      raise exception 'ACCOUNT_DELETION_INVALID_TRANSITION'; end if; return new; end;`),
  routine("ready", "", "boolean", `declare candidate boolean; begin ${workScope}
    if (select count(*) from pg_trigger t join pg_proc p on p.oid=t.tgfoid where p.pronamespace='account_deletion_runtime'::regnamespace
        and t.tgenabled='O' and t.tgtype=23 and not t.tgisinternal and t.tgqual is null
        and ((t.tgname='ido_web_deletion_request' and t.tgrelid='public.account_deletion_requests'::regclass and p.proname='guard_web_request')
          or (t.tgname='ido_web_deletion_profile' and t.tgrelid='public.profiles'::regclass and p.proname='guard_web_profile')))<>2
      or exists(select 1 from unnest(array[${tableList}]) a(t) where to_regclass(t) is null)
      or not exists(select 1 from content_mutation_receipts.schema_version where version=3 and checksum='${isolatedReceiptChecksum}')
      or (select count(*) from account_deletion_runtime.expected_functions)<>13+(select case when display_installed then ${display.length} else 0 end from account_deletion_runtime.binding)
      or exists(select 1 from account_deletion_runtime.expected_functions e left join pg_proc p on p.oid=e.proc_id
        where p.oid is null or ${routineDigest}<>e.digest)
      then raise exception 'ACCOUNT_DELETION_RUNTIME_DRIFT'; end if;
    select display_installed into strict candidate from account_deletion_runtime.binding;
    if (candidate and not exists(select 1 from pg_roles where rolname='ido_display_source_eraser_v1' and not (rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolreplication or rolbypassrls)))
      or candidate is distinct from (to_regclass('public.ai_wearable_items') is not null)
      or candidate is distinct from (to_regclass('public.ai_wearable_source_grants') is not null)
      or candidate is distinct from (to_regprocedure('public.vehicle_product_source_authorized(uuid,jsonb,text)') is not null)
      then raise exception 'ACCOUNT_DELETION_DISPLAY_COVERAGE_REQUIRED'; end if;
    return true; end;`),
  routine("claim", "", "jsonb", `declare r record; p_id uuid; blockers text[]; message text; begin
    perform account_deletion_runtime.ready();
    if not pg_try_advisory_xact_lock(hashtextextended('account-deletion-executor-v1',0)) then return jsonb_build_object('kind','busy'); end if;
    select q.id,q.user_id,q.status,p.identity_issuer,p.identity_subject into r
      from public.account_deletion_requests q join public.profiles p on p.id=q.user_id
      where ${cooling("q")} and q.subject_hash=encode(sha256(convert_to(q.user_id::text,'UTF8')),'hex') and (p.identity_subject is null)=(p.identity_issuer is null) and ((q.status='scheduled' and p.account_status='deletion_scheduled') or
             (q.status='executing' and p.account_status='deletion_executing'))
      order by q.updated_at,q.id limit 1 for update of q,p skip locked;
    if not found then return jsonb_build_object('kind','none'); end if;
    p_id:=r.user_id;
    if r.status='scheduled' then
      blockers:=array_remove(array[
        case when exists(select 1 from public.profiles where id=p_id and coalesce(to_jsonb(profiles)->>'account_domain','consumer')<>'consumer') then 'non_consumer_account' end,
        case when exists(select 1 from public.account_roles where user_id=p_id and active and role='admin')
          or exists(select 1 from public.platform_admin_role_assignments where user_id=p_id) then 'privileged_role' end,
        case when exists(select 1 from public.stores where owner_id=p_id and status in('active','approved')) then 'store_owner' end,
        case when exists(select 1 from public.orders where user_id=p_id and (status in('pending_payment','paid','processing','shipped') or payment_status='refunding')) then 'open_order' end,
        case when exists(select 1 from public.after_sale_requests where user_id=p_id and status not in('refund_confirmed','resolved','rejected','withdrawn')) then 'open_after_sale' end,
        case when exists(select 1 from public.payment_refunds f join public.orders o on o.id=f.order_id where o.user_id=p_id and f.status in('pending','processing')) then 'open_refund' end], null);
      if cardinality(blockers)>0 then
        update public.account_deletion_requests set status='cancelled',version=version+1,cancelled_at=now(),updated_at=now() where id=r.id;
        update public.profiles set account_status='active',updated_at=now() where id=p_id and account_status='deletion_scheduled';
        ${event("blocked","jsonb_build_object('request_id',r.id,'blockers',blockers)")}
        select string_agg(case b when 'non_consumer_account' then '商家或平台管理账号需联系平台处理' when 'privileged_role' then '账号仍有管理权限'
          when 'store_owner' then '账号名下仍有店铺' when 'open_order' then '仍有未完成的订单' when 'open_after_sale' then '仍有处理中的售后'
          when 'open_refund' then '仍有处理中的退款' end,'、' order by ord) into message from unnest(blockers) with ordinality x(b,ord);
        insert into public.notifications(user_id,type,title,body,data,source_event_key) values(p_id,'account_deletion','账号注销未完成',
          message||'，注销申请已自动撤销。处理完成后可以重新申请。',jsonb_build_object('request_id',r.id,'blockers',blockers),'account-deletion-blocked:'||r.id) on conflict do nothing;
        return jsonb_build_object('kind','blocked','requestId',r.id,'userId',p_id,'blockers',blockers);
      end if;
    end if;
    if (select display_installed from account_deletion_runtime.binding) and exists(select 1 from public.ai_generation_jobs
      where user_id=p_id and input->'display_agent'->>'mode' in ('wearable_v1','vehicle_product_v1') and status not in('completed','failed','cancelled')) then
      update public.account_deletion_requests set updated_at=clock_timestamp() where id=r.id;
      return jsonb_build_object('kind','deferred','requestId',r.id,'reason','display_tasks_pending'); end if;
    if r.status='scheduled' then
      update public.account_deletion_requests set status='executing',version=version+1,updated_at=now() where id=r.id;
      update public.profiles set account_status='deletion_executing',updated_at=now() where id=p_id;
      ${event("executing","jsonb_build_object('request_id',r.id)")}
    end if;
    insert into account_deletion_runtime.claims(request,owner_id,issuer,subject) values(r.id,p_id,r.identity_issuer,r.identity_subject) on conflict do nothing;
    if not exists(select 1 from account_deletion_runtime.claims where request=r.id and owner_id=p_id
       and issuer is not distinct from r.identity_issuer and subject is not distinct from r.identity_subject) then raise exception 'ACCOUNT_DELETION_IDENTITY_REQUEST_INVALID';end if;
    return jsonb_build_object('kind','execute','requestId',r.id,'userId',p_id,'identityIssuer',r.identity_issuer,'identitySubject',r.identity_subject);
    end;`),
  routine("erase","p_request uuid,p_id uuid","jsonb",`declare affected integer; counts jsonb:='{}'; step jsonb; begin
    perform account_deletion_runtime.ready();
    perform 1 from public.account_deletion_requests r join public.profiles p on p.id=r.user_id
      join account_deletion_runtime.claims cl on cl.request=r.id and cl.owner_id=r.user_id
      where r.id=p_request and p.id=p_id and ${cooling("r")} and cl.identity_confirmed is not null and cl.issuer is not distinct from p.identity_issuer and cl.subject is not distinct from p.identity_subject and r.status='executing' and p.account_status='deletion_executing' for update of r,p,cl;
    if not found then raise exception 'ACCOUNT_DELETION_STATE_CHANGED'; end if;
    if (select display_installed from account_deletion_runtime.binding) then
      -- These historical operations use their own restricted definer and row policies.
      perform set_config('row_security','on',true);
      step:=public.erase_display_payloads_v1(p_request,p_id)||public.erase_display_sources_v1(p_request,p_id);
      perform set_config('row_security','off',true);
      if step is null then raise exception 'ACCOUNT_DELETION_DISPLAY_COVERAGE_REQUIRED'; end if;
      select coalesce(jsonb_object_agg('display.'||k,v),'{}') into counts from jsonb_each(step) x(k,v);
    end if;
    ${counted("privateResultsRevoked","update public.ai_private_results set state='revoked' where user_id=p_id and state='active'")}
    ${counted("worksWithdrawn","update public.creation_projects set publication_status='deleted',visibility='private',publication_version=publication_version+1,published_at=null,deleted_at=coalesce(deleted_at,now()),updated_at=now() where user_id=p_id and publication_status<>'deleted'")}
    ${counted("workContentCleared","update public.creation_projects set title=null,public_title='',public_body='',payload='{}',cover_asset_ref=null,video_asset_ref=null where user_id=p_id and (title is not null or public_title<>'' or public_body<>'' or payload<>'{}'::jsonb or cover_asset_ref is not null or video_asset_ref is not null)")}
    ${counted("workAssetLinksCleared","delete from public.creation_assets a using public.creation_projects c where a.project_id=c.id and c.user_id=p_id")}
    ${counted("materialsRevoked","update public.creative_materials set state='revoked' where owner_id=p_id and state<>'revoked'")}
    ${clears}
    if to_regclass('public.after_sale_staged_evidence') is not null then
      ${counted("public.after_sale_staged_evidence","delete from public.after_sale_staged_evidence where owner_id=p_id")}
    end if;
    if to_regclass('public.user_identity_verifications') is not null then
      ${counted("public.user_identity_verifications","delete from public.user_identity_verifications where user_id=p_id")}
    end if;
    if to_regclass('public.trust_private_files') is not null then
      ${counted("public.trust_private_files","delete from public.trust_private_files where owner_id=p_id and purpose in ('id_front','id_back')")}
    end if;
    if to_regclass('public.creator_certifications') is not null then
      ${counted("public.creator_certifications","delete from public.creator_certifications where user_id=p_id")}
    end if;
    if to_regclass('public.user_risk_controls') is not null then
      ${counted("public.user_risk_controls","delete from public.user_risk_controls where user_id=p_id")}
    end if;
    if to_regclass('public.store_product_link_authorizations') is not null then
      ${counted("public.store_product_link_authorizations","delete from public.store_product_link_authorizations where creator_user_id=p_id")}
    end if;
    ${counted("productReviewsAnonymized",`update public.product_reviews pr set reviewer_name='已注销用户' from public.order_item_reviews oir join public.orders o on o.id=oir.order_id
      where pr.id=oir.review_id and (oir.user_id=p_id or o.user_id=p_id) and pr.reviewer_name not in ('已注销用户','匿名买家')`)}
    ${counted("public.content_blocked_authors","delete from public.content_blocked_authors where user_id=p_id or author_id=p_id")}
    ${counted("public.content_hidden_creations","delete from public.content_hidden_creations where user_id=p_id")}
    update public.profiles set display_name='已注销用户',bio=null,avatar_url=null,email=null,identity_issuer=null,identity_subject=null,
      account_status='deleted',profile_version=profile_version+1,updated_at=now() where id=p_id;
    update public.account_deletion_requests set status='completed',version=version+1,updated_at=now() where id=p_request;
    insert into account_deletion_runtime.erasure_permits values(pg_current_xact_id(),p_request,p_id);
    perform set_config('app.content_erasure_request',p_request::text,true);
    ${counted("public.content_creation_events","delete from public.content_creation_events where user_id=p_id")}
    ${counted("consumerPublicationEventsCleared",`delete from public.content_publication_events e using public.creation_projects c where e.creation_id=c.id and c.user_id=p_id
      and e.actor_id=p_id and e.actor_role='consumer' and e.action in ('draft_update','publish','delete')`)}
    delete from account_deletion_runtime.erasure_permits where xid=pg_current_xact_id();
    delete from account_deletion_runtime.claims where request=p_request and owner_id=p_id;
    ${event("completed","jsonb_build_object('request_id',p_request,'counts',counts)")}
    return counts; end;`),
  routine("defer","p_request uuid","void",`begin ${workScope} update public.account_deletion_requests r set updated_at=clock_timestamp()
    from account_deletion_runtime.claims c where r.id=p_request and c.request=r.id and c.owner_id=r.user_id and r.status='executing'; end;`),
  routine("inspect","p_request uuid,p_id uuid","jsonb",`declare fact record; begin ${workScope}
    select r.user_id,r.status,p.account_status,e.created_at,e.summary->'counts' counts into strict fact from public.account_deletion_requests r
     join public.profiles p on p.id=r.user_id left join public.account_security_events e on e.user_id=p.id
       and e.event_type='deletion.completed' and e.summary->>'request_id'=r.id::text where r.id=p_request and r.user_id=p_id;
    if fact.status='executing' and fact.account_status='deletion_executing' and fact.created_at is null then return null; end if;
    if fact.status<>'completed' or fact.account_status<>'deleted' or fact.created_at is null or fact.counts is null then raise exception 'DELETION_JOURNAL_DATABASE_CONFLICT'; end if;
    return jsonb_build_object('completedAt',to_char(fact.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'counts',fact.counts); end;`),
  routine("report_health","p_release text,p_issuer text,p_status boolean","void",`begin ${workScope}
    if p_release is null or p_release !~ '^[0-9a-f]{40}$' or p_issuer is null or p_issuer !~ '^https://[^[:space:]?#@]+$'
      or length(p_issuer)>1024 or p_status is null then raise exception 'ACCOUNT_DELETION_HEARTBEAT_INVALID'; end if;
    if p_status then perform account_deletion_runtime.ready(); end if;
    insert into account_deletion_runtime.worker_health(singleton,release_sha,issuer,healthy,checked_at) values(true,p_release,p_issuer,p_status,clock_timestamp())
      on conflict(singleton) do update set release_sha=excluded.release_sha,issuer=excluded.issuer,healthy=excluded.healthy,checked_at=excluded.checked_at; end;`),
  routine("identity_for_removal","p_request uuid,p_id uuid","table(issuer text,subject text)",`begin ${identityScope}
    return query select p.identity_issuer,p.identity_subject from public.account_deletion_requests r join public.profiles p on p.id=r.user_id
      join account_deletion_runtime.claims cl on cl.request=r.id and cl.owner_id=p.id
      and cl.issuer is not distinct from p.identity_issuer and cl.subject is not distinct from p.identity_subject where r.id=p_request and ${cooling("r")} and p.id=p_id and r.status='executing' and p.account_status='deletion_executing' for update of r,p,cl;
    if not found then raise exception 'ACCOUNT_DELETION_IDENTITY_REQUEST_INVALID'; end if; end;`),
  routine("identity_removed","p_request uuid,p_id uuid,p_outcome text","void",`declare bound record; begin ${identityScope}
    select * into strict bound from account_deletion_runtime.identity_for_removal(p_request,p_id);
    if p_outcome is null or p_outcome not in('removed','absent','unlinked') or (bound.issuer is null)<>(bound.subject is null)
      or (bound.subject is null)<>(p_outcome='unlinked') then raise exception 'ACCOUNT_DELETION_IDENTITY_OUTCOME_INVALID'; end if;
    update account_deletion_runtime.claims set identity_confirmed=coalesce(identity_confirmed,p_outcome)
      where request=p_request and owner_id=p_id;
    if not found then raise exception 'ACCOUNT_DELETION_IDENTITY_REQUEST_INVALID';end if;end;`),
  routine("prune_auth","","jsonb",`declare a integer;b integer;c integer;begin ${identityScope}
    if not pg_try_advisory_xact_lock(hashtextextended('mobile-auth-retention-v1',0)) then
      return jsonb_build_object('acquired',false,'challenges',0,'smsReservations',0,'loginReservations',0,'batchLimitReached',false);end if;
    with expired as (select ctid from mobile_auth.sms_challenges where expires_at<=now() order by expires_at limit ${MOBILE_AUTH_RETENTION.batchSize} for update skip locked)
      delete from mobile_auth.sms_challenges t using expired e where t.ctid=e.ctid;get diagnostics a=row_count;
    with expired as (select ctid from mobile_auth.sms_send_reservations where reserved_at<=now()-interval '1 millisecond'*${MOBILE_AUTH_RETENTION.smsQuotaMs} order by reserved_at limit ${MOBILE_AUTH_RETENTION.batchSize} for update skip locked)
      delete from mobile_auth.sms_send_reservations t using expired e where t.ctid=e.ctid;get diagnostics b=row_count;
    with expired as (select ctid from mobile_auth.native_login_reservations where reserved_at<=now()-interval '1 millisecond'*${MOBILE_AUTH_RETENTION.loginQuotaMs} order by reserved_at limit ${MOBILE_AUTH_RETENTION.batchSize} for update skip locked)
      delete from mobile_auth.native_login_reservations t using expired e where t.ctid=e.ctid;get diagnostics c=row_count;
    return jsonb_build_object('acquired',true,'challenges',a,'smsReservations',b,'loginReservations',c,'batchLimitReached',greatest(a,b,c)=${MOBILE_AUTH_RETENTION.batchSize});end;`),
  routine("health","","table(release_sha text,issuer text,healthy boolean,checked_at timestamptz)",`begin
    if not exists(select 1 from account_deletion_runtime.binding where web=session_user::name) then raise exception 'ACCOUNT_DELETION_WRONG_WEB_ROLE'; end if;
    return query select h.release_sha,h.issuer,h.healthy,h.checked_at from account_deletion_runtime.worker_health h; end;`),
].join("\n");

export const ACCOUNT_DELETION_RUNTIME_MANIFEST = createHash("sha256").update(sql).digest("hex");

export function buildAccountDeletionEraseUpgradeSql(): string {
  const marker = "create function account_deletion_runtime.erase(";
  const start = sql.indexOf(marker);
  const end = sql.indexOf("\ncreate function account_deletion_runtime.defer(", start);
  if (start < 0 || end < 0) throw Error("ACCOUNT_DELETION_ERASE_DDL_NOT_FOUND");
  const eraseCreateOrReplace = sql.slice(start, end).replace(/^create function /u, "create or replace function ");
  return [
    "\\set ON_ERROR_STOP on",
    "-- Idempotent in-place upgrade for account_deletion_runtime.erase(uuid,uuid)",
    "-- Syncs isolated deletion worker erasure with trust_private_files, user_identity_verifications,",
    "-- creator_certifications, after_sale_staged_evidence, user_risk_controls, and store_product_link_authorizations.",
    "BEGIN;",
    "SET LOCAL lock_timeout = '5s';",
    "SET LOCAL statement_timeout = '60s';",
    "SELECT set_config('ido.deletion_upgrade.db', :'expected_db', true) \\gset",
    "DO $guard$",
    "BEGIN",
    "  IF current_database() <> current_setting('ido.deletion_upgrade.db') THEN",
    "    RAISE EXCEPTION 'ACCOUNT_DELETION_WRONG_DATABASE';",
    "  END IF;",
    "END $guard$;",
    "DO $upgrade$",
    "DECLARE",
    "  has_runtime boolean := to_regnamespace('account_deletion_runtime') IS NOT NULL",
    "    AND to_regclass('account_deletion_runtime.binding') IS NOT NULL",
    "    AND to_regclass('account_deletion_runtime.expected_functions') IS NOT NULL",
    "    AND to_regprocedure('account_deletion_runtime.erase(uuid,uuid)') IS NOT NULL;",
    "  owner_ok boolean;",
    "BEGIN",
    "  IF NOT has_runtime THEN",
    "    RETURN;",
    "  END IF;",
    "  SELECT nspowner = current_user::regrole INTO owner_ok",
    "    FROM pg_namespace WHERE oid = 'account_deletion_runtime'::regnamespace;",
    "  IF owner_ok IS DISTINCT FROM true THEN",
    "    RAISE EXCEPTION 'ACCOUNT_DELETION_RUNTIME_PRIVILEGES';",
    "  END IF;",
    eraseCreateOrReplace,
    `  UPDATE account_deletion_runtime.expected_functions e SET digest = ${routineDigest}`,
    "    FROM pg_proc p WHERE p.oid = e.proc_id AND p.oid = 'account_deletion_runtime.erase(uuid,uuid)'::regprocedure;",
    `  UPDATE account_deletion_runtime.binding SET manifest = '${ACCOUNT_DELETION_RUNTIME_MANIFEST}' WHERE singleton;`,
    "END $upgrade$;",
    "COMMIT;",
    "",
  ].join("\n");
}

const named = (signature: string) => schema+"."+signature;
const unsafe = () => Error("ACCOUNT_DELETION_RUNTIME_PRIVILEGES");
function roleName(value: string) {
  if (!/^[a-z][a-z0-9_]{0,62}$/u.test(value) || value==="public" || value.startsWith("pg_")) throw unsafe();
  return '"'+value+'"';
}
async function validateRoles(tx: QueryExecutor, web: string, worker: string,agent:string) {
  const roles=await tx.query<{rolname:string;safe:boolean}>(`select r.rolname, (r.rolcanlogin and not (r.rolsuper or r.rolbypassrls or r.rolcreatedb or r.rolcreaterole or r.rolreplication)
    and not exists(select 1 from pg_auth_members where member=r.oid)
    and not exists(select 1 from pg_database d where d.datdba=r.oid)
    and not exists(select 1 from pg_class c where c.relowner=r.oid)
    and not exists(select 1 from pg_proc p where p.proowner=r.oid)
    and not has_database_privilege(r.oid,current_database(),'CREATE')
    and not exists(select 1 from pg_namespace n where n.nspname !~ '^pg_' and has_schema_privilege(r.oid,n.oid,'CREATE'))) safe
    from pg_roles r where r.rolname=any($1)`,[[web,worker,agent]]);
  if (new Set([web,worker,agent]).size!==3 || roles.rows.length!==3 || !roles.rows.every(r=>r.safe)) throw unsafe();
  const boundary=await tx.query<{safe:boolean}>(`select not has_table_privilege($1,'public.profiles','DELETE,TRUNCATE,TRIGGER')
    and not has_table_privilege($1,'public.account_deletion_requests','DELETE,TRUNCATE,TRIGGER')
    and not exists(select 1 from unnest(array['id','account_domain','identity_issuer','identity_subject']) t(col)
      where has_column_privilege($1,'public.profiles',t.col,'INSERT,UPDATE')) safe`,[web]);
  if(boundary.rows[0]?.safe!==true)throw unsafe();
  const direct=await tx.query<{bad:boolean}>(`select exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname not in ('pg_catalog','information_schema') and n.nspname !~ '^pg_' and c.relkind in ('r','p','v','m','f')
    and (has_table_privilege($1,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      or has_any_column_privilege($1,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) bad`,[worker]);
  if(direct.rows[0]?.bad!==false)throw unsafe();
  const extra=await tx.query<{bad:boolean}>(`select exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where p.prosecdef and n.nspname not in ('pg_catalog','information_schema','account_deletion_runtime') and n.nspname !~ '^pg_'
      and ((has_schema_privilege($1::name,n.oid,'USAGE') and has_function_privilege($1::name,p.oid,'EXECUTE'))
        or (has_schema_privilege($2::name,n.oid,'USAGE') and has_function_privilege($2::name,p.oid,'EXECUTE')))) bad`,[worker,agent]);
  if(extra.rows[0]?.bad!==false)throw unsafe();
  const sms=await tx.query<{safe:boolean}>(`select not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where (n.nspname='mobile_auth' and c.relkind in ('r','p','v','m','f')
      and (has_table_privilege($1,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege($1,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')))
    or (n.nspname not in ('pg_catalog','information_schema') and n.nspname !~ '^pg_' and c.relkind in ('r','p','v','m','f')
      and not (n.nspname='mobile_auth' and c.relname in ('sms_challenges','sms_send_reservations','native_login_reservations'))
      and (has_table_privilege($2,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege($2,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')))) safe`,[web,agent]);
  if(sms.rows[0]?.safe!==true)throw unsafe();
}
async function verifyRuntimeAccess(tx:QueryExecutor,web:string,worker:string,agent:string) {
  const expected=[...workerFunctions,...identityFunctions,"health()"].map(named);
  const checked=await tx.query<{ok:boolean}>(`select
    (select nspowner=current_user::regrole from pg_namespace where oid='account_deletion_runtime'::regnamespace)
    and has_schema_privilege($4,'mobile_auth','USAGE') and not has_schema_privilege($4,'mobile_auth','CREATE')
    and not exists(select 1 from pg_class c cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
      where c.relnamespace='mobile_auth'::regnamespace and c.relkind='r' and a.grantee=$4::regrole and
      (a.is_grantable or not(c.relname in('sms_challenges','sms_send_reservations','native_login_reservations') and
      (a.privilege_type in('SELECT','INSERT') or (c.relname='sms_challenges' and a.privilege_type='DELETE')))))
    and not exists(select 1 from pg_attribute col join pg_class c on c.oid=col.attrelid cross join lateral aclexplode(col.attacl) a
      where c.relnamespace='mobile_auth'::regnamespace and col.attnum>0 and a.grantee=$4::regrole and
      (a.is_grantable or c.relname<>'sms_challenges' or col.attname<>'attempts_left' or a.privilege_type<>'UPDATE'))
    and not exists(select 1 from (values
      ('sms_challenges','SELECT'),('sms_challenges','INSERT'),('sms_challenges','DELETE'),
      ('sms_send_reservations','SELECT'),('sms_send_reservations','INSERT'),
      ('native_login_reservations','SELECT'),('native_login_reservations','INSERT')) sms(rel,priv)
      where not has_table_privilege($4::name,'mobile_auth.'||sms.rel,sms.priv))
    and has_column_privilege($4::name,'mobile_auth.sms_challenges','attempts_left','UPDATE')
    and (select count(*)=12 from pg_proc where pronamespace='account_deletion_runtime'::regnamespace)
    and (select count(*)=5 from pg_class where relnamespace='account_deletion_runtime'::regnamespace and relkind in('r','p','v','m','S','f'))
    and not exists(select 1 from pg_class c cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
      where c.relnamespace='account_deletion_runtime'::regnamespace and c.relkind='r' and
        (c.relowner<>(select nspowner from pg_namespace where oid=c.relnamespace) or a.grantee<>c.relowner))
    and not exists(select 1 from pg_attribute col join pg_class c on c.oid=col.attrelid cross join lateral aclexplode(col.attacl) a
      where c.relnamespace='account_deletion_runtime'::regnamespace and col.attnum>0 and a.grantee<>c.relowner)
    and not exists(select 1 from pg_namespace n cross join lateral aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a
      where n.oid='account_deletion_runtime'::regnamespace and a.grantee<>n.nspowner
       and (a.grantee not in($1::regrole,$2::regrole,$4::regrole) or a.privilege_type<>'USAGE' or a.is_grantable))
    and not exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      where p.pronamespace='account_deletion_runtime'::regnamespace and p.proname in('guard_web_profile','guard_web_request') and a.grantee<>p.proowner)
    and not exists(select 1 from unnest($3::text[]) s(sig) left join pg_proc p on p.oid=to_regprocedure(sig)
      where p.oid is null or not p.prosecdef or p.proowner<>(select nspowner from pg_namespace where oid=p.pronamespace)
      or not has_function_privilege(case when p.proname='health' then $1::name when p.proname in ('identity_for_removal','identity_removed','prune_auth') then $4::name else $2::name end,p.oid,'EXECUTE')
      or exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee<>p.proowner and
        (a.grantee<>(case when p.proname='health' then $1::name when p.proname in ('identity_for_removal','identity_removed','prune_auth') then $4::name else $2::name end)::regrole or a.is_grantable))) ok`,[web,worker,expected,agent]);
  if(checked.rows[0]?.ok!==true)throw unsafe();
}
export async function installDeletionRuntime(database: Database, expectedDatabase:string, web:string, worker:string,agent:string) {
  const webQ=roleName(web),workerQ=roleName(worker),agentQ=roleName(agent);
  return database.run(async tx=>{
    if((await tx.query<{name:string}>("select current_database() name")).rows[0]?.name!==expectedDatabase)throw Error("ACCOUNT_DELETION_WRONG_DATABASE");
    await tx.query("set local search_path=pg_catalog,public,pg_temp; set local lock_timeout='5s'; set local statement_timeout='60s'");
    await tx.query("select pg_advisory_xact_lock(hashtextextended('account_deletion_runtime.install',0))");
    await validateRoles(tx,web,worker,agent);
    await verifyContentMutationReceiptSchema(tx);
    const includesDisplay=await assertDisplayErasureCoverage(tx);
    const manifest = createHash("sha256").update(sql).digest("hex");
    if ((await tx.query<{exists:boolean}>("select to_regnamespace('account_deletion_runtime') is not null exists")).rows[0]?.exists) {
      await verifyRuntimeAccess(tx,web,worker,agent);
      const installed=await tx.query<{ok:boolean}>(`select web=$1 and worker=$2 and manifest=$3 and display_installed=$4 and agent=$5
        and not exists(select 1 from account_deletion_runtime.expected_functions e left join pg_proc p on p.oid=e.proc_id
          where p.oid is null or ${routineDigest}<>e.digest) ok from account_deletion_runtime.binding`,
        [web,worker,manifest,includesDisplay,agent]);
      if(installed.rows.length!==1 || !installed.rows[0]?.ok)throw Error("ACCOUNT_DELETION_RUNTIME_DRIFT");
      if((await tx.query<{version:number}>("select version from content_mutation_receipts.schema_version")).rows[0]?.version!==3)throw Error("ACCOUNT_DELETION_RUNTIME_DRIFT");
      return;
    }
    if (!(await tx.query<{ready:boolean}>(`select not exists(select 1 from unnest(array[${tableList}]) t(ref) where to_regclass(ref) is null) ready`)).rows[0]?.ready)
      throw Error("ACCOUNT_DELETION_REQUIRED_TABLE_MISSING");
    const cleanSms = await tx.query<{clean:boolean}>(`select not has_schema_privilege($1,'mobile_auth','CREATE,USAGE') and not exists(
      select 1 from pg_class c where c.relnamespace='mobile_auth'::regnamespace and c.relkind='r' and
      (has_table_privilege($1,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege($1,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) clean`,[agent]);
    if(cleanSms.rows[0]?.clean!==true)throw unsafe();
    await tx.query(`create schema account_deletion_runtime;
      revoke all on schema account_deletion_runtime from public;
      create table account_deletion_runtime.binding(singleton boolean primary key default true check(singleton),web name not null,worker name not null,agent name not null,manifest text not null,display_installed boolean not null);
      create table account_deletion_runtime.erasure_permits(xid xid8 primary key,request uuid not null,owner_id uuid not null);
      create table account_deletion_runtime.claims(request uuid primary key,owner_id uuid not null,issuer text,subject text,identity_confirmed text check(identity_confirmed in ('removed','absent','unlinked')));
      create table account_deletion_runtime.expected_functions(proc_id oid primary key,digest text not null);
      create table account_deletion_runtime.worker_health(singleton boolean primary key check(singleton),release_sha text not null,issuer text not null,healthy boolean not null,checked_at timestamptz not null);`);
    await tx.query("insert into account_deletion_runtime.binding(web,worker,manifest,display_installed,agent) values($1,$2,$3,$4,$5)",[web,worker,manifest,includesDisplay,agent]);
    await selectIsolatedReceiptGuard(tx,true);
    await tx.query(sql);
    await tx.query(`create trigger ido_web_deletion_request before insert or update on public.account_deletion_requests for each row execute function account_deletion_runtime.guard_web_request();
      create trigger ido_web_deletion_profile before insert or update on public.profiles for each row execute function account_deletion_runtime.guard_web_profile();`);
    await tx.query(`revoke all on all tables in schema account_deletion_runtime from public;
      revoke all on all functions in schema account_deletion_runtime from public;
      grant usage on schema account_deletion_runtime to ${workerQ},${webQ},${agentQ};
      grant usage on schema mobile_auth to ${agentQ};
      grant select,insert,delete,update(attempts_left) on mobile_auth.sms_challenges to ${agentQ};
      grant select,insert on mobile_auth.sms_send_reservations,mobile_auth.native_login_reservations to ${agentQ};
      grant execute on function ${identityFunctions.map(named).join(",")} to ${agentQ};
      grant execute on function ${workerFunctions.map(named).join(",")} to ${workerQ};
      grant execute on function account_deletion_runtime.health() to ${webQ}`);
    await verifyRuntimeAccess(tx,web,worker,agent);
    await tx.query(`insert into account_deletion_runtime.expected_functions select p.oid,${routineDigest}
      from pg_proc p where p.pronamespace='account_deletion_runtime'::regnamespace or p.oid='content_mutation_receipts.guard_receipt()'::regprocedure
        or (p.pronamespace='public'::regnamespace and p.proname=any($1::text[]))`,[includesDisplay ? display.map(d=>d.name):[]]);
  });
}

/** Closed-window rollback. Retain old business rows, completed requests, receipts and their original strict V2 guard. */
export async function uninstallDeletionRuntime(database: Database, expectedDatabase:string, web:string, worker:string,agent:string) {
  roleName(web);roleName(worker);const agentQ=roleName(agent);
  return database.run(async tx=>{
    if ((await tx.query<{name:string}>("select current_database() name")).rows[0]?.name!==expectedDatabase) throw Error("ACCOUNT_DELETION_WRONG_DATABASE");
    await tx.query("set local search_path=pg_catalog,public,pg_temp; set local lock_timeout='5s'; set local statement_timeout='60s'");
    await tx.query("select pg_advisory_xact_lock(hashtextextended('account_deletion_runtime.install',0))");
    await verifyRuntimeAccess(tx,web,worker,agent);
    await tx.query("lock account_deletion_runtime.binding,account_deletion_runtime.worker_health,account_deletion_runtime.claims,account_deletion_runtime.erasure_permits in access exclusive mode");
    const state=await tx.query<{clear:boolean}>(`select web=$1 and worker=$2 and manifest=$3 and agent=$4
      and not exists(select 1 from account_deletion_runtime.claims)
      and not exists(select 1 from account_deletion_runtime.erasure_permits)
      and not exists(select 1 from account_deletion_runtime.worker_health where healthy and checked_at>clock_timestamp()-interval '45 seconds') clear
      from account_deletion_runtime.binding`,[web,worker,createHash("sha256").update(sql).digest("hex"),agent]);
    if(state.rows.length!==1 || !state.rows[0]?.clear)throw Error("ACCOUNT_DELETION_ROLLBACK_NOT_QUIESCENT");
    await selectIsolatedReceiptGuard(tx,false);
    await tx.query(`revoke select,insert,delete,update(attempts_left) on mobile_auth.sms_challenges from ${agentQ};
      revoke select,insert on mobile_auth.sms_send_reservations,mobile_auth.native_login_reservations from ${agentQ};
      revoke usage on schema mobile_auth from ${agentQ}`);
    await tx.query("drop trigger ido_web_deletion_request on public.account_deletion_requests; drop trigger ido_web_deletion_profile on public.profiles");
    for (const hook of hooks) await tx.query(`drop function ${named(hook)}`);
    for(const signature of [...workerFunctions,...identityFunctions,"health()"]) await tx.query(`drop function ${named(signature)}`);
    await tx.query(`drop table account_deletion_runtime.worker_health,account_deletion_runtime.expected_functions,account_deletion_runtime.claims,
       account_deletion_runtime.erasure_permits,account_deletion_runtime.binding; drop schema account_deletion_runtime`);
  });
}
