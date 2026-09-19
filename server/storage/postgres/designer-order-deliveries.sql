-- Enforce new writes without silently accepting or rewriting legacy bad rows.
-- PostgreSQL's composite FK also serializes concurrent fulfillment key changes.
alter table order_fulfillments add constraint designer_fulfillment_identity unique(id,order_id,store_id);
alter table order_items add constraint designer_item_fulfillment_identity
 foreign key(fulfillment_id,order_id,store_id) references order_fulfillments(id,order_id,store_id) on delete cascade not valid;
create table designer_order_deliveries (
 order_item_id uuid primary key references order_items(id) on delete restrict,
 order_id uuid not null references orders(id) on delete restrict,
 user_id uuid not null,
 design_version_id uuid not null,
 snapshot_json text not null check(octet_length(snapshot_json)<=2097152 and jsonb_typeof(snapshot_json::jsonb)='object'),
 snapshot_sha256 text not null check(snapshot_sha256=encode(sha256(convert_to(snapshot_json,'UTF8')),'hex')),
 created_at timestamptz not null default clock_timestamp()
);
create function guard_designer_order_delivery() returns trigger language plpgsql as $$
declare s jsonb;
begin
 if tg_op<>'INSERT' then raise exception 'DESIGNER_ORDER_DELIVERY_IMMUTABLE' using errcode='23514'; end if;
 perform 1 from orders where id=new.order_id for no key update;
 s:=new.snapshot_json::jsonb;
 if not exists(select 1 from orders o join order_items i on i.order_id=o.id
   join order_fulfillments f on f.id=i.fulfillment_id and f.order_id=o.id and f.store_id=i.store_id
   join designer_purchase_versions v on v.id=new.design_version_id and v.user_id=o.user_id
   join designer_delivery_jobs j on j.design_version_id=v.id and j.user_id=v.user_id
   join profiles p on p.id=v.user_id and p.account_status='active'
   join ai_private_results r on r.generation_id=v.generation_id and r.user_id=v.user_id and r.state='active' and r.expires_at>clock_timestamp()
   where o.id=new.order_id and o.user_id=new.user_id and i.id=new.order_item_id
    and o.status='pending_payment' and o.payment_status='unpaid' and o.currency='CNY'
    and f.status='pending_payment' and j.state='staged'
    and s->'source'=v.source_json::jsonb and s->'copy'=j.copy_json::jsonb
    and s->>'orderItemId'=i.id::text and s->>'orderId'=o.id::text
    and s#>>'{quote,designVersionId}'=v.id::text and s#>>'{quote,sourceSha256}'=v.source_sha256
    and s#>>'{quote,productId}'=i.product_id::text and s#>>'{quote,storeId}'=i.store_id::text
    and (s#>>'{quote,variantId}') is not distinct from i.variant_id::text
    and (s#>>'{quote,quantity}')::integer=i.quantity
    and (s#>>'{quote,unitPriceMinor}')::numeric=i.unit_price*100
    and (s#>>'{quote,subtotalMinor}')::numeric=i.line_total*100
    and s#>>'{quote,catalogPriceVersion}'=i.price_version::text
    and i.customization=jsonb_build_object('designer_purchase',jsonb_build_object('designVersionId',v.id,'quoteVersion',s#>>'{quote,quoteVersion}'))
 ) then raise exception 'DESIGNER_ORDER_DELIVERY_BINDING_INVALID' using errcode='23514'; end if;
 new.created_at:=clock_timestamp(); return new;
end $$;
create trigger designer_order_delivery_guard before insert or update or delete on designer_order_deliveries
 for each row execute function guard_designer_order_delivery();
alter table designer_order_deliveries enable row level security;
-- No read policy or grants yet. Merchant/buyer access requires a separately
-- reviewed payment/ownership contract, not this persistence candidate.
revoke all on designer_order_deliveries from public;

create function guard_bound_designer_order_item() returns trigger language plpgsql as $$
begin
 -- Separate statements deliberately refresh visibility after the parent lock
 -- wait at READ COMMITTED. Lock both sides of a move in deterministic order.
 perform 1 from orders where id=new.order_id or (tg_op='UPDATE' and id=old.order_id)
  or id in (select order_id from order_fulfillments where id=new.fulfillment_id or (tg_op='UPDATE' and id=old.fulfillment_id))
  order by id for no key update;
 if not exists(select 1 from order_fulfillments where id=new.fulfillment_id and order_id=new.order_id and store_id=new.store_id) then
  raise exception 'DESIGNER_ITEM_FULFILLMENT_MISMATCH' using errcode='23514'; end if;
 if tg_op='INSERT' then
  if exists(select 1 from designer_order_deliveries where order_id=new.order_id) then
   raise exception 'DESIGNER_BOUND_ORDER_ITEMS_IMMUTABLE' using errcode='23514'; end if;
 elsif exists(select 1 from designer_order_deliveries where order_id in (old.order_id,new.order_id)) then
  if (new.id,new.order_id,new.fulfillment_id,new.store_id,new.quantity,new.unit_price,new.line_total,new.price_version,new.customization)
    is distinct from (old.id,old.order_id,old.fulfillment_id,old.store_id,old.quantity,old.unit_price,old.line_total,old.price_version,old.customization)
    or (new.product_id is not null and new.product_id is distinct from old.product_id)
    or (new.variant_id is not null and new.variant_id is distinct from old.variant_id) then
   raise exception 'DESIGNER_BOUND_ORDER_ITEM_IMMUTABLE' using errcode='23514'; end if;
 end if;
 return new;
end $$;
create trigger designer_bound_order_item_guard before insert or update on order_items for each row execute function guard_bound_designer_order_item();
create function guard_bound_designer_order() returns trigger language plpgsql as $$
begin
 if exists(select 1 from designer_order_deliveries where order_id=old.id)
  and (new.id,new.user_id,new.subtotal,new.shipping_fee,new.discount,new.total,new.currency)
   is distinct from (old.id,old.user_id,old.subtotal,old.shipping_fee,old.discount,old.total,old.currency) then
  raise exception 'DESIGNER_BOUND_ORDER_AMOUNTS_IMMUTABLE' using errcode='23514'; end if;
 return new;
end $$;
create trigger designer_bound_order_guard before update on orders for each row execute function guard_bound_designer_order();
create function guard_bound_designer_fulfillment() returns trigger language plpgsql as $$
begin
 perform 1 from orders where id=new.order_id or (tg_op='UPDATE' and id=old.order_id) order by id for no key update;
 if tg_op='INSERT' then
  if exists(select 1 from designer_order_deliveries where order_id=new.order_id) then
   raise exception 'DESIGNER_BOUND_FULFILLMENT_IMMUTABLE' using errcode='23514'; end if;
 elsif exists(select 1 from designer_order_deliveries where order_id in (old.order_id,new.order_id))
  and (new.id,new.order_id,new.store_id,new.subtotal)
   is distinct from (old.id,old.order_id,old.store_id,old.subtotal) then
  raise exception 'DESIGNER_BOUND_FULFILLMENT_IMMUTABLE' using errcode='23514'; end if;
 return new;
end $$;
create trigger designer_bound_fulfillment_guard before insert or update on order_fulfillments for each row execute function guard_bound_designer_fulfillment();
