-- Keep order/fulfillment state changes and their customer notifications in
-- one Postgres transaction. Existing transition functions remain the single
-- state-machine implementation; these wrappers add the atomic side effect
-- used by the HTTP API.

create or replace function public.transition_order_with_notification(
  p_order_id uuid,
  p_action text,
  p_actor_id uuid,
  p_note text default '',
  p_tracking_carrier text default null,
  p_tracking_no text default null
) returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_result uuid;
  v_order public.orders%rowtype;
  v_note text := btrim(coalesce(p_note, ''));
  v_carrier text := btrim(coalesce(p_tracking_carrier, ''));
  v_tracking_no text := btrim(coalesce(p_tracking_no, ''));
begin
  v_result := public.transition_order(
    p_order_id,
    p_action,
    p_actor_id,
    v_note,
    nullif(v_carrier, ''),
    nullif(v_tracking_no, '')
  );

  select * into v_order
  from public.orders
  where id = p_order_id;
  if not found then raise exception '订单不存在'; end if;

  insert into public.notifications (
    user_id,
    type,
    title,
    body,
    data,
    created_at
  ) values (
    v_order.user_id,
    'order_status',
    case p_action
      when 'ship' then '订单已发货'
      when 'refund' then '订单已退款'
      when 'cancel' then '订单已取消'
      else '订单状态已更新'
    end,
    case
      when p_action = 'ship' then v_carrier || ' · ' || v_tracking_no
      when v_note <> '' then v_note
      else '订单 ' || v_order.order_no || ' 已更新为 ' || v_order.status
    end,
    jsonb_build_object(
      'order_id', v_order.id,
      'status', v_order.status
    ),
    now()
  );

  return v_result;
end;
$$;

create or replace function public.transition_store_fulfillment_with_notification(
  p_fulfillment_id uuid,
  p_store_id uuid,
  p_actor_id uuid,
  p_action text,
  p_note text default '',
  p_tracking_carrier text default null,
  p_tracking_no text default null
) returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_result uuid;
  v_order public.orders%rowtype;
  v_fulfillment public.order_fulfillments%rowtype;
  v_note text := btrim(coalesce(p_note, ''));
  v_carrier text := btrim(coalesce(p_tracking_carrier, ''));
  v_tracking_no text := btrim(coalesce(p_tracking_no, ''));
begin
  v_result := public.transition_store_fulfillment(
    p_fulfillment_id,
    p_store_id,
    p_actor_id,
    p_action,
    v_note,
    nullif(v_carrier, ''),
    nullif(v_tracking_no, '')
  );

  select * into v_fulfillment
  from public.order_fulfillments
  where id = p_fulfillment_id;
  if not found then raise exception '店铺履约单不存在'; end if;

  select * into v_order
  from public.orders
  where id = v_fulfillment.order_id;
  if not found then raise exception '订单不存在'; end if;

  insert into public.notifications (
    user_id,
    type,
    title,
    body,
    data,
    created_at
  ) values (
    v_order.user_id,
    'store_fulfillment',
    case p_action
      when 'ship' then v_fulfillment.store_name || ' 已发货'
      when 'complete' then v_fulfillment.store_name || ' 的商品已完成'
      else v_fulfillment.store_name || ' 已开始生产'
    end,
    case
      when p_action = 'ship' then v_carrier || ' · ' || v_tracking_no
      when v_note <> '' then v_note
      else '订单 ' || v_order.order_no || ' 的店铺履约状态已更新'
    end,
    jsonb_build_object(
      'order_id', v_order.id,
      'fulfillment_id', v_fulfillment.id,
      'store_id', v_fulfillment.store_id,
      'status', v_fulfillment.status
    ),
    now()
  );

  return v_result;
end;
$$;

revoke all on function public.transition_order_with_notification(
  uuid, text, uuid, text, text, text
) from public, anon, authenticated, service_role;
grant execute on function public.transition_order_with_notification(
  uuid, text, uuid, text, text, text
) to service_role;

revoke all on function public.transition_store_fulfillment_with_notification(
  uuid, uuid, uuid, text, text, text, text
) from public, anon, authenticated, service_role;
grant execute on function public.transition_store_fulfillment_with_notification(
  uuid, uuid, uuid, text, text, text, text
) to service_role;

comment on function public.transition_order_with_notification(
  uuid, text, uuid, text, text, text
) is 'Atomically transitions a platform order and writes its customer notification.';

comment on function public.transition_store_fulfillment_with_notification(
  uuid, uuid, uuid, text, text, text, text
) is 'Atomically transitions one store fulfillment and writes its customer notification.';
