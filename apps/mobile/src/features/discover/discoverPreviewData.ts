import type { ImageSourcePropType } from "react-native";

import { zhCN } from "../../shared/messages/zh-CN";

export type DiscoverProduct = {
  id: string;
  title: string;
  meta: string;
  image: ImageSourcePropType;
  customizationFee?: number;
};

export type DiscoverStory = {
  id: string;
  poster: ImageSourcePropType;
  title: string;
  body: string;
  topic: string;
  creatorMeta: string;
  products: readonly DiscoverProduct[];
};

const products = {
  lava: {
    id: "lava",
    title: "极昼机能套装",
    meta: "高反差雪场配色 · 可继续创作",
    image: require("../../../assets/ski-lava-ridge.webp"),
  },
  glacier: {
    id: "polar",
    title: "冰川轻量外套",
    meta: "低饱和层次 · 通勤机能",
    image: require("../../../assets/ski-polar-glacier.webp"),
  },
  black: {
    id: "shell",
    title: "城市锋面硬壳",
    meta: "克制黑色 · 夜间结构线",
    image: require("../../../assets/technical-shell-black.webp"),
  },
  lilac: {
    id: "lilac",
    title: "雾紫轻量内搭",
    meta: "柔和层次 · 日常叠穿",
    image: require("../../../assets/longsleeve-lilac.webp"),
  },
} satisfies Record<string, DiscoverProduct>;

export const discoverStories: readonly DiscoverStory[] = [
  {
    id: "snowline",
    poster: require("../../../assets/ski-campaign.webp"),
    ...zhCN.entries.discover.stories[0],
    products: [products.lava, products.glacier, products.black],
  },
  {
    id: "glacier",
    poster: require("../../../assets/model-male-east-asian.webp"),
    ...zhCN.entries.discover.stories[1],
    products: [products.glacier, products.lilac, products.lava],
  },
  {
    id: "city",
    poster: require("../../../assets/technical-shell-black.webp"),
    ...zhCN.entries.discover.stories[2],
    products: [products.black, products.lilac, products.glacier],
  },
];
