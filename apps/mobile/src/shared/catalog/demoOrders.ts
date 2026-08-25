import type { ImageSourcePropType } from "react-native";

export type DemoOrderStatus = "pending_payment" | "pending_shipment" | "pending_receipt" | "pending_review";

export type DemoOrder = {
  number: string;
  title: string;
  date: string;
  price: number;
  state: string;
  current: string;
  arrival: string;
  progress: number;
  variant: string;
  image: ImageSourcePropType;
  status: DemoOrderStatus;
};

export const demoOrders: readonly DemoOrder[] = [
  {
    number: "#2026-0342",
    title: "熔岩雪脊滑雪服",
    date: "2026-08-22",
    price: 1280,
    state: "待支付",
    current: "等待真实支付确认",
    arrival: "支付确认后计算交付时间",
    progress: 0,
    variant: "黑红 · M",
    image: require("../../../assets/ski-lava-ridge.webp"),
    status: "pending_payment",
  },
  {
    number: "#2026-0287",
    title: "蓝线建筑廓形长外套",
    date: "2026-08-22",
    price: 2399,
    state: "待发货",
    current: "等待商家发货",
    arrival: "发货后更新物流信息",
    progress: 1,
    variant: "冰川白 · M",
    image: require("../../../assets/architectural-coat-ivory.webp"),
    status: "pending_shipment",
  },
] as const;
