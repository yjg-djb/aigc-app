import type { DisplayOrder } from "../../utils/commerce";
import { readStored } from "../../utils/localStorage";

export const DEMO_ORDERS: DisplayOrder[] = [
  { id:"#2026-0342", title:"猫爪银戒 · 12号", status:"制作中", step:3, date:"2026-07-05", delivery:"预计 2026-07-19 到达", price:"¥680", material:"925银", size:"12号", tracking:"SF1234567890", itemIds:[1], img:"https://images.unsplash.com/photo-1605100804763-247f67b3557e?w=200&h=200&fit=crop&auto=format" },
  { id:"#2026-0287", title:"星月项链 · 45cm", status:"已发货", step:5, date:"2026-06-28", delivery:"预计 2026-07-13 到达", price:"¥1,280", material:"18K金", size:"45cm", tracking:"SF0987654321", itemIds:[2], img:"https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?w=200&h=200&fit=crop&auto=format" },
  { id:"#2026-0201", title:"极简耳饰套装", status:"已完成", step:6, date:"2026-06-16", delivery:"2026-06-29 已签收", price:"¥560", material:"925银", size:"1.2cm", tracking:"SF1122334455", itemIds:[4], img:"https://images.unsplash.com/photo-1535632066927-ab7c9ab60908?w=200&h=200&fit=crop&auto=format" },
];

export function readDemoOrders() {
  const stored = readStored<DisplayOrder[]>("atelier.demo.orders", []);
  const demoIds = new Set([
    "#2024-0342", "#2024-0287", "#2024-0201",
    ...DEMO_ORDERS.map(order => order.id),
  ]);
  const userOrders = stored.filter(order => !demoIds.has(order.id));
  return [...userOrders, ...DEMO_ORDERS];
}
