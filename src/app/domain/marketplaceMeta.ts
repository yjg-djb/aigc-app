import {
  normalizeMarketCategory,
  normalizeMarketLabel,
} from "../services/api/catalogMapper";
import type { MarketCatalogMeta, ProductItem } from "./catalog";

type LegacyMarketMeta = {
  resource: string;
  category: string;
  source: string;
  sourceType: MarketCatalogMeta["sourceType"];
  label: string;
  customCount: number;
};

const RESOURCE_MARKET_META: Record<number, LegacyMarketMeta> = {
  1: { resource:"创作者店铺", category:"戒指", source:"Zhang Wei Studio", sourceType:"创作者", label:"热门", customCount:234 },
  2: { resource:"品牌店铺", category:"项链", source:"Aurora Jewelry", sourceType:"品牌", label:"新品", customCount:89 },
  3: { resource:"商家模板", category:"手链", source:"Wang Fang Studio", sourceType:"创作者", label:"商家模板", customCount:45 },
  4: { resource:"品牌店铺", category:"耳饰", source:"Aurora Jewelry", sourceType:"品牌", label:"礼物推荐", customCount:312 },
  5: { resource:"商品元素", category:"礼物推荐", source:"Liu Yang Studio", sourceType:"商家", label:"商品元素", customCount:67 },
  6: { resource:"商家模板", category:"戒指", source:"Ma Lin Studio", sourceType:"商家", label:"情侣模板", customCount:156 },
  7: { resource:"商家模板", category:"服装", source:"Northline Lab", sourceType:"商家", label:"机能外套", customCount:178 },
  8: { resource:"商家模板", category:"滑雪装备", source:"Northline Lab", sourceType:"商家", label:"滑雪服模板", customCount:246 },
  9: { resource:"品牌店铺", category:"滑雪装备", source:"Snowline Gear", sourceType:"品牌", label:"滑雪板模板", customCount:132 },
  10: { resource:"品牌店铺", category:"服装配饰", source:"Aurora Atelier", sourceType:"品牌", label:"新品", customCount:76 },
  11: { resource:"创作者店铺", category:"服装配饰", source:"Wang Fang Studio", sourceType:"创作者", label:"热门", customCount:91 },
  12: { resource:"创作者店铺", category:"服装配饰", source:"Chen Xiao Studio", sourceType:"创作者", label:"精选", customCount:118 },
  13: { resource:"商品元素", category:"服装配饰", source:"Liu Yang Studio", sourceType:"商家", label:"商品元素", customCount:64 },
  14: { resource:"商家模板", category:"服装配饰", source:"Aurora Atelier", sourceType:"商家", label:"肩带模板", customCount:83 },
  15: { resource:"商家模板", category:"服装", source:"Northline Lab", sourceType:"商家", label:"机能外套", customCount:138 },
  16: { resource:"商家模板", category:"服装", source:"Northline Lab", sourceType:"商家", label:"户外马甲", customCount:104 },
  17: { resource:"创作者店铺", category:"服装", source:"Zhang Wei Studio", sourceType:"创作者", label:"热门", customCount:97 },
  18: { resource:"品牌店铺", category:"服装", source:"Aurora Atelier", sourceType:"品牌", label:"精选", customCount:72 },
  19: { resource:"创作者店铺", category:"服装", source:"Wang Fang Studio", sourceType:"创作者", label:"礼物推荐", customCount:58 },
  20: { resource:"商家模板", category:"汽车配饰", source:"Drift Auto Lab", sourceType:"商家", label:"车载香氛", customCount:112 },
  21: { resource:"商家模板", category:"汽车配饰", source:"Drift Auto Lab", sourceType:"商家", label:"礼物推荐", customCount:86 },
  22: { resource:"商家模板", category:"汽车配饰", source:"Ma Lin Studio", sourceType:"商家", label:"车内挂件", customCount:71 },
  23: { resource:"商家模板", category:"汽车配饰", source:"Drift Auto Lab", sourceType:"商家", label:"车型适配", customCount:65 },
  24: { resource:"品牌店铺", category:"汽车配饰", source:"Aurora Atelier", sourceType:"品牌", label:"热门", customCount:54 },
  25: { resource:"品牌店铺", category:"电子饰品", source:"Circuit Case", sourceType:"品牌", label:"热门", customCount:184 },
  26: { resource:"品牌店铺", category:"电子饰品", source:"Circuit Case", sourceType:"品牌", label:"新品", customCount:98 },
  27: { resource:"品牌店铺", category:"电子饰品", source:"Aurora Atelier", sourceType:"品牌", label:"精选", customCount:77 },
  28: { resource:"商品元素", category:"电子饰品", source:"Liu Yang Studio", sourceType:"商家", label:"商品元素", customCount:51 },
  29: { resource:"商家模板", category:"电子饰品", source:"Circuit Case", sourceType:"商家", label:"桌面模板", customCount:121 },
  30: { resource:"创作者店铺", category:"箱包", source:"Bag Atelier", sourceType:"创作者", label:"新品", customCount:146 },
  31: { resource:"创作者店铺", category:"箱包", source:"Bag Atelier", sourceType:"创作者", label:"热门", customCount:118 },
  32: { resource:"商家模板", category:"箱包", source:"Northline Lab", sourceType:"商家", label:"旅行收纳", customCount:87 },
  33: { resource:"商家模板", category:"箱包", source:"Northline Lab", sourceType:"商家", label:"户外", customCount:93 },
  34: { resource:"品牌店铺", category:"箱包", source:"Aurora Atelier", sourceType:"品牌", label:"礼物推荐", customCount:69 },
  35: { resource:"商家模板", category:"滑雪装备", source:"Northline Lab", sourceType:"商家", label:"滑雪裤模板", customCount:168 },
  36: { resource:"品牌店铺", category:"滑雪装备", source:"Snowline Gear", sourceType:"品牌", label:"头盔模板", customCount:126 },
};

const DIRECT_PURCHASE_PRODUCT_IDS = new Set([4, 5, 10, 12, 18, 21, 25, 26, 29, 30]);

export function getMarketMeta(product: ProductItem): MarketCatalogMeta {
  if (product.marketMeta) {
    const storedMode = String(product.marketMeta.resource);
    const resource = storedMode === "直接购买" || storedMode === "支持定制"
      ? storedMode
      : DIRECT_PURCHASE_PRODUCT_IDS.has(product.id) ? "直接购买" : "支持定制";
    return {
      ...product.marketMeta,
      resource,
      label: normalizeMarketLabel(product.marketMeta.label, resource),
    };
  }
  const legacy = RESOURCE_MARKET_META[product.id];
  if (!legacy) {
    return {
      resource: "支持定制",
      category: normalizeMarketCategory(product.type),
      source: product.creator,
      sourceType: "商家",
      label: normalizeMarketLabel(product.tag || "可定制", "支持定制"),
      customCount: product.remixes,
    };
  }
  const resource = DIRECT_PURCHASE_PRODUCT_IDS.has(product.id) ? "直接购买" : "支持定制";
  return {
    ...legacy,
    resource,
    label: normalizeMarketLabel(legacy.label, resource),
  };
}
