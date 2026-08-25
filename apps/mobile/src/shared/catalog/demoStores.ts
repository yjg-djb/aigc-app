import type { ImageSourcePropType } from "react-native";

import type { DemoProductId } from "./demoCatalog";

export type DemoStore = {
  id: string;
  name: string;
  meta: string;
  badge: string;
  description: string;
  image: ImageSourcePropType;
  productIds: readonly DemoProductId[];
};

export const demoStores = [
  {
    id: "zdy",
    name: "Z.D.Y LAB 店铺",
    meta: "认证品牌店铺 · 上海",
    badge: "认证品牌",
    description: "围绕真实运动与城市机能建立可生产的定制模板，保留清晰结构与强动态辨识度。",
    image: require("../../../assets/ski-lava-ridge.webp"),
    productIds: ["lava", "shell"],
  },
  {
    id: "snowline",
    name: "SNOWLINE® 授权店",
    meta: "9 件商品 · 雪山系列",
    badge: "官方 IP 授权",
    description: "官方授权的雪山机能系列，支持模板购买与个性化定制。",
    image: require("../../../assets/ski-polar-glacier.webp"),
    productIds: ["polar", "lava"],
  },
  {
    id: "urban",
    name: "NIGHT GRID 城市机能",
    meta: "14 件商品 · 城市系列",
    badge: "合作设计品牌",
    description: "以夜行反光、建筑网格和轻量机能面料构成城市通勤定制系列。",
    image: require("../../../assets/architectural-coat-ivory.webp"),
    productIds: ["coat", "frost"],
  },
] as const satisfies readonly DemoStore[];

export type DemoStoreId = (typeof demoStores)[number]["id"];

export function isDemoStoreId(id: string): id is DemoStoreId {
  return demoStores.some((store) => store.id === id);
}
