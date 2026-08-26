import crypto from "node:crypto";

const baseUrl = process.argv[2] || "http://127.0.0.1:8787";

async function request(path, init) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(`${init?.method || "GET"} ${path}: ${payload.message || response.status}`);
  return payload;
}

const products = await request("/api/products");
const product = products.items?.[0];
if (!product) throw new Error("商品种子数据为空");

await request("/api/favorites", { method: "POST", body: JSON.stringify({ productId: product.id }) });
const favorites = await request("/api/favorites");
await request(`/api/favorites/${encodeURIComponent(product.id)}`, { method: "DELETE" });

await request("/api/cart", { method: "POST", headers:{ "Idempotency-Key":crypto.randomUUID() }, body: JSON.stringify({ productId: product.id, quantity: 1 }) });
const cart = await request("/api/cart");
await request(`/api/cart/product/${encodeURIComponent(product.id)}`, { method: "DELETE", headers:{ "Idempotency-Key":crypto.randomUUID() } });

await request("/api/cart", { method: "POST", headers:{ "Idempotency-Key":crypto.randomUUID() }, body: JSON.stringify({ productId: product.id, quantity: 1 }) });
const order = await request("/api/orders", {
  method: "POST",
  headers:{ "Idempotency-Key":crypto.randomUUID() },
  body: JSON.stringify({ items: [{ product_id: product.id, quantity: 1 }], note: "commerce smoke test" }),
});
const notifications = await request("/api/notifications");

console.log(JSON.stringify({
  product: product.name,
  favorites: favorites.items.length,
  cart: cart.items.length,
  order: order.order_no,
  orderTotal: order.total,
  notifications: notifications.items.length,
}, null, 2));
