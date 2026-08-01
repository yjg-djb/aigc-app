import type { DisplayOrder } from "../utils/commerce";

function dateAtOffset(reference: Date, offsetDays: number) {
  const value = new Date(reference);
  value.setHours(12, 0, 0, 0);
  value.setDate(value.getDate() + offsetDays);
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function createDemoOrders(reference = new Date()): DisplayOrder[] {
  const year = reference.getFullYear();
  return [
    {
      id:`#${year}-0342`,
      title:"猫爪银戒 · 12号",
      status:"制作中",
      step:3,
      date:dateAtOffset(reference, -7),
      delivery:`预计 ${dateAtOffset(reference, 8)} 到达`,
      price:"¥680",
      material:"925银",
      size:"12号",
      tracking:"SF1234567890",
      itemIds:[1],
      img:"https://images.unsplash.com/photo-1605100804763-247f67b3557e?w=200&h=200&fit=crop&auto=format",
    },
    {
      id:`#${year}-0287`,
      title:"星月项链 · 45cm",
      status:"已发货",
      step:5,
      date:dateAtOffset(reference, -14),
      delivery:`预计 ${dateAtOffset(reference, 2)} 到达`,
      price:"¥1,280",
      material:"18K金",
      size:"45cm",
      tracking:"SF0987654321",
      itemIds:[2],
      img:"https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?w=200&h=200&fit=crop&auto=format",
    },
    {
      id:`#${year}-0201`,
      title:"极简耳饰套装",
      status:"已完成",
      step:6,
      date:dateAtOffset(reference, -30),
      delivery:`${dateAtOffset(reference, -14)} 已签收`,
      price:"¥560",
      material:"925银",
      size:"1.2cm",
      tracking:"SF1122334455",
      itemIds:[4],
      img:"https://images.unsplash.com/photo-1535632066927-ab7c9ab60908?w=200&h=200&fit=crop&auto=format",
    },
  ];
}
