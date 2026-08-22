import type { ImageSourcePropType } from "react-native";

export type DemoCatalogProduct = {
  id: string;
  title: string;
  variant: string;
  price: number;
  image: ImageSourcePropType;
};

export const demoCatalog = {
  lava: { id: "lava", title: "熔岩雪脊滑雪服", variant: "黑红 · M", price: 1280, image: require("../../../assets/ski-lava-ridge.webp") },
  polar: { id: "polar", title: "极昼冰川滑雪服", variant: "冰川白 · S", price: 1080, image: require("../../../assets/ski-polar-glacier.webp") },
  frost: { id: "frost", title: "雾灰机能长裤", variant: "雾灰 · M", price: 680, image: require("../../../assets/trousers-frost-grey.webp") },
  coat: { id: "coat", title: "建筑感廓形大衣", variant: "象牙白 · M", price: 1680, image: require("../../../assets/architectural-coat-ivory.webp") },
  bag: { id: "bag", title: "烟雾新月手袋", variant: "烟灰 · 标准", price: 680, image: require("../../../assets/crescent-bag-smoke.webp") },
  shell: { id: "shell", title: "城市锋面硬壳", variant: "曜石黑 · M", price: 880, image: require("../../../assets/technical-shell-black.webp") },
  lilac: { id: "lilac", title: "雾紫轻量内搭", variant: "雾紫 · M", price: 520, image: require("../../../assets/longsleeve-lilac.webp") },
} as const satisfies Record<string, DemoCatalogProduct>;

export type DemoProductId = keyof typeof demoCatalog;

export const initialCartProductIds: readonly DemoProductId[] = ["lava", "polar", "bag"];
export const initialSavedProductIds: readonly DemoProductId[] = ["lava", "coat", "bag"];

export function isDemoProductId(id: string): id is DemoProductId {
  return Object.prototype.hasOwnProperty.call(demoCatalog, id);
}
