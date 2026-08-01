import { useState } from "react";
import {
  Search,
  Sparkles,
  Heart,
  ShoppingCart,
  ChevronRight,
  ChevronLeft,
  X,
  ShieldCheck,
  Store,
} from "lucide-react";
import type { MerchantStore } from "../services/api";
import { CartQuantityControl } from "../components/CartQuantityControl";
import { OptimizedImage } from "../components/OptimizedImage";
import {
  FeaturedMarketTemplateCard,
  MarketTemplateCard,
  type MarketTemplateCardData,
} from "../components/MarketTemplateCard";
import {
  PRODUCTS,
  fallbackImageForType,
  type ProductItem,
} from "../domain/catalog";
import { getMarketMeta } from "../domain/marketplaceMeta";
import { useMarketExperience } from "../hooks/useMarketExperience";
import type { MarketExperienceItem } from "../services/api";
import type { MainTab } from "../navigation/routes";
import { ACTION_GRADIENT as AG } from "../styles/tokens";
import { IDO_BRAND, IDO_BRAND_SIGNATURE } from "../brand";

type MarketPrimaryFilter = "全部" | "可定制" | "热门创作" | "新品" | "品牌模板";
type MarketDiscoveryCategory = "全部" | "戒指" | "项链" | "耳饰" | "服装" | "鞋履" | "潮玩" | "家居";
type MarketStoreType = "品牌" | "创作者" | "商家";

const DEFAULT_MARKET_PRIMARY_FILTERS: MarketPrimaryFilter[] = ["全部", "可定制", "热门创作", "新品", "品牌模板"];
const DEFAULT_MARKET_DISCOVERY_CATEGORIES: MarketDiscoveryCategory[] = ["全部", "戒指", "项链", "耳饰", "服装", "鞋履", "潮玩", "家居"];
const MARKET_PRODUCT_PAGE_SIZE = 16;
type MarketStoreView = { id:string;storeId:string | null;name:string;type:MarketStoreType;desc:string;logo:string;tint:string;products:string };
type MarketTopicView = { id:string;name:string;mark:string;theme:string;categories:string[];storeIds:string[];tint:string;accent:string };

function payloadText(item:MarketExperienceItem,key:string,fallback:string) {
  const value=item.payload[key];
  return typeof value === "string" && value.trim() ? value : fallback;
}

function toMarketStore(item:MarketExperienceItem):MarketStoreView {
  const rawType=payloadText(item,"type","商家");
  return {
    id:item.item_key,storeId:item.store_id,name:item.title,
    type:rawType === "品牌" || rawType === "创作者" ? rawType : "商家",
    desc:item.subtitle,logo:item.asset_url || "/brand/ido-app-icon.svg",
    tint:payloadText(item,"tint","#EEF2FF"),products:payloadText(item,"product_label","认证店铺"),
  };
}

function toMarketTopic(item:MarketExperienceItem):MarketTopicView {
  return {
    id:item.item_key,name:item.title,mark:payloadText(item,"mark",item.title.slice(0,2).toUpperCase()),
    theme:item.subtitle,categories:Array.isArray(item.payload.categories) ? item.payload.categories.map(String).slice(0,8) : [],
    storeIds:Array.isArray(item.payload.store_ids) ? item.payload.store_ids.map(String).slice(0,12) : [],
    tint:payloadText(item,"tint","linear-gradient(145deg,#EEF4FF 0%,#F7F4FF 100%)"),
    accent:payloadText(item,"accent","#4F6FD8"),
  };
}

function toMarketTemplateCardData(product: ProductItem): MarketTemplateCardData {
  const meta = getMarketMeta(product);
  return {
    id:product.id,
    image:product.img,
    fallbackImage:fallbackImageForType(product.type),
    title:product.title,
    price:product.price,
    category:meta.category,
    material:product.material,
    source:meta.source,
    creationCount:Math.max(meta.customCount, product.remixes),
    customizable:meta.resource === "支持定制",
  };
}

function StoreTypePill({ type }: { type: MarketStoreType }) {
  void type;
  return <span className="rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-extrabold text-slate-700">店铺</span>;
}

function MarketStorePage({ store, products, onBack, onDetail, onCustomize, onCheckout, savedIds, onToggleSave, onAddToCart, cartIds, followed, onToggleFollow }: { store: MarketStoreView; products: ProductItem[]; onBack: () => void; onDetail: (item: ProductItem) => void; onCustomize: (item: ProductItem) => void; onCheckout: (items: ProductItem[]) => void; savedIds: Set<number>; onToggleSave: (id: number) => void; onAddToCart: (item: ProductItem) => void; cartIds: number[]; followed: boolean; onToggleFollow: () => void }) {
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
            <OptimizedImage priority src={heroProduct.img} fallbackSrc={fallbackImageForType(heroProduct.type)} alt={heroProduct.title} width={374} height={178} className="h-full w-full object-cover" />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/72 via-slate-950/12 to-transparent" />
            <div className="absolute left-4 top-4 flex items-center gap-3">
              <div className="flex h-14 w-14 items-center justify-center rounded-[20px] bg-white/90 p-1 shadow-sm backdrop-blur">
                <OptimizedImage src={store.logo} alt={store.name} width={56} height={56} className="h-full w-full rounded-[16px] object-cover" />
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
    <article className="deferred-render-card overflow-hidden rounded-[20px] bg-white shadow-sm ring-1 ring-slate-100">
      <div className="relative h-[205px]">
        <button onClick={onDetail} className="block h-full w-full text-left">
          <OptimizedImage src={p.img} fallbackSrc={fallbackImageForType(p.type)} alt={p.title} width={190} height={205} className="h-full w-full object-cover" />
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
                <article key={item.cartLineId ?? item.id} className="deferred-render-card rounded-[24px] bg-white p-3 shadow-[0_12px_32px_rgba(15,23,42,0.08)] ring-1 ring-slate-100">
                  <div className="flex gap-3">
                    <button onClick={() => onDetail(item)} className="relative h-[104px] w-[104px] flex-shrink-0 overflow-hidden rounded-[20px] bg-slate-100 text-left">
                      <OptimizedImage src={item.img} fallbackSrc={fallbackImageForType(item.type)} alt={item.title} width={104} height={104} className="h-full w-full object-cover" />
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

export function ResourceMarketplacePage({ products, catalogLoading, merchantStore, canReviewStores, onOpenMerchantWorkbench, onOpenPlatformAdmin = () => undefined, onRefreshCatalog, onDetail, onNavigate, onCustomize, onCheckout, savedIds, onToggleSave, cartIds, cartItems, onAddToCart, onRemoveFromCart, onQuantityChange }: { products: ProductItem[]; catalogLoading: boolean; merchantStore: MerchantStore | null; canReviewStores: boolean; onOpenMerchantWorkbench: () => void; onOpenPlatformAdmin?: () => void; onRefreshCatalog: () => Promise<void>; onDetail: (item: ProductItem) => void; onNavigate: (t: MainTab) => void; onCustomize: (item: ProductItem) => void; onCheckout: (items: ProductItem[]) => void; savedIds: Set<number>; onToggleSave: (id: number) => void; cartIds: number[]; cartItems: ProductItem[]; onAddToCart: (item: ProductItem) => void; onRemoveFromCart: (item: ProductItem) => void; onQuantityChange: (item: ProductItem, quantity: number) => void }) {
  void onRefreshCatalog;
  const { experience,loading:experienceLoading,error:experienceError,reload:reloadExperience }=useMarketExperience();
  const [primaryFilter, setPrimaryFilter] = useState<MarketPrimaryFilter>("全部");
  const [category, setCategory] = useState<MarketDiscoveryCategory>("全部");
  const [search, setSearch] = useState("");
  const [followedStores, setFollowedStores] = useState<Set<string>>(new Set());
  const [storeOpen, setStoreOpen] = useState<MarketStoreView | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [visibleProductLimit, setVisibleProductLimit] = useState(MARKET_PRODUCT_PAGE_SIZE);
  const marketProducts = products;
  const experienceItems=experience?.items || [];
  const marketStores=experienceItems.filter(item=>item.item_type === "store").map(toMarketStore);
  const marketTopics=experienceItems.filter(item=>item.item_type === "topic").map(toMarketTopic);
  const discoverySection=experienceItems.find(item=>item.item_type === "section" && item.item_key === "discovery-controls");
  const configuredPrimaryFilters=Array.isArray(discoverySection?.payload.primary_filters)
    ? discoverySection.payload.primary_filters.filter((value):value is MarketPrimaryFilter=>typeof value === "string" && DEFAULT_MARKET_PRIMARY_FILTERS.includes(value as MarketPrimaryFilter))
    : [];
  const configuredCategories=Array.isArray(discoverySection?.payload.categories)
    ? discoverySection.payload.categories.filter((value):value is MarketDiscoveryCategory=>typeof value === "string" && DEFAULT_MARKET_DISCOVERY_CATEGORIES.includes(value as MarketDiscoveryCategory))
    : [];
  const marketPrimaryFilters=configuredPrimaryFilters.length ? configuredPrimaryFilters : DEFAULT_MARKET_PRIMARY_FILTERS;
  const marketDiscoveryCategories=configuredCategories.length ? configuredCategories : DEFAULT_MARKET_DISCOVERY_CATEGORIES;

  const toggleStore = (id: string) => setFollowedStores(s => {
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
  const renderedProducts = visibleProducts.slice(0, visibleProductLimit);
  const remainingProductCount = Math.max(0, visibleProducts.length - renderedProducts.length);

  const resetFilters = () => {
    setPrimaryFilter("全部");
    setCategory("全部");
    setSearch("");
    setVisibleProductLimit(MARKET_PRODUCT_PAGE_SIZE);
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
            <button
              onClick={onOpenMerchantWorkbench}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-slate-700 shadow-sm ring-1 ring-slate-200 transition-colors hover:bg-slate-50"
              aria-label="商家工作台"
              title={merchantStore ? `${merchantStore.name} 商家工作台` : "进入商家工作台"}
            >
              <Store size={15} strokeWidth={1.9} />
            </button>
            {canReviewStores && (
              <button
                onClick={onOpenPlatformAdmin}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-indigo-50 text-indigo-600 shadow-sm ring-1 ring-indigo-100 transition-colors hover:bg-indigo-100"
                aria-label="平台管理中心"
                title="平台管理中心"
              >
                <ShieldCheck size={15} strokeWidth={1.9} />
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
          onChange={e => {
            setSearch(e.target.value);
            setVisibleProductLimit(MARKET_PRODUCT_PAGE_SIZE);
          }}
            placeholder="搜索产品模板、风格或品牌"
            className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-slate-400"
          />
          {search && <button onClick={() => { setSearch(""); setVisibleProductLimit(MARKET_PRODUCT_PAGE_SIZE); }} className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-slate-400" aria-label="清空搜索"><X size={12} /></button>}
        </div>
      </div>

      <div className="px-5 pb-10 pt-2.5">
        {experienceError && (
          <div role="alert" className="mb-3 flex items-center justify-between gap-3 rounded-[16px] bg-amber-50 px-3 py-2.5 text-[10px] font-bold text-amber-800 ring-1 ring-amber-100">
            <span>{experienceError}</span><button onClick={reloadExperience} className="flex-shrink-0 rounded-full bg-white px-2.5 py-1.5 text-[9px] font-extrabold ring-1 ring-amber-200">重试</button>
          </div>
        )}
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
            {marketPrimaryFilters.map(item => (
              <button
                key={item}
                onClick={() => { setPrimaryFilter(item); setVisibleProductLimit(MARKET_PRODUCT_PAGE_SIZE); }}
                aria-pressed={primaryFilter === item}
                className={`h-8 flex-shrink-0 rounded-full px-3 text-[11px] font-extrabold transition-all ${primaryFilter === item ? "bg-slate-950 text-white" : "bg-slate-100 text-slate-500"}`}
              >
                {item}
              </button>
            ))}
          </div>
          <div className="-mx-1 mt-1.5 flex gap-1 overflow-x-auto px-1 scrollbar-hide">
            {marketDiscoveryCategories.map(item => (
              <button
                key={item}
                onClick={() => { setCategory(item); setVisibleProductLimit(MARKET_PRODUCT_PAGE_SIZE); }}
                aria-pressed={category === item}
                className={`h-7 flex-shrink-0 rounded-full px-2.5 text-[10px] font-bold transition-all ${category === item ? "bg-slate-200 text-slate-950 ring-1 ring-slate-300" : "text-slate-400"}`}
              >
                {item}
              </button>
            ))}
          </div>
        </section>

        {!hasActiveDiscoveryFilter && marketTopics.length > 0 && (
          <section className="mb-3">
            <div className="mb-2 flex items-center justify-between gap-3">
              <div className="flex items-center gap-1.5">
                <ShieldCheck size={14} className="text-indigo-600" />
                <h2 className="text-[16px] font-extrabold text-slate-950">IP 市场</h2>
              </div>
              <span className="text-[9px] font-bold text-slate-400">官方授权 · 店铺绑定</span>
            </div>
            <div className="-mx-5 flex gap-2.5 overflow-x-auto px-5 pb-1 scrollbar-hide">
              {marketTopics.map(ip => {
                const authorizedStores = ip.storeIds
                  .map(storeId => marketStores.find(store => store.id === storeId || store.storeId === storeId))
                  .filter((store): store is MarketStoreView => Boolean(store));

                return (
                  <article
                    key={ip.id}
                    className="deferred-render-card w-[270px] flex-shrink-0 overflow-hidden rounded-[20px] p-3 shadow-[0_8px_24px_rgba(15,23,42,0.06)] ring-1 ring-black/[0.055]"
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
                            <OptimizedImage src={store.logo} alt="" width={20} height={20} className="h-5 w-5 flex-shrink-0 rounded-full object-cover" />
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

          <div data-testid="market-product-grid" className="grid grid-cols-2 gap-2.5">
            {renderedProducts.map(product => (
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

          {remainingProductCount > 0 && (
            <button
              onClick={() => setVisibleProductLimit(limit => limit + MARKET_PRODUCT_PAGE_SIZE)}
              className="mt-3 flex h-11 w-full items-center justify-center rounded-[15px] bg-white text-[11px] font-extrabold text-slate-700 shadow-sm ring-1 ring-slate-200"
              aria-label={`加载更多模板，剩余 ${remainingProductCount} 个`}
            >
              加载更多模板 · 还有 {remainingProductCount} 个
            </button>
          )}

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
            {marketStores.map(store => (
              <article key={store.id} className="deferred-render-card w-[208px] flex-shrink-0 rounded-[18px] bg-white p-2.5 shadow-[0_7px_20px_rgba(15,23,42,0.05)] ring-1 ring-black/[0.055]">
                <button onClick={() => setStoreOpen(store)} className="flex w-full items-center gap-2.5 text-left" aria-label={`进入店铺：${store.name}`}>
                  <div className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-[14px] p-1" style={{background:store.tint}}>
                    <OptimizedImage src={store.logo} alt={store.name} width={36} height={36} className="h-9 w-9 rounded-[11px] object-cover" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-[12px] font-extrabold text-slate-950">{store.name}</h3>
                    <p className="mt-1 text-[9px] font-bold text-slate-400">认证店铺 · 浏览模板</p>
                  </div>
                  <ChevronRight size={14} className="flex-shrink-0 text-slate-300" />
                </button>
              </article>
            ))}
            {marketStores.length === 0 && (
              <div className="flex h-20 w-full items-center justify-center rounded-[18px] bg-white text-[10px] font-bold text-slate-400 ring-1 ring-slate-100">
                {experienceLoading ? "正在核验平台推荐店铺" : "当前没有符合资质的推荐店铺"}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
