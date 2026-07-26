import { lazy, Suspense, useState } from "react";
import {
  Search,
  Sparkles,
  Heart,
  ShoppingCart,
  ChevronRight,
  ChevronLeft,
  X,
  Package,
  PackageCheck,
  ShieldCheck,
  Truck,
  RefreshCw,
  Store,
  ClipboardList,
} from "lucide-react";
import type { MarketApiProduct, MerchantStore } from "../services/api";
import { CartQuantityControl } from "../components/CartQuantityControl";
import {
  FeaturedMarketTemplateCard,
  MarketTemplateCard,
  type MarketTemplateCardData,
} from "../components/MarketTemplateCard";
import {
  PRODUCT_ASSETS,
  PRODUCTS,
  type MarketCatalogMeta,
  type ProductItem,
} from "../domain/catalog";
import { CREATOR_IMGS } from "../domain/content";
import type { MainTab } from "../navigation/routes";
import { ACTION_GRADIENT as AG } from "../styles/tokens";
import { IDO_BRAND, IDO_BRAND_SIGNATURE } from "../brand";

const PlatformStoreReviewPage = lazy(() => import("../components/PlatformStoreReviewPage").then(module => ({ default:module.PlatformStoreReviewPage })));
const PlatformProductReviewPage = lazy(() => import("../components/PlatformProductReviewPage").then(module => ({ default:module.PlatformProductReviewPage })));
const PlatformOrderManagementPage = lazy(() => import("../components/PlatformOrderManagementPage").then(module => ({ default:module.PlatformOrderManagementPage })));
const StoreApplicationPage = lazy(() => import("../components/StoreApplicationPage").then(module => ({ default:module.StoreApplicationPage })));
const StoreProductManagerPage = lazy(() => import("../components/StoreProductManagerPage").then(module => ({ default:module.StoreProductManagerPage })));
const MerchantOrderManagementPage = lazy(() => import("../components/MerchantOrderManagementPage").then(module => ({ default:module.MerchantOrderManagementPage })));

type MarketResourceType = "全部" | "支持定制" | "直接购买";
type MarketPrimaryFilter = "全部" | "可定制" | "热门创作" | "新品" | "品牌模板";
type MarketDiscoveryCategory = "全部" | "戒指" | "项链" | "耳饰" | "服装" | "鞋履" | "潮玩" | "家居";
type MarketCategory = MarketDiscoveryCategory | "手链" | "滑雪装备" | "服装配饰" | "汽车配饰" | "电子饰品" | "箱包" | "礼物推荐";
type MarketStoreType = "品牌" | "创作者" | "商家";

const MARKET_PRIMARY_FILTERS: MarketPrimaryFilter[] = ["全部", "可定制", "热门创作", "新品", "品牌模板"];
const MARKET_DISCOVERY_CATEGORIES: MarketDiscoveryCategory[] = ["全部", "戒指", "项链", "耳饰", "服装", "鞋履", "潮玩", "家居"];
const MARKET_CATEGORIES: MarketCategory[] = [...MARKET_DISCOVERY_CATEGORIES, "手链", "滑雪装备", "服装配饰", "汽车配饰", "电子饰品", "箱包", "礼物推荐"];

const MARKET_STORES: Array<{ id: number; name: string; type: MarketStoreType; desc: string; logo: string; tint: string; products: string }> = [
  {
    id: 1,
    name: "Aurora Jewelry",
    type: "品牌",
    desc: "提供戒指、项链和节日礼物商品",
    logo: "https://images.unsplash.com/photo-1603561591411-07134e71a2a9?w=160&h=160&fit=crop&auto=format",
    tint: "#EEF2FF",
    products: "128 款商品",
  },
  {
    id: 2,
    name: "Zhang Wei Studio",
    type: "创作者",
    desc: "纪念饰品设计与宠物主题定制",
    logo: CREATOR_IMGS["Zhang Wei"],
    tint: "#FFF7ED",
    products: "46 款商品",
  },
  {
    id: 3,
    name: "Northline Lab",
    type: "商家",
    desc: "户外服装、滑雪装备和雪场场景方案",
    logo: "https://images.unsplash.com/photo-1551524559-8af4e6624178?w=160&h=160&fit=crop&auto=format",
    tint: "#ECFDF5",
    products: "72 款商品",
  },
  {
    id: 4,
    name: "Snowline Gear",
    type: "品牌",
    desc: "滑雪板、固定器和雪场装备",
    logo: "https://images.unsplash.com/photo-1551698618-1dfe5d97d256?w=160&h=160&fit=crop&auto=format",
    tint: "#E0F2FE",
    products: "38 款装备",
  },
  {
    id: 5,
    name: "Drift Auto Lab",
    type: "商家",
    desc: "车载香氛、钥匙扣和车内饰品",
    logo: PRODUCT_ASSETS.carAccessories[0],
    tint: "#F0FDFA",
    products: "55 款车品",
  },
  {
    id: 6,
    name: "Circuit Case",
    type: "品牌",
    desc: "手机壳、耳机套和桌面电子配件",
    logo: PRODUCT_ASSETS.electronics[0],
    tint: "#EEF2FF",
    products: "84 款电子饰品",
  },
  {
    id: 7,
    name: "Bag Atelier",
    type: "创作者",
    desc: "托特包、斜挎包和礼物包装定制",
    logo: PRODUCT_ASSETS.bags[0],
    tint: "#FFF7ED",
    products: "49 款箱包",
  },
];

const MARKET_IPS: Array<{
  id: string;
  name: string;
  mark: string;
  theme: string;
  categories: string[];
  storeIds: number[];
  tint: string;
  accent: string;
}> = [
  {
    id: "momo-orbit",
    name: "MOMO 星球探险家",
    mark: "MO",
    theme: "太空探索 · 机能萌趣",
    categories: ["服装", "鞋履", "潮玩"],
    storeIds: [6, 7],
    tint: "linear-gradient(145deg,#EEF4FF 0%,#F7F4FF 100%)",
    accent: "#4F6FD8",
  },
  {
    id: "snow-pals",
    name: "雪粒同伴",
    mark: "SN",
    theme: "冰雪运动 · 户外陪伴",
    categories: ["滑雪服", "帽子", "配饰"],
    storeIds: [3, 4],
    tint: "linear-gradient(145deg,#ECFEFF 0%,#EFF6FF 100%)",
    accent: "#0F8AA8",
  },
  {
    id: "orbit-gem",
    name: "星轨秘宝",
    mark: "OG",
    theme: "星象符号 · 纪念设计",
    categories: ["戒指", "项链", "礼物"],
    storeIds: [1, 2],
    tint: "linear-gradient(145deg,#FFF8ED 0%,#F8F5FF 100%)",
    accent: "#9B6B38",
  },
];

const RESOURCE_MARKET_META: Record<number, {
  resource: string;
  category: Exclude<MarketCategory, "全部">;
  source: string;
  sourceType: MarketStoreType;
  label: string;
  customCount: number;
}> = {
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

function normalizeMarketLabel(label: string, purchaseMode: Exclude<MarketResourceType, "全部">) {
  return /(模板|元素)/.test(label) ? purchaseMode : label;
}

function normalizeMarketCategory(productType: string): Exclude<MarketCategory, "全部"> {
  if (/T恤|长袖|裤子|半身裙|裙子|睡衣|帽子|服装/.test(productType)) return "服装";
  if (/鞋/.test(productType)) return "鞋履";
  if (/滑雪/.test(productType)) return "滑雪装备";
  if (MARKET_CATEGORIES.includes(productType as MarketCategory) && productType !== "全部") {
    return productType as Exclude<MarketCategory, "全部">;
  }
  return "礼物推荐";
}

export function getMarketMeta(product: ProductItem): MarketCatalogMeta {
  if (product.marketMeta) {
    const storedMode = String(product.marketMeta.resource);
    const resource: Exclude<MarketResourceType, "全部"> = storedMode === "直接购买" || storedMode === "支持定制"
      ? storedMode
      : DIRECT_PURCHASE_PRODUCT_IDS.has(product.id) ? "直接购买" : "支持定制";
    return { ...product.marketMeta, resource, label:normalizeMarketLabel(product.marketMeta.label, resource) };
  }
  const legacy = RESOURCE_MARKET_META[product.id];
  if (!legacy) {
    return {
      resource:"支持定制",
      category:normalizeMarketCategory(product.type),
      source:product.creator,
      sourceType:"商家",
      label:normalizeMarketLabel(product.tag || "可定制", "支持定制"),
      customCount:product.remixes,
    };
  }
  const resource: Exclude<MarketResourceType, "全部"> = DIRECT_PURCHASE_PRODUCT_IDS.has(product.id) ? "直接购买" : "支持定制";
  return { ...legacy, resource, label:normalizeMarketLabel(legacy.label, resource) };
}

function toMarketTemplateCardData(product: ProductItem): MarketTemplateCardData {
  const meta = getMarketMeta(product);
  return {
    id:product.id,
    image:product.img,
    title:product.title,
    price:product.price,
    category:meta.category,
    material:product.material,
    source:meta.source,
    creationCount:Math.max(meta.customCount, product.remixes),
    customizable:meta.resource === "支持定制",
  };
}

function stableCatalogId(value: string) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) hash = ((hash << 5) - hash + value.charCodeAt(index)) | 0;
  return 100000 + Math.abs(hash);
}

export function apiProductToItem(product: MarketApiProduct): ProductItem {
  const sourceType: MarketStoreType = product.metadata?.source_type === "brand" ? "品牌" : product.metadata?.source_type === "creator" ? "创作者" : "商家";
  const resource: Exclude<MarketResourceType, "全部"> = product.customizable === false ? "直接购买" : "支持定制";
  const category = normalizeMarketCategory(product.category);
  const legacyId = Number(product.metadata?.legacy_id);
  return {
    id: Number.isFinite(legacyId) && legacyId > 0 ? legacyId : stableCatalogId(product.id),
    remoteId: product.id,
    remoteStoreId: product.store_id ?? undefined,
    title: product.name,
    type: product.category,
    creator: product.metadata?.source || "平台商家",
    lvl: "",
    canProduce: true,
    custom: Number(product.metadata?.custom_score ?? 88),
    price: `¥${Number(product.base_price || 0).toLocaleString("zh-CN")}`,
    remixes: Number(product.metadata?.custom_count ?? 0),
    rating: Number(product.metadata?.rating ?? 4.8),
    reviews: Number(product.metadata?.reviews ?? 0),
    material: product.metadata?.material || "可选材质",
    size: product.metadata?.size || "多规格",
    tag: normalizeMarketLabel(product.metadata?.label || resource, resource),
    story: product.description || "支持在原有商品基础上进行个性化定制。",
    img: product.cover_url || "/product-assets/fashion-accessories/fashion-accessories-1.jpg",
    variants: product.product_variants ?? [],
    marketMeta: {
      resource,
      category,
      source: product.metadata?.source || "平台商家",
      sourceType,
      label: normalizeMarketLabel(product.metadata?.label || resource, resource),
      customCount: Number(product.metadata?.custom_count ?? 0),
    },
  };
}

function StoreTypePill({ type }: { type: MarketStoreType }) {
  void type;
  return <span className="rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-extrabold text-slate-700">店铺</span>;
}

function MarketStorePage({ store, products, onBack, onDetail, onCustomize, onCheckout, savedIds, onToggleSave, onAddToCart, cartIds, followed, onToggleFollow }: { store: (typeof MARKET_STORES)[number]; products: ProductItem[]; onBack: () => void; onDetail: (item: ProductItem) => void; onCustomize: (item: ProductItem) => void; onCheckout: (items: ProductItem[]) => void; savedIds: Set<number>; onToggleSave: (id: number) => void; onAddToCart: (item: ProductItem) => void; cartIds: number[]; followed: boolean; onToggleFollow: () => void }) {
  const directProducts = products.filter(product => {
    const meta = getMarketMeta(product);
    return meta.source === store.name || product.creator === store.name;
  });
  const shownProducts = (directProducts.length ? directProducts : products.filter(product => getMarketMeta(product).sourceType === store.type)).slice(0, 8);
  const heroProduct = shownProducts[0] ?? products[0] ?? PRODUCTS[0];

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#F7F8FB]">
      <div className="flex-shrink-0 bg-[#F7F8FB]/96 px-5 pb-3 pt-11 backdrop-blur-2xl">
        <div className="mb-3 flex items-center justify-between">
          <button onClick={onBack} className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-slate-700 shadow-sm ring-1 ring-slate-200" aria-label="返回市场">
            <ChevronLeft size={19} />
          </button>
          <button onClick={onToggleFollow} className={`h-10 rounded-full px-4 text-[12px] font-extrabold shadow-sm ring-1 ${followed ? "bg-slate-100 text-slate-500 ring-slate-200" : "text-white ring-transparent"}`} style={followed ? undefined : {background:AG}}>
            {followed ? "已关注" : "关注店铺"}
          </button>
        </div>

        <section className="overflow-hidden rounded-[28px] bg-white shadow-[0_16px_42px_rgba(15,23,42,0.09)] ring-1 ring-slate-100">
          <div className="relative h-[178px]">
            <img src={heroProduct.img} alt={heroProduct.title} className="h-full w-full object-cover" />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/72 via-slate-950/12 to-transparent" />
            <div className="absolute left-4 top-4 flex items-center gap-3">
              <div className="flex h-14 w-14 items-center justify-center rounded-[20px] bg-white/90 p-1 shadow-sm backdrop-blur">
                <img src={store.logo} alt={store.name} className="h-full w-full rounded-[16px] object-cover" />
              </div>
              <div>
                <h1 className="text-[20px] font-extrabold text-white drop-shadow">{store.name}</h1>
                <div className="mt-1 flex items-center gap-2">
                  <StoreTypePill type={store.type} />
                  <span className="text-[10px] font-bold text-white/76">{store.products}</span>
                </div>
              </div>
            </div>
            <p className="absolute bottom-4 left-4 right-4 text-[12px] leading-5 text-white/86">{store.desc}</p>
          </div>
          <div className="grid grid-cols-3 divide-x divide-slate-100 px-2 py-3">
            {[["商品", shownProducts.length], ["定制", shownProducts.reduce((sum, item) => sum + (getMarketMeta(item).resource === "支持定制" ? getMarketMeta(item).customCount : 0), 0)], ["评分", "4.8"]].map(([label, value]) => (
              <div key={label} className="text-center">
                <p className="text-[16px] font-extrabold text-slate-950">{value}</p>
                <p className="mt-0.5 text-[10px] font-bold text-slate-400">{label}</p>
              </div>
            ))}
          </div>
        </section>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-8 pt-2 scrollbar-hide">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-[17px] font-extrabold text-slate-950">店铺商品</h2>
            <p className="mt-0.5 text-[11px] text-slate-500">支持定制的商品可进入创作，也可直接购买</p>
          </div>
          <button onClick={() => onCustomize(heroProduct)} className="rounded-full bg-white px-3 py-2 text-[11px] font-extrabold text-[#0891B2] shadow-sm ring-1 ring-cyan-100">
            基于店铺创作
          </button>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {shownProducts.map(product => (
            <ResourceMarketProductCard
              key={product.id}
              p={product}
              onDetail={() => onDetail(product)}
              onCustomize={onCustomize}
              onCheckout={onCheckout}
              savedIds={savedIds}
              onToggleSave={onToggleSave}
              onAddToCart={onAddToCart}
              inCart={cartIds.includes(product.id)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function ResourceMarketProductCard({ p, onDetail, onCustomize, onCheckout, savedIds, onToggleSave, onAddToCart, inCart }: { p: ProductItem; onDetail: () => void; onCustomize: (item: ProductItem) => void; onCheckout: (items: ProductItem[]) => void; savedIds: Set<number>; onToggleSave: (id: number) => void; onAddToCart: (item: ProductItem) => void; inCart: boolean }) {
  const meta = getMarketMeta(p);
  const supportsCustomization = meta.resource === "支持定制";
  const requiresVariantSelection = Boolean(p.variants?.length);

  return (
    <article className="overflow-hidden rounded-[20px] bg-white shadow-[0_10px_28px_rgba(15,23,42,0.07)] ring-1 ring-slate-100">
      <div className="relative h-[205px]">
        <button onClick={onDetail} className="block h-full w-full text-left">
          <img src={p.img} alt={p.title} className="h-full w-full object-cover" />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/22 via-transparent to-slate-950/10" />
          <div className="absolute left-3 top-3 flex flex-wrap gap-1.5">
            <span className="rounded-full bg-white/92 px-2.5 py-1 text-[10px] font-extrabold text-slate-700 backdrop-blur">店铺</span>
            <span className={`rounded-full px-2.5 py-1 text-[10px] font-extrabold ${supportsCustomization ? "bg-indigo-50 text-indigo-600" : "bg-emerald-50 text-emerald-700"}`}>{meta.resource}</span>
          </div>
        </button>
        <button
          onClick={e => { e.stopPropagation(); onToggleSave(p.id); }}
          className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full bg-white/92 shadow-sm backdrop-blur"
          aria-label={savedIds.has(p.id) ? "取消收藏" : "收藏"}
        >
          <Heart size={13} className={savedIds.has(p.id) ? "fill-red-500 text-red-500" : "text-slate-500"} />
        </button>
      </div>

      <div className="p-3.5">
        <button onClick={onDetail} className="block w-full text-left">
          <div className="flex items-start justify-between gap-2">
            <h3 className="min-w-0 flex-1 truncate text-[14px] font-extrabold text-slate-950">{p.title}</h3>
            <span className="flex-shrink-0 text-[15px] font-extrabold text-teal-600">{p.price}</span>
          </div>
          <p className="mt-1 truncate text-[10px] font-medium text-slate-500">{meta.category} · {p.material}</p>
        </button>

        <div className="mt-2 flex items-center justify-between gap-2 text-[10px]">
          <span className="min-w-0 truncate font-bold text-slate-600">{meta.source}</span>
          <span className="flex-shrink-0 text-slate-400">{supportsCustomization ? `${meta.customCount} 人定制` : "现货直购"}</span>
        </div>

        <div className={`mt-3 grid gap-2 ${supportsCustomization ? "grid-cols-[36px_1fr_1fr]" : "grid-cols-[36px_1fr]"}`}>
          <button
            onClick={() => onAddToCart(p)}
            className={`flex h-9 items-center justify-center rounded-[12px] border transition-all ${
              inCart ? "border-teal-200 bg-teal-50 text-teal-600" : "border-slate-200 bg-white text-slate-600"
            }`}
            aria-label={`${inCart ? "已加入购物车" : "加入购物车"}：${p.title}`}
          >
            <ShoppingCart size={14} />
          </button>
          <button
            onClick={() => requiresVariantSelection ? onDetail() : onCheckout([p])}
            className="h-9 rounded-[12px] text-[11px] font-extrabold text-white shadow-[0_8px_18px_rgba(14,165,233,0.16)]"
            style={{background:AG}}
          >
            {requiresVariantSelection ? "选择规格" : "立即购买"}
          </button>
          {supportsCustomization && (
            <button
              onClick={() => onCustomize(p)}
              className="h-9 rounded-[12px] border border-slate-200 bg-white text-[11px] font-extrabold text-slate-700"
            >
              定制同款
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

function MarketCartPage({ items, onBack, onDetail, onCustomize, onCheckout, onScene, onRemove, onQuantityChange }: { items: ProductItem[]; onBack: () => void; onDetail: (item: ProductItem) => void; onCustomize: (item: ProductItem) => void; onCheckout: (items: ProductItem[]) => void; onScene: () => void; onRemove: (item: ProductItem) => void; onQuantityChange: (item: ProductItem, quantity: number) => void }) {
  const totalQuantity = items.reduce((sum, item) => sum + (item.quantity ?? 1), 0);
  const totalPrice = items.reduce((sum, item) => sum + (Number(item.price.replace(/[^\d.]/g, "")) || 0) * (item.quantity ?? 1), 0);
  const hasBlockingIssue = items.some(item => item.cartIssue);
  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#F7F8FB]">
      <div className="flex-shrink-0 border-b border-slate-200/70 bg-[#F7F8FB]/96 px-5 pb-3 pt-11 backdrop-blur-2xl">
        <div className="mb-3 flex items-center justify-between gap-3">
          <button
            onClick={onBack}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-slate-700 shadow-sm ring-1 ring-slate-200"
            aria-label="返回市场"
          >
            <ChevronLeft size={19} />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="text-[24px] font-extrabold leading-tight text-slate-950">购物车</h1>
            <p className="mt-0.5 text-[12px] text-slate-500">已加购商品，可继续购买或定制</p>
          </div>
          <div className="flex h-10 min-w-10 items-center justify-center rounded-full bg-white px-3 text-[12px] font-extrabold text-teal-600 shadow-sm ring-1 ring-slate-200">
            {totalQuantity} 件
          </div>
        </div>
        <div className="rounded-[18px] bg-white p-3 shadow-sm ring-1 ring-slate-100">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[13px] font-extrabold text-slate-900">加购清单</p>
              <p className="mt-0.5 text-[11px] text-slate-500">从市场加入的商品都会汇总在这里</p>
            </div>
            <ShoppingCart size={18} className="text-teal-600" />
          </div>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 scrollbar-hide">
        {items.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <div className="mb-3 flex h-16 w-16 items-center justify-center rounded-[22px] bg-white text-slate-400 shadow-sm ring-1 ring-slate-100">
              <ShoppingCart size={25} />
            </div>
            <p className="text-[16px] font-extrabold text-slate-900">购物车还是空的</p>
            <p className="mt-1 text-[12px] text-slate-500">去市场挑选商品后再回来查看</p>
          </div>
        ) : (
          <div className="space-y-3 pb-28">
            {items.map(item => {
              const meta = getMarketMeta(item);
              const supportsCustomization = meta.resource === "支持定制";
              const quantity = item.quantity ?? 1;
              const unitPrice = Number(item.price.replace(/[^\d.]/g, "")) || 0;
              const quantityLabel = `${item.title}${item.selectedVariant ? ` ${item.selectedVariant.name}` : ""}`;
              return (
                <article key={item.cartLineId ?? item.id} className="rounded-[24px] bg-white p-3 shadow-[0_12px_32px_rgba(15,23,42,0.08)] ring-1 ring-slate-100">
                  <div className="flex gap-3">
                    <button onClick={() => onDetail(item)} className="relative h-[104px] w-[104px] flex-shrink-0 overflow-hidden rounded-[20px] bg-slate-100 text-left">
                      <img src={item.img} alt={item.title} className="h-full w-full object-cover" />
                      <span className="absolute left-2 top-2 rounded-full bg-white/90 px-2 py-0.5 text-[9px] font-extrabold text-slate-700 backdrop-blur">{meta.category}</span>
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <button onClick={() => onDetail(item)} className="min-w-0 text-left">
                          <h3 className="truncate text-[15px] font-extrabold text-slate-950">{item.title}</h3>
                          <p className="mt-1 truncate text-[11px] font-bold text-slate-500">{item.selectedVariant ? `${item.selectedVariant.name} · ${Object.values(item.selectedVariant.attributes || {}).filter(Boolean).join(" / ") || item.selectedVariant.sku || "标准规格"}` : `${item.material} · ${meta.source}`}</p>
                        </button>
                        <button
                          onClick={() => onRemove(item)}
                          className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-400"
                          aria-label={`移出购物车：${item.title}`}
                        >
                          <X size={13} />
                        </button>
                      </div>
                      <div className="mt-3 flex items-center justify-between gap-2">
                        {item.cartIssue ? (
                          <button onClick={() => onDetail(item)} className="rounded-full bg-rose-50 px-2.5 py-1.5 text-[10px] font-extrabold text-rose-600 ring-1 ring-rose-100">
                            {item.cartIssue === "variant_unavailable" ? "规格已失效，重新选择" : `库存仅剩 ${item.selectedVariant?.stock ?? 0} 件`}
                          </button>
                        ) : (
                          <CartQuantityControl
                            label={quantityLabel}
                            quantity={quantity}
                            max={Math.min(item.selectedVariant?.stock ?? 99, 99)}
                            onChange={next => onQuantityChange(item, next)}
                          />
                        )}
                        <div className="text-right">
                          <span className="text-[17px] font-extrabold text-slate-950">¥{(unitPrice * quantity).toLocaleString("zh-CN")}</span>
                          {quantity > 1 && <p className="text-[9px] font-bold text-slate-400">单价 {item.price}</p>}
                        </div>
                      </div>
                      <div className={`mt-3 grid gap-2 ${supportsCustomization ? "grid-cols-3" : "grid-cols-2"}`}>
                        <button onClick={() => onCheckout([item])} disabled={Boolean(item.cartIssue)} className="h-9 rounded-[13px] bg-slate-100 text-[11px] font-extrabold text-slate-700 disabled:cursor-not-allowed disabled:text-slate-300">购买</button>
                        {supportsCustomization && <button onClick={() => onCustomize(item)} className="h-9 rounded-[13px] border border-slate-200 bg-white text-[11px] font-extrabold text-slate-700">定制同款</button>}
                        <button onClick={onScene} className="h-9 rounded-[13px] text-[11px] font-extrabold text-white" style={{background:AG}}>场景展示</button>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {items.length > 0 && (
        <div className="flex-shrink-0 border-t border-slate-200 bg-white/95 px-5 pb-5 pt-3 backdrop-blur-xl">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-[12px] font-bold text-slate-500">共 {totalQuantity} 件 · {items.length} 个规格</span>
            <span className="text-[16px] font-extrabold text-slate-950">¥{totalPrice.toLocaleString("zh-CN")}</span>
          </div>
          <div className="grid grid-cols-[1fr_1.2fr] gap-2">
            <button onClick={onScene} className="h-12 rounded-[17px] border border-slate-200 bg-white text-[13px] font-extrabold text-slate-700">生成场景展示</button>
            <button onClick={() => onCheckout(items)} disabled={hasBlockingIssue} className="h-12 rounded-[17px] text-[13px] font-extrabold text-white shadow-[0_12px_24px_rgba(14,165,233,0.18)] disabled:cursor-not-allowed disabled:bg-slate-300 disabled:shadow-none" style={{background:hasBlockingIssue ? undefined : AG}}>{hasBlockingIssue ? "请先处理异常规格" : "去结算"}</button>
          </div>
        </div>
      )}
    </div>
  );
}

export function AsyncPageFallback({ label = "正在载入页面" }: { label?: string }) {
  return (
    <div className="flex h-full items-center justify-center bg-[#F7F8FB]">
      <div className="flex items-center gap-2 rounded-full bg-white px-4 py-2.5 text-[12px] font-extrabold text-slate-500 shadow-sm ring-1 ring-slate-100">
        <RefreshCw size={14} className="animate-spin text-teal-500" /> {label}
      </div>
    </div>
  );
}

export function ResourceMarketplacePage({ products, catalogLoading, merchantStore, canReviewStores, onStoreChanged, onRefreshCatalog, onDetail, onNavigate, onCustomize, onCheckout, savedIds, onToggleSave, cartIds, cartItems, onAddToCart, onRemoveFromCart, onQuantityChange }: { products: ProductItem[]; catalogLoading: boolean; merchantStore: MerchantStore | null; canReviewStores: boolean; onStoreChanged: () => Promise<void>; onRefreshCatalog: () => Promise<void>; onDetail: (item: ProductItem) => void; onNavigate: (t: MainTab) => void; onCustomize: (item: ProductItem) => void; onCheckout: (items: ProductItem[]) => void; savedIds: Set<number>; onToggleSave: (id: number) => void; cartIds: number[]; cartItems: ProductItem[]; onAddToCart: (item: ProductItem) => void; onRemoveFromCart: (item: ProductItem) => void; onQuantityChange: (item: ProductItem, quantity: number) => void }) {
  const [primaryFilter, setPrimaryFilter] = useState<MarketPrimaryFilter>("全部");
  const [category, setCategory] = useState<MarketDiscoveryCategory>("全部");
  const [search, setSearch] = useState("");
  const [followedStores, setFollowedStores] = useState<Set<number>>(new Set());
  const [storeOpen, setStoreOpen] = useState<(typeof MARKET_STORES)[number] | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [managerOpen, setManagerOpen] = useState(false);
  const [merchantOrdersOpen, setMerchantOrdersOpen] = useState(false);
  const [applicationOpen, setApplicationOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [productReviewOpen, setProductReviewOpen] = useState(false);
  const [orderManagementOpen, setOrderManagementOpen] = useState(false);
  const marketProducts = products;

  const toggleStore = (id: number) => setFollowedStores(s => {
    const next = new Set(s);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const addToCart = onAddToCart;
  const removeFromCart = onRemoveFromCart;

  const featuredProducts = [...marketProducts]
    .filter(product => getMarketMeta(product).resource === "支持定制")
    .sort((a, b) => toMarketTemplateCardData(b).creationCount - toMarketTemplateCardData(a).creationCount)
    .slice(0, 5);

  const filteredProducts = marketProducts.filter(p => {
    const meta = getMarketMeta(p);
    const q = search.trim().toLowerCase();
    const matchesPrimary = primaryFilter === "全部"
      || (primaryFilter === "可定制" && meta.resource === "支持定制")
      || (primaryFilter === "热门创作" && Math.max(meta.customCount, p.remixes) >= 120)
      || (primaryFilter === "新品" && meta.label === "新品")
      || (primaryFilter === "品牌模板" && meta.sourceType === "品牌");
    const matchesCategory = category === "全部"
      || meta.category === category
      || (category === "服装" && meta.category === "服装配饰");
    const matchesSearch = !q || [p.title, p.type, p.material, p.creator, meta.source, meta.label, meta.resource, meta.category].some(value => String(value).toLowerCase().includes(q));
    return matchesPrimary && matchesCategory && matchesSearch;
  }).sort((a, b) => {
    const aMeta = getMarketMeta(a);
    const bMeta = getMarketMeta(b);
    return Math.max(bMeta.customCount, b.remixes) - Math.max(aMeta.customCount, a.remixes)
      || b.rating - a.rating;
  });

  const hasActiveDiscoveryFilter = search.trim().length > 0 || primaryFilter !== "全部" || category !== "全部";
  const featuredProductIds = new Set(featuredProducts.map(product => product.id));
  const distinctHotProducts = hasActiveDiscoveryFilter
    ? filteredProducts
    : filteredProducts.filter(product => !featuredProductIds.has(product.id));
  const visibleProducts = distinctHotProducts.length > 0 ? distinctHotProducts : filteredProducts;

  const resetFilters = () => {
    setPrimaryFilter("全部");
    setCategory("全部");
    setSearch("");
  };

  if (cartOpen) {
    return (
      <MarketCartPage
        items={cartItems}
        onBack={() => setCartOpen(false)}
        onDetail={onDetail}
        onCustomize={onCustomize}
        onCheckout={onCheckout}
        onScene={() => onNavigate("studio")}
        onRemove={removeFromCart}
        onQuantityChange={onQuantityChange}
      />
    );
  }

  if (managerOpen && merchantStore) return <Suspense fallback={<AsyncPageFallback label="正在载入商品管理" />}><StoreProductManagerPage store={merchantStore} onBack={() => setManagerOpen(false)} onChanged={onRefreshCatalog} /></Suspense>;

  if (merchantOrdersOpen && merchantStore) return <Suspense fallback={<AsyncPageFallback label="正在载入店铺订单" />}><MerchantOrderManagementPage store={merchantStore} onBack={() => setMerchantOrdersOpen(false)} /></Suspense>;

  if (applicationOpen) return <Suspense fallback={<AsyncPageFallback label="正在载入店铺申请" />}><StoreApplicationPage onBack={() => setApplicationOpen(false)} onStoreChanged={onStoreChanged} /></Suspense>;

  if (reviewOpen && canReviewStores) return <Suspense fallback={<AsyncPageFallback label="正在载入店铺审核" />}><PlatformStoreReviewPage onBack={() => setReviewOpen(false)} /></Suspense>;

  if (productReviewOpen && canReviewStores) return <Suspense fallback={<AsyncPageFallback label="正在载入商品审核" />}><PlatformProductReviewPage onBack={() => setProductReviewOpen(false)} onChanged={onRefreshCatalog} /></Suspense>;

  if (orderManagementOpen && canReviewStores) return <Suspense fallback={<AsyncPageFallback label="正在载入订单管理" />}><PlatformOrderManagementPage onBack={() => setOrderManagementOpen(false)} /></Suspense>;

  if (storeOpen) {
    return (
      <MarketStorePage
        store={storeOpen}
        products={marketProducts}
        onBack={() => setStoreOpen(null)}
        onDetail={onDetail}
        onCustomize={onCustomize}
        onCheckout={onCheckout}
        savedIds={savedIds}
        onToggleSave={onToggleSave}
        onAddToCart={addToCart}
        cartIds={cartIds}
        followed={followedStores.has(storeOpen.id)}
        onToggleFollow={() => toggleStore(storeOpen.id)}
      />
    );
  }

  return (
    <div className="premium-market h-full overflow-y-auto bg-[#F7F8FB] scrollbar-hide">
      <div className="sticky top-0 z-20 border-b border-slate-200/70 bg-[#F7F8FB]/96 px-5 pb-2 pt-9 backdrop-blur-2xl">
        <div className="mb-2 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-[22px] font-extrabold leading-tight tracking-[-0.02em] text-slate-950">{IDO_BRAND.name} 市场</h1>
            <p className="mt-0.5 text-[9px] font-bold tracking-[0.08em] text-slate-400">{IDO_BRAND_SIGNATURE}</p>
          </div>
          <div className="flex flex-shrink-0 items-center gap-1.5">
            {merchantStore && (
              <button
                onClick={() => setManagerOpen(true)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-slate-700 shadow-sm ring-1 ring-slate-200 transition-colors hover:bg-slate-50"
                aria-label="店铺商品管理"
                title={`${merchantStore.name} 商品管理`}
              >
                <Package size={15} strokeWidth={1.9} />
              </button>
            )}
            {merchantStore && (
              <button
                onClick={() => setMerchantOrdersOpen(true)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-indigo-50 text-indigo-700 shadow-sm ring-1 ring-indigo-100 transition-colors hover:bg-indigo-100"
                aria-label="店铺订单管理"
                title={`${merchantStore.name} 订单管理`}
              >
                <ClipboardList size={15} strokeWidth={1.9} />
              </button>
            )}
            {!merchantStore && (
              <button
                onClick={() => setApplicationOpen(true)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-slate-700 shadow-sm ring-1 ring-slate-200 transition-colors hover:bg-slate-50"
                aria-label="申请开通店铺"
                title="申请开通店铺"
              >
                <Store size={15} strokeWidth={1.9} />
              </button>
            )}
            {canReviewStores && (
              <button
                onClick={() => setReviewOpen(true)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-indigo-50 text-indigo-600 shadow-sm ring-1 ring-indigo-100 transition-colors hover:bg-indigo-100"
                aria-label="平台店铺审核"
                title="平台店铺审核"
              >
                <ShieldCheck size={15} strokeWidth={1.9} />
              </button>
            )}
            {canReviewStores && (
              <button
                onClick={() => setOrderManagementOpen(true)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-cyan-50 text-cyan-700 shadow-sm ring-1 ring-cyan-100 transition-colors hover:bg-cyan-100"
                aria-label="平台订单管理"
                title="平台订单管理"
              >
                <Truck size={15} strokeWidth={1.9} />
              </button>
            )}
            {canReviewStores && (
              <button
                onClick={() => setProductReviewOpen(true)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-50 text-emerald-700 shadow-sm ring-1 ring-emerald-100 transition-colors hover:bg-emerald-100"
                aria-label="平台商品审核"
                title="平台商品审核"
              >
                <PackageCheck size={15} strokeWidth={1.9} />
              </button>
            )}
            <button
              onClick={() => setCartOpen(true)}
              className="relative flex h-9 w-9 items-center justify-center rounded-full bg-white text-slate-700 shadow-sm ring-1 ring-slate-200"
              aria-label="购物车"
            >
              <ShoppingCart size={15} strokeWidth={1.9} />
              {cartItems.length > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#14B8A6] px-1 text-[9px] font-extrabold text-white ring-2 ring-[#F7F8FB]">{cartItems.reduce((sum, item) => sum + (item.quantity ?? 1), 0)}</span>}
            </button>
          </div>
        </div>

        <div className="flex h-10 items-center gap-2 rounded-[14px] bg-white px-3.5 shadow-sm ring-1 ring-slate-200">
          <Search size={15} className="flex-shrink-0 text-slate-400" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="搜索产品模板、风格或品牌"
            className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-slate-400"
          />
          {search && <button onClick={() => setSearch("")} className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-slate-400" aria-label="清空搜索"><X size={12} /></button>}
        </div>
      </div>

      <div className="px-5 pb-10 pt-2.5">
        {!hasActiveDiscoveryFilter && featuredProducts.length > 0 && (
          <section className="mb-3">
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Sparkles size={14} className="text-slate-900" />
                <h2 className="text-[16px] font-extrabold text-slate-950">精选创作模板</h2>
              </div>
              <span className="rounded-full bg-white px-2 py-1 text-[9px] font-bold text-slate-400 ring-1 ring-slate-100">每日精选</span>
            </div>
            <div className="-mx-5 flex gap-2.5 overflow-x-auto px-5 pb-1 scrollbar-hide">
              {featuredProducts.map(product => (
                <FeaturedMarketTemplateCard
                  key={`featured-${product.id}`}
                  template={toMarketTemplateCardData(product)}
                  saved={savedIds.has(product.id)}
                  onToggleSave={() => onToggleSave(product.id)}
                  onDetail={() => onDetail(product)}
                  onCustomize={() => onCustomize(product)}
                  onBuy={() => product.variants?.length ? onDetail(product) : onCheckout([product])}
                />
              ))}
            </div>
          </section>
        )}

        <section className="mb-3 rounded-[18px] bg-white p-2.5 shadow-[0_7px_20px_rgba(15,23,42,0.05)] ring-1 ring-black/[0.055]">
          <div className="mb-1.5 flex items-center justify-between">
            <h2 className="text-[14px] font-extrabold text-slate-950">产品分类</h2>
            {hasActiveDiscoveryFilter && <button onClick={resetFilters} className="text-[10px] font-bold text-slate-400">清除筛选</button>}
          </div>
          <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 scrollbar-hide">
            {MARKET_PRIMARY_FILTERS.map(item => (
              <button
                key={item}
                onClick={() => setPrimaryFilter(item)}
                aria-pressed={primaryFilter === item}
                className={`h-8 flex-shrink-0 rounded-full px-3 text-[11px] font-extrabold transition-all ${primaryFilter === item ? "bg-slate-950 text-white" : "bg-slate-100 text-slate-500"}`}
              >
                {item}
              </button>
            ))}
          </div>
          <div className="-mx-1 mt-1.5 flex gap-1 overflow-x-auto px-1 scrollbar-hide">
            {MARKET_DISCOVERY_CATEGORIES.map(item => (
              <button
                key={item}
                onClick={() => setCategory(item)}
                aria-pressed={category === item}
                className={`h-7 flex-shrink-0 rounded-full px-2.5 text-[10px] font-bold transition-all ${category === item ? "bg-slate-200 text-slate-950 ring-1 ring-slate-300" : "text-slate-400"}`}
              >
                {item}
              </button>
            ))}
          </div>
        </section>

        {!hasActiveDiscoveryFilter && (
          <section className="mb-3">
            <div className="mb-2 flex items-center justify-between gap-3">
              <div className="flex items-center gap-1.5">
                <ShieldCheck size={14} className="text-indigo-600" />
                <h2 className="text-[16px] font-extrabold text-slate-950">IP 市场</h2>
              </div>
              <span className="text-[9px] font-bold text-slate-400">官方授权 · 店铺绑定</span>
            </div>
            <div className="-mx-5 flex gap-2.5 overflow-x-auto px-5 pb-1 scrollbar-hide">
              {MARKET_IPS.map(ip => {
                const authorizedStores = ip.storeIds
                  .map(storeId => MARKET_STORES.find(store => store.id === storeId))
                  .filter((store): store is (typeof MARKET_STORES)[number] => Boolean(store));

                return (
                  <article
                    key={ip.id}
                    className="w-[270px] flex-shrink-0 overflow-hidden rounded-[20px] p-3 shadow-[0_8px_24px_rgba(15,23,42,0.06)] ring-1 ring-black/[0.055]"
                    style={{ background:ip.tint }}
                  >
                    <div className="flex items-start gap-2.5">
                      <div
                        className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-[16px] text-[13px] font-black text-white shadow-sm"
                        style={{ background:ip.accent }}
                        aria-hidden="true"
                      >
                        {ip.mark}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <h3 className="truncate text-[13px] font-extrabold text-slate-950">{ip.name}</h3>
                          <span className="flex-shrink-0 rounded-full bg-white/80 px-1.5 py-0.5 text-[8px] font-extrabold text-indigo-600 ring-1 ring-indigo-100">已授权</span>
                        </div>
                        <p className="mt-1 text-[10px] font-semibold text-slate-500">{ip.theme}</p>
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {ip.categories.map(categoryName => (
                            <span key={categoryName} className="rounded-full bg-white/70 px-1.5 py-0.5 text-[8px] font-bold text-slate-500">
                              {categoryName}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="mt-2.5 border-t border-white/80 pt-2">
                      <div className="mb-1.5 flex items-center justify-between">
                        <span className="text-[9px] font-extrabold text-slate-600">授权店铺</span>
                        <span className="text-[8px] font-bold text-slate-400">{authorizedStores.length} 家可创作</span>
                      </div>
                      <div className="flex gap-1.5 overflow-x-auto scrollbar-hide">
                        {authorizedStores.map(store => (
                          <button
                            key={store.id}
                            onClick={() => setStoreOpen(store)}
                            className="flex h-7 max-w-[128px] items-center gap-1.5 rounded-full bg-white/88 pl-1 pr-2 text-left shadow-sm ring-1 ring-black/[0.04]"
                            aria-label={`进入 ${store.name}，查看 ${ip.name} 授权产品`}
                          >
                            <img src={store.logo} alt="" className="h-5 w-5 flex-shrink-0 rounded-full object-cover" />
                            <span className="truncate text-[8px] font-extrabold text-slate-700">{store.name}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        <section>
          <div className="mb-2 flex items-end justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-extrabold text-slate-950">{hasActiveDiscoveryFilter ? "筛选结果" : "热门产品模板"}</h2>
              {catalogLoading && <p className="mt-0.5 text-[10px] font-bold text-slate-400">正在同步模板库</p>}
            </div>
            <span className="flex-shrink-0 text-[10px] font-semibold text-slate-400">{visibleProducts.length} 个创作起点</span>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {visibleProducts.map(product => (
              <MarketTemplateCard
                key={product.id}
                template={toMarketTemplateCardData(product)}
                saved={savedIds.has(product.id)}
                onToggleSave={() => onToggleSave(product.id)}
                onDetail={() => onDetail(product)}
                onCustomize={() => onCustomize(product)}
                onBuy={() => product.variants?.length ? onDetail(product) : onCheckout([product])}
              />
            ))}
          </div>

          {visibleProducts.length === 0 && (
            <div className="flex h-44 flex-col items-center justify-center rounded-[24px] bg-white text-center shadow-sm ring-1 ring-slate-100">
              <Search size={26} className="mb-2 text-slate-300" />
              <p className="text-[14px] font-extrabold text-slate-800">暂时没有匹配的产品模板</p>
              <p className="mt-1 text-[11px] text-slate-500">换个关键词或创作分类试试</p>
              <button onClick={resetFilters} className="mt-3 h-8 rounded-full bg-slate-950 px-4 text-[10px] font-extrabold text-white">查看全部模板</button>
            </div>
          )}
        </section>

        <section className="mt-4">
          <div className="mb-2">
            <h2 className="text-[16px] font-extrabold text-slate-950">品牌与设计师</h2>
            <p className="mt-0.5 text-[10px] font-semibold text-slate-400">从认证店铺发现更多创作模板</p>
          </div>
          <div className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1 scrollbar-hide">
            {MARKET_STORES.map(store => (
              <article key={store.id} className="w-[208px] flex-shrink-0 rounded-[18px] bg-white p-2.5 shadow-[0_7px_20px_rgba(15,23,42,0.05)] ring-1 ring-black/[0.055]">
                <button onClick={() => setStoreOpen(store)} className="flex w-full items-center gap-2.5 text-left" aria-label={`进入店铺：${store.name}`}>
                  <div className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-[14px] p-1" style={{background:store.tint}}>
                    <img src={store.logo} alt={store.name} className="h-9 w-9 rounded-[11px] object-cover" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-[12px] font-extrabold text-slate-950">{store.name}</h3>
                    <p className="mt-1 text-[9px] font-bold text-slate-400">认证店铺 · 浏览模板</p>
                  </div>
                  <ChevronRight size={14} className="flex-shrink-0 text-slate-300" />
                </button>
              </article>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
