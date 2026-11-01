export const accountRetentionExpiryRole="ido_account_retention_expiry_worker";
/** Fixed private capability; never granted to an API login or a normal order worker. */
export function accountPurchaseExpirySql(purchaseRole:string):string {
 if(purchaseRole!=="ido_account_purchase_erasure_worker")throw Error("ACCOUNT_ERASURE_RETENTION_ROLE_INVALID");
 const role=accountRetentionExpiryRole;
 return `
do $$begin
 if exists(select 1 from pg_roles r where rolname='${role}' and (rolcanlogin or rolsuper or rolinherit or rolbypassrls or rolcreatedb or rolcreaterole or rolreplication or exists(select 1 from pg_auth_members where member=r.oid))) then raise exception 'ACCOUNT_ERASURE_RETENTION_ROLE_UNSAFE';end if;
 if not exists(select 1 from pg_roles where rolname='${role}') then create role ${role} nologin noinherit;end if;
end $$;
create function account_erasure.purchase_expiry_eligible(r account_erasure.purchase_retained_versions) returns boolean language sql stable security definer set search_path=pg_catalog,public set timezone='UTC' as $$
 select current_setting('role',true)='${role}' and r.retain_until<=clock_timestamp() and account_erasure.purchase_independent_plan_ready(r.owner_id,r.request_id)
 and exists(select 1 from public.profiles p join public.account_deletion_requests d on d.user_id=p.id and d.id=r.request_id where p.id=r.owner_id and p.account_domain='consumer'
   and ((p.account_status='deleted' and d.status='completed' and r.detached_at is not null) or (p.account_status='deletion_executing' and d.status='executing')))
 and r.delivery_set_sha256=account_erasure.purchase_retention_delivery_hash(r.version_id,r.owner_id)
 and exists(select 1 from public.designer_order_deliveries where design_version_id=r.version_id and user_id=r.owner_id)
 and not exists(select 1 from public.designer_order_deliveries d left join account_erasure.purchase_retained_orders q on q.order_id=d.order_id and q.request_id=r.request_id and q.owner_id=r.owner_id
  left join public.orders o on o.id=d.order_id and o.user_id=r.owner_id where d.design_version_id=r.version_id and
  (d.user_id<>r.owner_id or q.order_id is null or o.id is null or q.retain_until>clock_timestamp() or not account_erasure.purchase_retention_source_valid(o,q)
   or o.status not in('completed','cancelled','refunded') or o.payment_status not in('unpaid','paid','failed','refunded')
   or exists(select 1 from public.after_sale_requests where order_id=o.id)
   or exists(select 1 from public.order_fulfillments where order_id=o.id and status not in('completed','cancelled','refunded'))
   or exists(select 1 from public.payments where order_id=o.id and status not in('succeeded','failed','partially_refunded','refunded'))
   or exists(select 1 from public.payment_query_jobs where order_id=o.id and status<>'completed')
   or exists(select 1 from public.payment_refunds where order_id=o.id and (status not in('succeeded','failed') or completed_at is null))
   or exists(select 1 from public.payment_refund_commands c join public.payments p on p.id=c.payment_id where p.order_id=o.id and c.status<>'completed')))
 and (r.detached_at is not null and not exists(select 1 from public.designer_purchase_versions where id=r.version_id) and not exists(select 1 from public.designer_delivery_jobs where design_version_id=r.version_id)
  or exists(select 1 from public.designer_purchase_versions v join public.designer_delivery_jobs j on j.design_version_id=v.id and j.user_id=v.user_id
    where v.id=r.version_id and v.user_id=r.owner_id and v.source_sha256=r.source_sha256 and j.state='staged' and j.copy_json=r.copy_json and account_erasure.purchase_copy(v)=r.copy_json::jsonb))
$$;
create function account_erasure.purchase_expiry_lock() returns void language plpgsql security definer set search_path=pg_catalog,public as $$begin
 if current_setting('role',true)<>'${role}' then raise exception 'ACCOUNT_ERASURE_RETENTION_AUTHORITY_REQUIRED';end if;
 lock table public.orders,public.order_items,public.order_fulfillments,public.designer_order_deliveries,public.designer_purchase_versions,public.designer_delivery_jobs,public.payments,public.payment_query_jobs,public.payment_refunds,public.payment_refund_commands,public.after_sale_requests in access share mode;
end $$;
create function account_erasure.purchase_expiry_claim() returns table(request_id uuid,owner_id uuid,version_id uuid,copy_json text,source_sha256 text,token uuid,needs_native_proof boolean,retained_until timestamptz) language plpgsql security definer set search_path=pg_catalog,public as $$
declare candidate record;r account_erasure.purchase_retained_versions;t uuid;n integer:=0;begin
 if current_setting('role',true)<>'${role}' then raise exception 'ACCOUNT_ERASURE_RETENTION_AUTHORITY_REQUIRED';end if;
 for candidate in select x.request_id,x.owner_id,x.version_id from account_erasure.purchase_retained_versions x where x.retain_until<=clock_timestamp() and x.expiry_error is null and account_erasure.purchase_independent_plan_ready(x.owner_id,x.request_id)
  and x.expiry_next_at<=clock_timestamp() and (x.expiry_lease_until is null or x.expiry_lease_until<=clock_timestamp())
  and (x.copy_erased_at is null or exists(select 1 from public.profiles where id=x.owner_id and account_status='deleted')) order by x.retain_until,x.version_id limit 10 loop
  -- Lock order matches the account worker: profile before a private manifest row.
  perform 1 from public.profiles where id=candidate.owner_id for update skip locked;if not found then continue;end if;
  select * into r from account_erasure.purchase_retained_versions x where x.request_id=candidate.request_id and x.version_id=candidate.version_id and x.expiry_error is null
   and x.expiry_next_at<=clock_timestamp() and (x.expiry_lease_until is null or x.expiry_lease_until<=clock_timestamp()) for update skip locked;
  if not found then continue;end if;
  if not account_erasure.purchase_independent_plan_ready(r.owner_id,r.request_id) then continue;end if;
  if not account_erasure.purchase_expiry_eligible(r) then update account_erasure.purchase_retained_versions x set expiry_error='ACCOUNT_ERASURE_RETENTION_SOURCE_REVIEW_REQUIRED' where x.request_id=r.request_id and x.version_id=r.version_id;continue;end if;
  t:=gen_random_uuid();update account_erasure.purchase_retained_versions x set expiry_token=t,expiry_lease_until=clock_timestamp()+interval '2 minutes' where x.request_id=r.request_id and x.version_id=r.version_id;
  request_id:=r.request_id;owner_id:=r.owner_id;version_id:=r.version_id;copy_json:=r.copy_json;source_sha256:=r.source_sha256;token:=t;needs_native_proof:=r.copy_erased_at is null;retained_until:=r.retain_until;return next;n:=n+1;if n>=3 then return;end if;
 end loop;
end $$;
create function account_erasure.purchase_expiry_ack(request uuid,version uuid,lease uuid,copy_text text) returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare r account_erasure.purchase_retained_versions;observed timestamptz;begin
 select * into r from account_erasure.purchase_retained_versions x where x.request_id=request and x.version_id=version for update;
 observed:=clock_timestamp();
 if not found or r.expiry_token is distinct from lease or r.expiry_lease_until<=observed or r.copy_json<>copy_text or not account_erasure.purchase_expiry_eligible(r) then raise exception 'ACCOUNT_ERASURE_RETENTION_PROOF_REJECTED';end if;
 update account_erasure.purchase_retained_versions x set first_expiry_absence_at=coalesce(r.first_expiry_absence_at,observed),
  copy_erased_at=case when r.first_expiry_absence_at<=observed-interval '5 minutes' then observed else null end,
  expiry_next_at=case when r.first_expiry_absence_at is null then observed+interval '5 minutes' else greatest(observed,r.first_expiry_absence_at+interval '5 minutes') end,expiry_failures=0
 where x.request_id=request and x.version_id=version;
end $$;
create function account_erasure.purchase_expiry_delivery_allowed(owner uuid,version uuid) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select exists(select 1 from account_erasure.purchase_retained_versions r join public.profiles p on p.id=r.owner_id where r.owner_id=owner and r.version_id=version
  and p.account_status='deleted' and r.detached_at is not null and r.copy_erased_at>=r.first_expiry_absence_at+interval '5 minutes'
  and r.expiry_token=nullif(current_setting('app.retention_token',true),'')::uuid and r.expiry_lease_until>clock_timestamp()
  and current_setting('role',true)='${role}' and (r.expiry_pruning or account_erasure.purchase_expiry_eligible(r)))
$$;
create function account_erasure.purchase_expiry_finish(request uuid,version uuid,lease uuid) returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$
declare r account_erasure.purchase_retained_versions;begin
 if current_setting('role',true)<>'${role}' then raise exception 'ACCOUNT_ERASURE_RETENTION_AUTHORITY_REQUIRED';end if;
 perform 1 from public.profiles where id=(select x.owner_id from account_erasure.purchase_retained_versions x where x.request_id=request and x.version_id=version) for update;
 select * into r from account_erasure.purchase_retained_versions x where x.request_id=request and x.version_id=version for update;
 if not found or r.expiry_token is distinct from lease or r.expiry_lease_until<=clock_timestamp() or not account_erasure.purchase_expiry_eligible(r) then raise exception 'ACCOUNT_ERASURE_RETENTION_CLAIM_REJECTED';end if;
 perform set_config('app.retention_token',lease::text,true);
 if account_erasure.purchase_expiry_delivery_allowed(r.owner_id,r.version_id) then
  lock table public.designer_order_deliveries in share row exclusive mode;
  if not account_erasure.purchase_expiry_eligible(r) then raise exception 'ACCOUNT_ERASURE_RETENTION_SOURCE_CHANGED';end if;
  -- A private, definer-written flag binds all row triggers to this already checked batch.
  -- It cannot be manufactured by the expiry role, which has no table DML privileges.
  update account_erasure.purchase_retained_versions x set expiry_pruning=true where x.request_id=request and x.version_id=version;
  delete from public.designer_order_deliveries where order_item_id in(select d.order_item_id from public.designer_order_deliveries d where d.design_version_id=r.version_id and d.user_id=r.owner_id order by d.order_item_id limit 100);
  if not exists(select 1 from public.designer_order_deliveries where design_version_id=r.version_id) then
   delete from account_erasure.purchase_retained_versions where request_id=request and version_id=version;return true;
  end if;
  update account_erasure.purchase_retained_versions x set expiry_pruning=false,delivery_set_sha256=account_erasure.purchase_retention_delivery_hash(r.version_id,r.owner_id),expiry_token=null,expiry_lease_until=null,expiry_next_at=clock_timestamp()+interval '10 seconds' where x.request_id=request and x.version_id=version;return false;
 end if;
 update account_erasure.purchase_retained_versions x set expiry_token=null,expiry_lease_until=null where x.request_id=request and x.version_id=version;return false;
end $$;
create function account_erasure.purchase_expiry_failure(request uuid,version uuid,lease uuid) returns void language plpgsql security definer set search_path=pg_catalog,public as $$begin
 if current_setting('role',true)<>'${role}' then raise exception 'ACCOUNT_ERASURE_RETENTION_AUTHORITY_REQUIRED';end if;
 update account_erasure.purchase_retained_versions x set expiry_failures=expiry_failures+1,expiry_error=case when expiry_failures>=2 then 'ACCOUNT_ERASURE_RETENTION_COPY_UNCONFIRMED' else null end,
  expiry_next_at=clock_timestamp()+interval '1 minute',expiry_token=null,expiry_lease_until=null where x.request_id=request and x.version_id=version and x.expiry_token=lease and x.expiry_lease_until>clock_timestamp();
 if not found then raise exception 'ACCOUNT_ERASURE_RETENTION_CLAIM_REJECTED';end if;
end $$;
create function account_erasure.purchase_expiry_contact_ready(q account_erasure.purchase_retained_orders) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select current_setting('role',true)='${role}' and q.restricted_at is not null and q.retain_until<=clock_timestamp()
 and exists(select 1 from public.profiles where id=q.owner_id and account_status='deleted') and not (
  exists(select 1 from account_erasure.purchase_retained_versions where request_id=q.request_id)
  or exists(select 1 from public.designer_order_deliveries where order_id=q.order_id)
  or exists(select 1 from public.after_sale_requests where order_id=q.order_id)
  or exists(select 1 from public.order_fulfillments where order_id=q.order_id and status not in('completed','cancelled','refunded'))
  or exists(select 1 from public.payments where order_id=q.order_id and status not in('succeeded','failed','partially_refunded','refunded'))
  or exists(select 1 from public.payment_query_jobs where order_id=q.order_id and status<>'completed')
  or exists(select 1 from public.payment_refunds where order_id=q.order_id and (status not in('succeeded','failed') or completed_at is null))
  or exists(select 1 from public.payment_refund_commands c join public.payments p on p.id=c.payment_id where p.order_id=q.order_id and c.status<>'completed')
  or not exists(select 1 from public.orders o where o.id=q.order_id and o.user_id=q.owner_id and account_erasure.purchase_retention_source_valid(o,q))
 )
$$;
create function account_erasure.purchase_expiry_contacts() returns bigint language plpgsql security definer set search_path=pg_catalog,public as $$declare candidate record;q account_erasure.purchase_retained_orders;n bigint:=0;begin
 if current_setting('role',true)<>'${role}' then raise exception 'ACCOUNT_ERASURE_RETENTION_AUTHORITY_REQUIRED';end if;
 -- Filter held sources before the batch limit so ten old held orders cannot starve all later accounts.
 for candidate in select x.request_id,x.owner_id,x.order_id from account_erasure.purchase_retained_orders x
  where x.restricted_at is not null and x.retain_until<=statement_timestamp() and account_erasure.purchase_expiry_contact_ready(x) order by x.retain_until,x.order_id limit 10 loop
  perform 1 from public.profiles where id=candidate.owner_id and account_status='deleted' for update skip locked;if not found then continue;end if;
  perform 1 from public.orders where id=candidate.order_id and user_id=candidate.owner_id for update;
  select * into q from account_erasure.purchase_retained_orders x where x.request_id=candidate.request_id and x.order_id=candidate.order_id for update skip locked;
  if not found or not account_erasure.purchase_expiry_contact_ready(q) then continue;end if;
  delete from account_erasure.purchase_retained_orders where request_id=q.request_id and order_id=q.order_id;n:=n+1;
 end loop;return n;
end $$;
create function account_erasure.purchase_expiry_status() returns table(copies bigint,contacts bigint,review_required bigint,next_check timestamptz) language plpgsql stable security definer set search_path=pg_catalog,public as $$begin
 if current_setting('role',true)<>'${role}' then raise exception 'ACCOUNT_ERASURE_RETENTION_AUTHORITY_REQUIRED';end if;
 return query select
  (select count(*) from account_erasure.purchase_retained_versions where retain_until<=clock_timestamp()),
  (select count(*) from account_erasure.purchase_retained_orders q join public.profiles p on p.id=q.owner_id where q.retain_until<=clock_timestamp() and p.account_status='deleted'),
  (select count(*) from account_erasure.purchase_retained_versions where retain_until<=clock_timestamp() and expiry_error is not null)+
  (select count(*) from account_erasure.purchase_retained_orders q join public.profiles p on p.id=q.owner_id join public.orders o on o.id=q.order_id where q.retain_until<=clock_timestamp() and p.account_status='deleted'
   and (not account_erasure.purchase_retention_source_valid(o,q) or exists(select 1 from public.after_sale_requests where order_id=q.order_id)
    or exists(select 1 from public.order_fulfillments where order_id=q.order_id and status not in('completed','cancelled','refunded'))
    or exists(select 1 from public.payments where order_id=q.order_id and status not in('succeeded','failed','partially_refunded','refunded'))
    or exists(select 1 from public.payment_query_jobs where order_id=q.order_id and status<>'completed')
    or exists(select 1 from public.payment_refunds where order_id=q.order_id and (status not in('succeeded','failed') or completed_at is null))
    or exists(select 1 from public.payment_refund_commands c join public.payments p on p.id=c.payment_id where p.order_id=q.order_id and c.status<>'completed'))),
  (select min(greatest(x.expiry_next_at,coalesce(x.expiry_lease_until,'-infinity'::timestamptz))) from account_erasure.purchase_retained_versions x where x.retain_until<=clock_timestamp() and x.expiry_error is null
   and account_erasure.purchase_independent_plan_ready(x.owner_id,x.request_id)
   and (x.copy_erased_at is null or exists(select 1 from public.profiles where id=x.owner_id and account_status='deleted')));
end $$;
`;
}
