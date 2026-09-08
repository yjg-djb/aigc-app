import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

/** UUID-only synthetic fixture on the already ownership-checked candidate database. */
export async function verifyCandidateV3Commerce(runtime, a, b) {
  const [merchant, store, category, product, variant, version] = Array.from({ length: 6 }, () => randomUUID());
  await runtime.sql('app-db', `begin;
    insert into profiles(id,display_name) values('${merchant}','A4 synthetic merchant');
    insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at)
      values('${store}','${merchant}','A4 synthetic store','a4-${store}','merchant','active',now()+interval '1 year');
    insert into product_categories(id,name,slug,allows_products,status) values('${category}','A4 synthetic category','a4-${category}',true,'active');
    insert into products(id,store_id,category_id,sku,name,category,base_price,price_version,status,shipping_fee)
      values('${product}','${store}','${category}','A4-${product}','A4 synthetic product','A4 synthetic category',30,'${version}','active',5);
    insert into product_variants(id,product_id,name,sku,price,price_version,stock,low_stock_threshold)
      values('${variant}','${product}','A4 synthetic variant','A4-${variant}',35,'${version}',10,2);
    commit;`);
  const call = async (path, token, body, expected = 200) => {
    const response = await runtime.edge.fetch(runtime.edge.origin + '/mobile-candidate/app-api' + path, {
      method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    assert.equal(response.status, expected, `A4_COMMERCE_STATUS_${path}`);
    const result = await response.json(); return result.data ?? result;
  };
  const detail = await call(`/api/products/${product}/detail`, a);
  assert.ok(JSON.stringify(detail).includes(product));
  const address = await call('/api/addresses', a, { recipient: 'A4 synthetic account', phone: '00000000000', detail: 'Owned local candidate only', isDefault: false }, 201);
  await call('/api/cart', a, { productId: product, variantId: variant, quantity: 1, customization: {} }, 201);
  const cart = await call('/api/cart', a);
  const order = await call('/api/orders', a, { address_id: address.id, expected_cart_version: cart.cart_version,
    items: [{ product_id: product, variant_id: variant, quantity: 1, expected_price_version: version, customization: {} }] }, 201);
  assert.equal(order.status, 'pending_payment'); assert.equal(order.payment_status, 'unpaid');
  assert.equal((await call(`/api/orders/${order.id}`, a)).id, order.id);
  const other = await runtime.edge.fetch(runtime.edge.origin + '/mobile-candidate/app-api/api/orders/' + order.id,
    { headers: { Authorization: `Bearer ${b}` } });
  await other.body?.cancel(); assert.equal(other.status, 404);
  return { syntheticProductDetail: 200, syntheticOrderCreated: 201, ownedOrderRead: 200, otherAccountOrderRead: 404,
    orderStatus: 'pending_payment', paymentStatus: 'unpaid', paymentProviderCalled: false };
}
