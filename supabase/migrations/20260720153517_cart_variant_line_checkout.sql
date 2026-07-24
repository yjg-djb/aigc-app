-- Preserve unpurchased variants of the same product when an order is created.
create or replace function public.create_order(
  p_items jsonb,
  p_address_id uuid default null,
  p_note text default '',
  p_user_id uuid default auth.uid()
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := coalesce((select auth.uid()), p_user_id);
  v_order_id uuid := gen_random_uuid();
  v_subtotal numeric(12,2) := 0;
  v_item jsonb;
  v_product public.products%rowtype;
  v_variant public.product_variants%rowtype;
  v_lock_id uuid;
  v_quantity integer;
  v_unit_price numeric(12,2);
begin
  if v_user_id is null then raise exception '请先登录'; end if;
  if (select auth.uid()) is not null and p_user_id is distinct from (select auth.uid()) then
    raise exception '不能为其他用户创建订单';
  end if;
  if p_address_id is not null and not exists (
    select 1 from public.addresses where id = p_address_id and user_id = v_user_id
  ) then
    raise exception '收货地址不属于当前用户';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception '订单中没有商品';
  end if;

  for v_lock_id in
    select variant.id
    from public.product_variants as variant
    join (
      select distinct nullif(item.value->>'variant_id', '')::uuid as id
      from jsonb_array_elements(p_items) as item(value)
      where nullif(item.value->>'variant_id', '') is not null
    ) as requested on requested.id = variant.id
    order by variant.id
    for update of variant
  loop
    null;
  end loop;

  insert into public.orders (id, order_no, user_id, address_id, note)
  values (v_order_id, 'OD' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSMS'), v_user_id, p_address_id, coalesce(p_note, ''));

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    v_variant := null;
    select * into v_product
    from public.products
    where id = (v_item->>'product_id')::uuid and status = 'active';
    if not found then raise exception '商品不存在或已下架'; end if;

    v_quantity := coalesce((v_item->>'quantity')::integer, 1);
    if v_quantity < 1 or v_quantity > 99 then
      raise exception '商品数量必须在 1 到 99 之间';
    end if;
    v_unit_price := v_product.base_price;

    if nullif(v_item->>'variant_id', '') is not null then
      select * into v_variant
      from public.product_variants
      where id = (v_item->>'variant_id')::uuid and product_id = v_product.id;
      if not found then raise exception '商品规格不存在或已失效'; end if;
      if v_variant.stock < v_quantity then raise exception '当前规格库存不足'; end if;
      v_unit_price := v_variant.price;

      update public.product_variants
      set stock = stock - v_quantity
      where id = v_variant.id;
    elsif exists (select 1 from public.product_variants where product_id = v_product.id) then
      raise exception '请选择商品规格';
    end if;

    insert into public.order_items (
      order_id, product_id, variant_id, product_name, product_image, sku,
      unit_price, quantity, customization, line_total
    ) values (
      v_order_id, v_product.id, v_variant.id,
      v_product.name, v_product.cover_url, coalesce(v_variant.sku, v_product.sku),
      v_unit_price, v_quantity, coalesce(v_item->'customization', '{}'::jsonb), v_unit_price * v_quantity
    );
    v_subtotal := v_subtotal + (v_unit_price * v_quantity);
  end loop;

  update public.orders
  set subtotal = v_subtotal, total = v_subtotal, updated_at = now()
  where id = v_order_id;

  delete from public.cart_items as cart
  using jsonb_array_elements(p_items) as ordered(value)
  where cart.user_id = v_user_id
    and cart.product_id = (ordered.value->>'product_id')::uuid
    and cart.variant_id is not distinct from nullif(ordered.value->>'variant_id', '')::uuid;

  insert into public.notifications (user_id, type, title, body, data)
  values (v_user_id, 'order', '订单已创建', '请完成支付以继续处理订单', jsonb_build_object('order_id', v_order_id));

  return v_order_id;
end;
$$;

revoke all on function public.create_order(jsonb, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.create_order(jsonb, uuid, text, uuid) to service_role;

