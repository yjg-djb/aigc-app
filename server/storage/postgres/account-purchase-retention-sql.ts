import { accountPurchaseExpirySql } from "./account-purchase-expiry-sql.ts";
/** Candidate extension of the existing purchase-erasure capability. No startup migration.
 * It preserves the already immutable, RLS-isolated final order delivery. Private drafts and
 * source-generation FKs can then disappear, without deleting an order, amount or refund.
 * The distinct expiry/purpose-access processor must be installed before production admission. */
export function accountPurchaseRetentionSql(role:string):string {
 if(role!=="ido_account_purchase_erasure_worker")throw Error("ACCOUNT_ERASURE_TRADE_ROLE_INVALID");
 return `
create table account_erasure.purchase_independent_plans(
 request_id uuid primary key references account_erasure.jobs(request_id),owner_id uuid not null references public.profiles(id),
 plan_sha256 text not null check(plan_sha256~'^[a-f0-9]{64}$'),page_count integer not null check(page_count between 0 and 4096),
 recorded_at timestamptz not null default clock_timestamp(),unique(request_id,owner_id)
);
revoke all on account_erasure.purchase_independent_plans from public;
create table account_erasure.purchase_retained_orders(
 request_id uuid not null,owner_id uuid not null references public.profiles(id),order_id uuid not null references public.orders(id),
 source_sha256 text not null check(source_sha256~'^[a-f0-9]{64}$'),terminal_at timestamptz not null,retain_until timestamptz not null,
 privacy_payload jsonb not null check(jsonb_typeof(privacy_payload)='object' and octet_length(privacy_payload::text)<=1048576),restricted_at timestamptz,
 created_at timestamptz not null default clock_timestamp(),primary key(request_id,order_id),check(retain_until=terminal_at+interval '3 years')
);
create table account_erasure.purchase_retained_versions(
 request_id uuid not null,owner_id uuid not null references public.profiles(id),version_id uuid not null,
 source_sha256 text not null check(source_sha256~'^[a-f0-9]{64}$'),copy_json text not null,
 delivery_set_sha256 text not null check(delivery_set_sha256~'^[a-f0-9]{64}$'),retain_until timestamptz not null,
 verified_at timestamptz,detached_at timestamptz,first_expiry_absence_at timestamptz,copy_erased_at timestamptz,expiry_token uuid,expiry_lease_until timestamptz,expiry_next_at timestamptz not null default clock_timestamp(),expiry_failures integer not null default 0 check(expiry_failures between 0 and 3),expiry_error text,expiry_pruning boolean not null default false,created_at timestamptz not null default clock_timestamp(),
 primary key(request_id,version_id),check((expiry_token is not null)=(expiry_lease_until is not null)),check(not expiry_pruning or (expiry_token is not null and copy_erased_at is not null)),check(copy_erased_at is null or (first_expiry_absence_at is not null and copy_erased_at>=first_expiry_absence_at+interval '5 minutes')),check(octet_length(copy_json)<=4096 and jsonb_typeof(copy_json::jsonb)='object')
);
create index purchase_retained_order_expiry on account_erasure.purchase_retained_orders(retain_until,order_id) where restricted_at is not null;
create index purchase_retained_version_expiry on account_erasure.purchase_retained_versions(expiry_next_at,retain_until,version_id) where expiry_error is null;
revoke all on account_erasure.purchase_retained_orders,account_erasure.purchase_retained_versions from public;
-- The order already contains its own immutable final-design receipt. No conversation, draft,
-- whole generated workspace, identity profile or duplicate private photo is archived here.
create function account_erasure.purchase_retention_request(owner uuid) returns uuid language sql stable security definer set search_path=pg_catalog,public set timezone='UTC' as $$
 select j.request_id from account_erasure.jobs j join public.account_deletion_requests d on d.id=j.request_id and d.user_id=j.user_id join public.profiles p on p.id=j.user_id
 where current_setting('role',true) in ('${role}','ido_account_database_erasure_worker','ido_account_auxiliary_erasure_worker','ido_account_erasure_coordinator')
 and owner=nullif(current_setting('app.account_id',true),'')::uuid and j.user_id=owner and p.account_domain='consumer' and p.account_status='deletion_executing' and d.status='executing'
 and j.next_step in('private_data','identity','database') and j.state='leased' and j.lease_until>clock_timestamp()
 and j.token=nullif(current_setting('app.erasure_token',true),'')::uuid and j.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid
$$;
-- The trusted coordinator records this only after the encrypted independent journal has
-- sealed every page and all original storage identities have been checked. No raw paths.
create function account_erasure.purchase_record_independent_plan(owner uuid,request uuid,digest text,pages integer) returns void language plpgsql security definer set search_path=pg_catalog,public as $$begin
 if current_setting('role',true)<>'ido_account_erasure_coordinator' or request is distinct from account_erasure.purchase_retention_request(owner)
 or not exists(select 1 from account_erasure.jobs j join public.profiles p on p.id=j.user_id where j.request_id=request and j.user_id=owner and j.next_step='private_data'
 and p.identity_issuer=current_setting('app.erasure_issuer',true) and p.identity_subject=current_setting('app.erasure_subject',true))
 or digest !~ '^[a-f0-9]{64}$' or pages is null or pages not between 0 and 4096 then raise exception 'ACCOUNT_ERASURE_RETENTION_PLAN_REJECTED';end if;
 insert into account_erasure.purchase_independent_plans(request_id,owner_id,plan_sha256,page_count) values(request,owner,digest,pages) on conflict do nothing;
 if not exists(select 1 from account_erasure.purchase_independent_plans x where x.request_id=request and x.owner_id=owner and x.plan_sha256=digest and x.page_count=pages) then raise exception 'ACCOUNT_ERASURE_RETENTION_PLAN_CHANGED';end if;
end $$;
create function account_erasure.purchase_independent_plan_ready(owner uuid,request uuid) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select current_setting('role',true) in('ido_account_erasure_coordinator','ido_account_retention_expiry_worker') and exists(select 1 from account_erasure.purchase_independent_plans p where p.request_id=request and p.owner_id=owner)
$$;
create function account_erasure.purchase_retention_terminal(order_key uuid,owner uuid) returns timestamptz language plpgsql stable security definer set search_path=pg_catalog,public set timezone='UTC' as $$
declare o public.orders;ended timestamptz;begin
 if account_erasure.purchase_retention_request(owner) is null then raise exception 'ACCOUNT_ERASURE_TRADE_AUTHORITY_REQUIRED';end if;
 select * into o from public.orders where id=order_key and user_id=owner;
 if not found or o.status not in('completed','cancelled','refunded') or o.payment_status in('refunding')
 then raise exception 'ACCOUNT_ERASURE_TRADE_ORDER_UNSETTLED';end if;
 ended:=case o.status when 'completed' then o.completed_at when 'cancelled' then o.cancelled_at when 'refunded' then o.refunded_at end;
 if (o.status='completed' and o.payment_status not in('paid','refunded')) or (o.status='cancelled' and o.payment_status not in('unpaid','failed','refunded')) or (o.status='refunded' and o.payment_status<>'refunded') then raise exception 'ACCOUNT_ERASURE_TRADE_FINANCIAL_OUTCOME_UNCONFIRMED';end if;
 if o.metadata not in('{}'::jsonb,'{"designer_assembly_version":1}'::jsonb) and not exists(select 1 from account_erasure.purchase_retained_orders r where r.request_id=account_erasure.purchase_retention_request(owner) and r.owner_id=owner and r.order_id=o.id and r.restricted_at is not null and account_erasure.purchase_retention_source_valid(o,r)) then raise exception 'ACCOUNT_ERASURE_TRADE_ORDER_METADATA_REVIEW_REQUIRED';end if;
 if ended is null or ended>clock_timestamp() then raise exception 'ACCOUNT_ERASURE_TRADE_TERMINAL_TIME_UNPROVEN';end if;
 if exists(select 1 from public.order_fulfillments where order_id=o.id and status not in('completed','cancelled','refunded'))
  or exists(select 1 from public.payments where order_id=o.id and status not in('succeeded','failed','partially_refunded','refunded'))
  or exists(select 1 from public.payment_query_jobs where order_id=o.id and status<>'completed')
  or exists(select 1 from public.payment_refunds where order_id=o.id and (status not in('succeeded','failed') or completed_at is null))
  or exists(select 1 from public.payment_refund_commands c join public.payments p on p.id=c.payment_id where p.order_id=o.id and c.status<>'completed')
 then raise exception 'ACCOUNT_ERASURE_TRADE_FINANCIAL_OUTCOME_UNCONFIRMED';end if;
 -- Closed after-sale cases need the dedicated minimum-evidence/archive path. Never silently
 -- classify arbitrary messages, uploaded evidence or shipment data as an ordinary design copy.
 if exists(select 1 from public.order_items i where i.order_id=o.id and i.customization<>'{}'::jsonb and not exists(select 1 from public.designer_order_deliveries d where d.order_item_id=i.id and d.order_id=o.id and d.user_id=owner)) then raise exception 'ACCOUNT_ERASURE_TRADE_CUSTOMIZATION_SOURCE_REVIEW_REQUIRED';end if;
 if exists(select 1 from public.after_sale_requests where order_id=o.id) then
  if to_regprocedure('account_erasure.case_after_sale_terminal(uuid)') is null then raise exception 'ACCOUNT_ERASURE_TRADE_AFTER_SALE_RETENTION_REQUIRED';end if;
  select greatest(ended,max(account_erasure.case_after_sale_terminal(id))) into ended from public.after_sale_requests where order_id=o.id;
 end if;
 select greatest(ended,max(completed_at)) into ended from public.payment_refunds where order_id=o.id;
 return ended;
end $$;
create function account_erasure.purchase_retention_order_hash(o public.orders) returns text language sql immutable set search_path=pg_catalog set timezone='UTC' as $$
 select encode(sha256(convert_to((to_jsonb(o)-array['address_id','updated_at'])::text,'UTF8')),'hex')
$$;
create function account_erasure.purchase_retention_marker(r account_erasure.purchase_retained_orders) returns jsonb language sql immutable set search_path=pg_catalog set timezone='UTC' as $$
 select coalesce(r.privacy_payload->'orderMetadata','{}'::jsonb)||jsonb_build_object('erasureRetention',jsonb_build_object('orderId',r.order_id,'purpose','transaction-evidence','until',r.retain_until))
$$;
create function account_erasure.purchase_retention_source_valid(o public.orders,r account_erasure.purchase_retained_orders) returns boolean language sql stable set search_path=pg_catalog,public set timezone='UTC' as $$
 select case when r.restricted_at is null then r.source_sha256=account_erasure.purchase_retention_order_hash(o)
 else o.address_snapshot=account_erasure.purchase_retention_marker(r) and o.note='' and o.metadata=account_erasure.purchase_retention_marker(r)
 and r.source_sha256=account_erasure.purchase_retention_order_hash(jsonb_populate_record(o,jsonb_build_object('address_snapshot',r.privacy_payload->'addressSnapshot','note',r.privacy_payload->'note','metadata',coalesce(r.privacy_payload->'orderMetadata','{}'::jsonb)))) end
$$;
create function account_erasure.purchase_retention_delivery_hash(version uuid,owner uuid) returns text language sql stable security definer set search_path=pg_catalog,public set timezone='UTC' as $$
 select encode(sha256(convert_to(coalesce(jsonb_agg(jsonb_build_array(d.order_item_id,d.order_id,d.user_id,d.snapshot_sha256) order by d.order_item_id),'[]'::jsonb)::text,'UTF8')),'hex')
 from public.designer_order_deliveries d where d.design_version_id=version and d.user_id=owner
$$;
create function account_erasure.purchase_retention_capture(owner uuid) returns void language plpgsql security definer set search_path=pg_catalog,public set timezone='UTC' as $$
declare request uuid:=nullif(current_setting('app.erasure_request',true),'')::uuid;o public.orders;v public.designer_purchase_versions;j public.designer_delivery_jobs;ended timestamptz;until_at timestamptz;begin
 if not account_erasure.purchase_context(owner) then raise exception 'ACCOUNT_ERASURE_TRADE_AUTHORITY_REQUIRED';end if;
 perform account_erasure.purchase_preflight(owner);
 -- Capture metadata in bounded batches; no source detach is allowed until every owned order is reviewed.
 for o in select * from public.orders x where x.user_id=owner and not exists(select 1 from account_erasure.purchase_retained_orders r where r.request_id=request and r.order_id=x.id) order by x.id limit 10 for update loop
  ended:=account_erasure.purchase_retention_terminal(o.id,owner);
  insert into account_erasure.purchase_retained_orders(request_id,owner_id,order_id,source_sha256,terminal_at,retain_until,privacy_payload)
  values(request,owner,o.id,account_erasure.purchase_retention_order_hash(o),ended,ended+interval '3 years',jsonb_build_object('addressSnapshot',o.address_snapshot,'note',o.note,'orderMetadata',o.metadata)) on conflict do nothing;
  if not exists(select 1 from account_erasure.purchase_retained_orders r where r.request_id=request and r.order_id=o.id and r.owner_id=owner and account_erasure.purchase_retention_source_valid(o,r) and r.terminal_at=ended)
  then raise exception 'ACCOUNT_ERASURE_TRADE_ORDER_SOURCE_CHANGED';end if;
 end loop;
 for v in select * from public.designer_purchase_versions x where x.user_id=owner and account_erasure.purchase_trade_bound(x.id) and not exists(select 1 from account_erasure.purchase_retained_versions r where r.request_id=request and r.version_id=x.id)
  and not exists(select 1 from public.designer_order_deliveries d where d.design_version_id=x.id and not exists(select 1 from account_erasure.purchase_retained_orders r where r.request_id=request and r.order_id=d.order_id and r.owner_id=owner)) order by x.id limit 10 for update loop
  select * into j from public.designer_delivery_jobs where design_version_id=v.id and user_id=owner for update;
  if not found or j.state<>'staged' or j.copy_json is null or j.copy_json::jsonb<>account_erasure.purchase_copy(v)
   or not exists(select 1 from public.designer_order_deliveries where design_version_id=v.id and user_id=owner)
   or exists(select 1 from public.designer_order_deliveries d where d.design_version_id=v.id and (d.user_id<>owner or d.snapshot_json::jsonb->'source'<>v.source_json::jsonb or d.snapshot_json::jsonb->'copy'<>j.copy_json::jsonb
    or not exists(select 1 from account_erasure.purchase_retained_orders r where r.request_id=request and r.order_id=d.order_id and r.owner_id=owner)))
  then raise exception 'ACCOUNT_ERASURE_TRADE_FINAL_DELIVERY_UNPROVEN';end if;
  -- A reference from another buyer is not permission to destroy or repurpose that buyer's evidence.
  if exists(select 1 from public.order_items i join public.orders x on x.id=i.order_id where x.user_id<>owner and jsonb_path_exists(i.customization,('$.** ? (@ like_regex "^'||v.id::text||'$" flag "i")')::jsonpath))
   or exists(select 1 from public.orders x where x.user_id<>owner and jsonb_path_exists(x.metadata,('$.** ? (@ like_regex "^'||v.id::text||'$" flag "i")')::jsonpath))
  then raise exception 'ACCOUNT_ERASURE_TRADE_FOREIGN_REFERENCE';end if;
  select max(r.retain_until) into until_at from public.designer_order_deliveries d join account_erasure.purchase_retained_orders r on r.order_id=d.order_id and r.request_id=request where d.design_version_id=v.id and d.user_id=owner;
  -- Already-expired copies enter the separate expiry processor; they are not retained anew.
  insert into account_erasure.purchase_retained_versions(request_id,owner_id,version_id,source_sha256,copy_json,delivery_set_sha256,retain_until)
  values(request,owner,v.id,v.source_sha256,j.copy_json,account_erasure.purchase_retention_delivery_hash(v.id,owner),until_at) on conflict do nothing;
  if not exists(select 1 from account_erasure.purchase_retained_versions r where r.request_id=request and r.owner_id=owner and r.version_id=v.id and r.source_sha256=v.source_sha256 and r.copy_json::jsonb=j.copy_json::jsonb
    and r.delivery_set_sha256=account_erasure.purchase_retention_delivery_hash(v.id,owner) and r.retain_until=until_at)
  then raise exception 'ACCOUNT_ERASURE_TRADE_DESIGN_SOURCE_CHANGED';end if;
 end loop;
end $$;
create function account_erasure.purchase_retention_reviewed(owner uuid) returns boolean language plpgsql stable security definer set search_path=pg_catalog,public set timezone='UTC' as $$
declare request uuid:=account_erasure.purchase_retention_request(owner);o public.orders;begin
 if request is null then return false;end if;
 -- No plan is permission to neither retain nor detach; unrelated legacy orders must not enter this branch.
 if exists(select 1 from public.orders x where x.user_id=owner and not exists(select 1 from account_erasure.purchase_retained_orders r where r.request_id=request and r.owner_id=owner and r.order_id=x.id)) then return false;end if;
 for o in select * from public.orders where user_id=owner order by id loop
  if not exists(select 1 from account_erasure.purchase_retained_orders r where r.request_id=request and r.order_id=o.id and r.owner_id=owner and account_erasure.purchase_retention_source_valid(o,r) and r.terminal_at=account_erasure.purchase_retention_terminal(o.id,owner)) then return false;end if;
 end loop;
 return not exists(select 1 from public.designer_purchase_versions v where v.user_id=owner and account_erasure.purchase_trade_bound(v.id) and not exists(
  select 1 from account_erasure.purchase_retained_versions r where r.request_id=request and r.owner_id=owner and r.version_id=v.id and r.source_sha256=v.source_sha256 and r.copy_json::jsonb=account_erasure.purchase_copy(v) and r.retain_until=(select max(q.retain_until) from account_erasure.purchase_retained_orders q join public.designer_order_deliveries d on d.order_id=q.order_id and d.user_id=q.owner_id where q.request_id=request and q.owner_id=owner and d.design_version_id=v.id) and r.delivery_set_sha256=account_erasure.purchase_retention_delivery_hash(v.id,owner)));
end $$;
create function account_erasure.purchase_retention_ready(owner uuid) returns boolean language sql stable security definer set search_path=pg_catalog,public set timezone='UTC' as $$
 select account_erasure.purchase_retention_reviewed(owner) and not exists(select 1 from account_erasure.purchase_retained_orders r where r.request_id=account_erasure.purchase_retention_request(owner) and r.owner_id=owner and r.restricted_at is null) and not exists(select 1 from public.designer_purchase_versions v where v.user_id=owner and account_erasure.purchase_trade_bound(v.id))
 and not exists(select 1 from account_erasure.purchase_retained_versions r where r.request_id=account_erasure.purchase_retention_request(owner) and r.owner_id=owner and r.detached_at is null)
$$;
create function account_erasure.purchase_retention_verified(owner uuid,version uuid,copy_text text) returns void language plpgsql security definer set search_path=pg_catalog,public set timezone='UTC' as $$begin
 if not account_erasure.purchase_context(owner) then raise exception 'ACCOUNT_ERASURE_TRADE_AUTHORITY_REQUIRED';end if;
 if not account_erasure.purchase_retention_reviewed(owner) then raise exception 'ACCOUNT_ERASURE_TRADE_PLAN_INCOMPLETE';end if;
 update account_erasure.purchase_retained_versions r set verified_at=clock_timestamp()
 where r.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and r.owner_id=owner and r.version_id=version and r.copy_json=copy_text and r.detached_at is null;
 if not found then raise exception 'ACCOUNT_ERASURE_TRADE_COPY_SOURCE_CHANGED';end if;
end $$;
create function account_erasure.purchase_retention_delete_allowed(owner uuid,version uuid) returns boolean language sql stable security definer set search_path=pg_catalog,public set timezone='UTC' as $$
 select account_erasure.purchase_context(owner) and account_erasure.purchase_retention_reviewed(owner) and exists(select 1 from account_erasure.purchase_retained_versions r join public.designer_purchase_versions v on v.id=r.version_id and v.user_id=r.owner_id
  where r.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and r.owner_id=owner and r.version_id=version and r.source_sha256=v.source_sha256
  and r.copy_json::jsonb=account_erasure.purchase_copy(v) and ((r.retain_until>clock_timestamp() and r.verified_at>clock_timestamp()-interval '5 minutes') or (r.retain_until<=clock_timestamp() and r.copy_erased_at>=r.first_expiry_absence_at+interval '5 minutes'))
  and r.delivery_set_sha256=account_erasure.purchase_retention_delivery_hash(version,owner)
  and not exists(select 1 from designer_cart.items where design_version_id=version)
  and not exists(select 1 from public.designer_delivery_jobs j where j.design_version_id=version and (j.user_id<>owner or j.state<>'staged' or j.copy_json::jsonb<>r.copy_json::jsonb)))
$$;
create function account_erasure.purchase_retention_restrict(owner uuid) returns bigint language plpgsql security definer set search_path=pg_catalog,public set timezone='UTC' as $$
declare r account_erasure.purchase_retained_orders;o public.orders;n bigint:=0;begin
 if not account_erasure.purchase_context(owner) or not account_erasure.purchase_retention_reviewed(owner) then raise exception 'ACCOUNT_ERASURE_TRADE_PLAN_INCOMPLETE';end if;
 for r in select * from account_erasure.purchase_retained_orders x where x.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and x.owner_id=owner and x.restricted_at is null order by x.order_id limit 10 for update loop
  select * into o from public.orders where id=r.order_id and user_id=owner for update;
  if not found or not account_erasure.purchase_retention_source_valid(o,r) then raise exception 'ACCOUNT_ERASURE_TRADE_ORDER_SOURCE_CHANGED';end if;
  update public.orders set address_snapshot=account_erasure.purchase_retention_marker(r),note='',metadata=account_erasure.purchase_retention_marker(r) where id=r.order_id and user_id=owner;
  update account_erasure.purchase_retained_orders set restricted_at=clock_timestamp() where request_id=r.request_id and order_id=r.order_id;n:=n+1;
 end loop;return n;
end $$;
create function account_erasure.purchase_retention_mark_detached(owner uuid) returns void language plpgsql security definer set search_path=pg_catalog,public set timezone='UTC' as $$begin
 if not account_erasure.purchase_context(owner) then raise exception 'ACCOUNT_ERASURE_TRADE_AUTHORITY_REQUIRED';end if;
 update account_erasure.purchase_retained_versions r set detached_at=clock_timestamp()
 where r.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and r.owner_id=owner and r.detached_at is null and (r.verified_at is not null or r.copy_erased_at>=r.first_expiry_absence_at+interval '5 minutes')
 and r.delivery_set_sha256=account_erasure.purchase_retention_delivery_hash(r.version_id,owner)
 and not exists(select 1 from public.designer_purchase_versions where id=r.version_id) and not exists(select 1 from public.designer_delivery_jobs where design_version_id=r.version_id);
end $$;
create function account_erasure.purchase_retention_intent_allowed(owner uuid,order_key uuid,key uuid) returns boolean language sql stable security definer set search_path=pg_catalog,public set timezone='UTC' as $$
 select account_erasure.purchase_context(owner) and exists(select 1 from account_erasure.purchase_retained_orders r join public.orders o on o.id=r.order_id and o.user_id=r.owner_id
 where r.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and r.owner_id=owner and r.order_id=order_key and o.idempotency_key=key and account_erasure.purchase_retention_source_valid(o,r) and r.restricted_at is not null
 and not exists(select 1 from account_erasure.purchase_retained_versions v where v.request_id=r.request_id and v.owner_id=owner and v.detached_at is null))
$$;
create function account_erasure.purchase_retention_detach_cart(owner uuid) returns bigint language plpgsql security definer set search_path=pg_catalog,public set timezone='UTC' as $$declare n bigint;begin
 if not account_erasure.purchase_context(owner) then raise exception 'ACCOUNT_ERASURE_TRADE_AUTHORITY_REQUIRED';end if;
 delete from designer_cart.items where id in(select i.id from designer_cart.items i join account_erasure.purchase_retained_versions r on r.version_id=i.design_version_id and r.owner_id=i.user_id
  where r.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and r.owner_id=owner and ((r.retain_until>clock_timestamp() and r.verified_at>clock_timestamp()-interval '5 minutes') or (r.retain_until<=clock_timestamp() and r.copy_erased_at>=r.first_expiry_absence_at+interval '5 minutes')) order by i.id limit 100);
 get diagnostics n=row_count;return n;
end $$;
-- No direct writes or reads of retained payloads for the API or source-table eraser. The repository
-- may read only these internal, request-bound copy descriptors through a fixed definer function.
create function account_erasure.purchase_retention_pending(owner uuid) returns table(copy_json text,source_sha256 text) language plpgsql stable security definer set search_path=pg_catalog,public set timezone='UTC' as $$begin
 if not account_erasure.purchase_context(owner) then raise exception 'ACCOUNT_ERASURE_TRADE_AUTHORITY_REQUIRED';end if;
 return query select r.copy_json,r.source_sha256 from account_erasure.purchase_retained_versions r
 where r.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and r.owner_id=owner and r.detached_at is null and r.retain_until>clock_timestamp() and (r.verified_at is null or r.verified_at<=clock_timestamp()-interval '5 minutes') order by r.version_id limit 3;
end $$;
create function account_erasure.purchase_retention_storage(owner uuid) returns table(storage_identity text) language plpgsql stable security definer set search_path=pg_catalog,public set timezone='UTC' as $$begin
 if not account_erasure.purchase_context(owner) then raise exception 'ACCOUNT_ERASURE_TRADE_AUTHORITY_REQUIRED';end if;
 return query select distinct r.copy_json::jsonb->>'storageIdentity' from account_erasure.purchase_retained_versions r where r.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and r.owner_id=owner order by 1;
end $$;
create function account_erasure.purchase_retention_status(owner uuid) returns table(plan_ready boolean,complete boolean,orders bigint,versions bigint,remaining_sources bigint,unverified_copies bigint) language plpgsql stable security definer set search_path=pg_catalog,public set timezone='UTC' as $$begin
 if not account_erasure.purchase_context(owner) then raise exception 'ACCOUNT_ERASURE_TRADE_AUTHORITY_REQUIRED';end if;
 return query select account_erasure.purchase_retention_reviewed(owner),account_erasure.purchase_retention_ready(owner)
  and not exists(select 1 from public.designer_order_intents i where i.user_id=owner and i.order_id is not null),
 (select count(*) from account_erasure.purchase_retained_orders r where r.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and r.owner_id=owner),
 (select count(*) from account_erasure.purchase_retained_versions r where r.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and r.owner_id=owner),
 (select count(*) from public.designer_purchase_versions v where v.user_id=owner and account_erasure.purchase_trade_bound(v.id))+(select count(*) from public.designer_order_intents i where i.user_id=owner and i.order_id is not null),
 (select count(*) from account_erasure.purchase_retained_versions r where r.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and r.owner_id=owner and r.detached_at is null and ((r.retain_until>clock_timestamp() and (r.verified_at is null or r.verified_at<=clock_timestamp()-interval '5 minutes')) or (r.retain_until<=clock_timestamp() and r.copy_erased_at is null)));
end $$;
${accountPurchaseExpirySql(role)}
revoke all on function account_erasure.purchase_retention_request(uuid),account_erasure.purchase_retention_reviewed(uuid),account_erasure.purchase_retention_ready(uuid) from public;
`;
}
