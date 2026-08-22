import type { ImageSourcePropType } from "react-native";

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
};

export const demoOrders: readonly DemoOrder[] = [
  { number: "#2026-0342", title: "猫爪银戒 · 12号", date: "2026-07-05", price: 680, state: "制作中", current: "镶书处理", arrival: "预计 2026-07-19 到达", progress: 4, variant: "银色 · 12 号", image: require("../../../assets/bags-1.jpg") },
  { number: "#2026-0287", title: "星月项链 · 45cm", date: "2026-06-28", price: 1280, state: "已发货", current: "配送中", arrival: "预计 2026-07-13 到达", progress: 6, variant: "银色 · 45cm", image: require("../../../assets/crescent-bag-smoke.webp") },
  { number: "#2026-0201", title: "极简耳饰套装", date: "2026-06-16", price: 560, state: "已完成", current: "已完成", arrival: "2026-06-29 已签收", progress: 7, variant: "银色 · 标准", image: require("../../../assets/ski-polar-glacier.webp") },
] as const;
