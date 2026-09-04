import { lazy, Suspense, useState } from "react";
import { Search, Sparkles, Heart, ShoppingCart, ChevronRight, ChevronLeft, X, Package, PackageCheck, ShieldCheck, Truck, RefreshCw, Store, ClipboardList, Landmark, KeyRound } from "lucide-react";
import type { MerchantStore } from "../merchant/types";
import { productRequiresVariantSelection, type MarketDiscoveryCategory, type MarketStoreType, type ProductItem } from "../catalog/viewModel";
import { MARKET_IPS, MARKET_STORES } from "../../demo/fixtures/marketplace";
import { PRODUCTS } from "../../demo/fixtures/catalog";
import type { MainTab, MarketWorkspace } from "../../routes/routeTypes";
import { getMarketMeta, MARKET_DISCOVERY_CATEGORIES } from "./model";
import type { MarketIp, MarketStore } from "./types";
import { CartQuantityControl } from "../../components/CartQuantityControl";
import { FeaturedMarketTemplateCard, MarketTemplateCard, type MarketTemplateCardData } from "../../components/MarketTemplateCard";
import { presentationDemoEnabled } from "../../runtime/runtimeMode";
import { useMarketExperience } from "./useMarketExperience";
import { PublicReadEvidenceList } from "../../components/PublicReadEvidenceList";
import { PublicReadFailureDetails } from "../../components/PublicReadFailureDetails";
import { AsyncPageFallback } from "../../components/AsyncPageFallback";
import type { PublicReadEvidence,PublicReadFailure } from "../public-read/presentation";

const AG = "linear-gradient(135deg,#090909 0%,#242424 100%)";

const PlatformStoreReviewPage = lazy(() => import("../../components/PlatformStoreReviewPage").then(module => ({ default:module.PlatformStoreReviewPage })));

const PlatformProductReviewPage = lazy(() => import("../../components/PlatformProductReviewPage").then(module => ({ default:module.PlatformProductReviewPage })));

const PlatformOrderManagementPage = lazy(() => import("../../components/PlatformOrderManagementPage").then(module => ({ default:module.PlatformOrderManagementPage })));

const StoreApplicationPage = lazy(() => import("../../components/StoreApplicationPage").then(module => ({ default:module.StoreApplicationPage })));

const StoreProductManagerPage = lazy(() => import("../../components/StoreProductManagerPage").then(module => ({ default:module.StoreProductManagerPage })));

const MerchantOrderManagementPage = lazy(() => import("../../components/MerchantOrderManagementPage").then(module => ({ default:module.MerchantOrderManagementPage })));
const MerchantSettlementPage = lazy(() => import("../after-sales/MerchantSettlementPage").then(module => ({ default:module.MerchantSettlementPage })));
const PlatformAdminCenterPage = lazy(() => import("../admin/PlatformAdminCenterPage").then(module => ({ default:module.PlatformAdminCenterPage })));

type MarketPrimaryFilter = "全部" | "可定制" | "热门创作" | "新品" | "品牌模板";

const MARKET_PRIMARY_FILTERS: MarketPrimaryFilter[] = ["全部", "可定制", "热门创作", "新品", "品牌模板"];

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

function StoreTypePill({ type }: { type: MarketStoreType }) {
  void type;
  return <span className="rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-extrabold text-slate-700">店铺</span>;
}

function MarketStorePage({ store, products, onBack, onDetail, onCustomize, onCheckout, savedIds, onToggleSave, onAddToCart, cartIds, cartBusyLines, followed, onToggleFollow }: { store: MarketStore; products: ProductItem[]; onBack: () => void; onDetail: (item: ProductItem) => void; onCustomize: (item: ProductItem) => void; onCheckout: (items: ProductItem[]) => void; savedIds: Set<number>; onToggleSave: (id: number) => void; onAddToCart: (item: ProductItem) => void; cartIds: number[]; cartBusyLines:ReadonlySet<string>; followed: boolean; onToggleFollow: () => void }) {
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
              cartBusy={[...cartBusyLines].some(key=>key.startsWith(`${product.id}:`))}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function ResourceMarketProductCard({ p, onDetail, onCustomize, onCheckout, savedIds, onToggleSave, onAddToCart, inCart, cartBusy }: { p: ProductItem; onDetail: () => void; onCustomize: (item: ProductItem) => void; onCheckout: (items: ProductItem[]) => void; savedIds: Set<number>; onToggleSave: (id: number) => void; onAddToCart: (item: ProductItem) => void; inCart: boolean; cartBusy:boolean }) {
  const meta = getMarketMeta(p);
  const supportsCustomization = meta.resource === "支持定制";
  const requiresVariantSelection = productRequiresVariantSelection(p);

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
            onClick={() => requiresVariantSelection ? onDetail() : onAddToCart(p)}
            disabled={cartBusy||inCart}
            aria-busy={cartBusy}
            className={`flex h-11 items-center justify-center rounded-[12px] border transition-all disabled:cursor-not-allowed disabled:opacity-60 ${
              inCart ? "border-teal-200 bg-teal-50 text-teal-600" : "border-slate-200 bg-white text-slate-600"
            }`}
            aria-label={`${requiresVariantSelection ? "选择规格" : inCart ? "已加入购物车" : "加入购物车"}：${p.title}`}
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

function MarketCartPage({ items, busyLines, onBack, onDetail, onCustomize, onCheckout, onScene, onRemove, onQuantityChange }: { items: ProductItem[]; busyLines:ReadonlySet<string>; onBack: () => void; onDetail: (item: ProductItem) => void; onCustomize: (item: ProductItem) => void; onCheckout: (items: ProductItem[]) => void; onScene: () => void; onRemove: (item: ProductItem) => void; onQuantityChange: (item: ProductItem, quantity: number) => void }) {
  const totalQuantity = items.reduce((sum, item) => sum + (item.quantity ?? 1), 0);
  const totalPrice = items.reduce((sum, item) => sum + (Number(item.price.replace(/[^\d.]/g, "")) || 0) * (item.quantity ?? 1), 0);
  const hasBlockingIssue = items.some(item => item.cartIssue);
  const hasBusyLine=busyLines.size>0;
  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#F7F8FB]">
      <div className="flex-shrink-0 border-b border-slate-200/70 bg-[#F7F8FB]/96 px-5 pb-3 pt-11 backdrop-blur-2xl">
        <div className="mb-3 flex items-center justify-between gap-3">
          <button
            onClick={onBack}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-slate-700 shadow-sm ring-1 ring-slate-200"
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
              const lineBusy=busyLines.has(item.cartLineId??`${item.id}:base`);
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
                          disabled={lineBusy}
                          aria-busy={lineBusy}
                          className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-400 disabled:cursor-not-allowed disabled:opacity-50"
                          aria-label={lineBusy?`正在确认购物车状态：${item.title}`:`移出购物车：${item.title}`}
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
                            disabled={lineBusy}
                            onChange={next => onQuantityChange(item, next)}
                          />
                        )}
                        <div className="text-right">
                          <span className="text-[17px] font-extrabold text-slate-950">¥{(unitPrice * quantity).toLocaleString("zh-CN")}</span>
                          {quantity > 1 && <p className="text-[9px] font-bold text-slate-400">单价 {item.price}</p>}
                        </div>
                      </div>
                      <div className={`mt-3 grid gap-2 ${supportsCustomization ? "grid-cols-3" : "grid-cols-2"}`}>
                        <button onClick={() => onCheckout([item])} disabled={Boolean(item.cartIssue)||lineBusy} className="h-11 rounded-[13px] bg-slate-100 text-[11px] font-extrabold text-slate-700 disabled:cursor-not-allowed disabled:text-slate-300">购买</button>
                        {supportsCustomization && <button onClick={() => onCustomize(item)} className="h-11 rounded-[13px] border border-slate-200 bg-white text-[11px] font-extrabold text-slate-700">定制同款</button>}
                        <button onClick={onScene} className="h-11 rounded-[13px] text-[11px] font-extrabold text-white" style={{background:AG}}>场景展示</button>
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
            <button onClick={() => onCheckout(items)} disabled={hasBlockingIssue||hasBusyLine} className="h-12 rounded-[17px] text-[13px] font-extrabold text-white shadow-[0_12px_24px_rgba(14,165,233,0.18)] disabled:cursor-not-allowed disabled:bg-slate-300 disabled:shadow-none" style={{background:hasBlockingIssue||hasBusyLine?undefined:AG}}>{hasBlockingIssue?"请先处理异常规格":hasBusyLine?"正在确认购物车":"去结算"}</button>
          </div>
        </div>
      )}
    </div>
  );
}

type ResourceMarketplacePageProps={
  workspace:MarketWorkspace;products:ProductItem[];catalogLoading:boolean;catalogError:string;
  catalogFailure:PublicReadFailure|null;catalogNextCursor:string|null;catalogPageBusy:boolean;
  catalogPageFailure:PublicReadFailure|null;catalogEvidence:readonly PublicReadEvidence<"none","public-product-page">[];
  catalogCapped:boolean;merchantStore:MerchantStore|null;canReviewStores:boolean;
  onWorkspaceNavigate:(workspace:MarketWorkspace)=>void;onStoreChanged:()=>Promise<void>;
  onRefreshCatalog:()=>Promise<void>;onLoadMoreCatalog:()=>Promise<boolean>;
  onDetail:(item:ProductItem)=>void;onNavigate:(tab:MainTab)=>void;onCustomize:(item:ProductItem)=>void;
  onCheckout:(items:ProductItem[])=>void;savedIds:Set<number>;onToggleSave:(id:number)=>void;
  cartIds:number[];cartItems:ProductItem[];cartBusyLines:ReadonlySet<string>;onAddToCart:(item:ProductItem)=>void;
  onRemoveFromCart:(item:ProductItem)=>void;onQuantityChange:(item:ProductItem,quantity:number)=>void;
};

export function ResourceMarketplacePage({
  workspace,products,catalogLoading,catalogError,catalogFailure,catalogNextCursor,catalogPageBusy,
  catalogPageFailure,catalogEvidence,catalogCapped,merchantStore,canReviewStores,onWorkspaceNavigate,
  onStoreChanged,onRefreshCatalog,onLoadMoreCatalog,onDetail,onNavigate,onCustomize,onCheckout,savedIds,
  onToggleSave,cartIds,cartItems,cartBusyLines,onAddToCart,onRemoveFromCart,onQuantityChange,
}:ResourceMarketplacePageProps) {
  const marketExperience = useMarketExperience(!presentationDemoEnabled);
  const [primaryFilter, setPrimaryFilter] = useState<MarketPrimaryFilter>("全部");
  const [category, setCategory] = useState<MarketDiscoveryCategory>("全部");
  const [search, setSearch] = useState("");
  const [followedStores, setFollowedStores] = useState<Set<string | number>>(new Set());
  const [storeOpen, setStoreOpen] = useState<MarketStore | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const marketProducts = products;

  const experienceStores: MarketStore[] = (marketExperience.experience?.items || [])
    .filter(item => item.item_type === "store")
    .map(item => ({
      id:item.store_id || item.item_key,
      name:item.title,
      type:item.payload.type === "品牌" || item.payload.type === "创作者" ? item.payload.type : "商家",
      desc:item.subtitle,
      logo:item.asset_url || "/brand/ido-app-icon.svg",
      tint:typeof item.payload.tint === "string" ? item.payload.tint : "#F1F5F9",
      products:typeof item.payload.product_label === "string" ? item.payload.product_label : "精选商品",
    }));
  const experienceIps: MarketIp[] = (marketExperience.experience?.items || [])
    .filter(item => item.item_type === "topic")
    .map(item => ({
      id:item.item_key,name:item.title,
      mark:typeof item.payload.mark === "string" ? item.payload.mark : item.title.slice(0,2),
      theme:item.subtitle,
      categories:Array.isArray(item.payload.categories) ? item.payload.categories.map(String) : [],
      storeIds:Array.isArray(item.payload.store_ids) ? item.payload.store_ids.map(value => String(value)) : [],
      tint:typeof item.payload.tint === "string" ? item.payload.tint : "linear-gradient(145deg,#F8FAFC,#EEF2FF)",
      accent:typeof item.payload.accent === "string" ? item.payload.accent : "#0891B2",
    }));
  const marketStores = experienceStores.length > 0
    ? experienceStores
    : presentationDemoEnabled ? MARKET_STORES : [];
  const marketIps = experienceIps.length > 0
    ? experienceIps
    : presentationDemoEnabled ? MARKET_IPS : [];

  const toggleStore = (id: string | number) => setFollowedStores(s => {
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
        busyLines={cartBusyLines}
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

  if (workspace === "merchant-products" && merchantStore) return <Suspense fallback={<AsyncPageFallback label="正在载入商品管理" />}><StoreProductManagerPage store={merchantStore} onBack={() => onWorkspaceNavigate("browse")} onChanged={onRefreshCatalog} /></Suspense>;

  if (workspace === "merchant-orders" && merchantStore) return <Suspense fallback={<AsyncPageFallback label="正在载入店铺订单" />}><MerchantOrderManagementPage store={merchantStore} onBack={() => onWorkspaceNavigate("browse")} /></Suspense>;

  if (workspace === "merchant-settlements" && merchantStore) return <Suspense fallback={<AsyncPageFallback label="正在载入结算账本" />}><MerchantSettlementPage onBack={() => onWorkspaceNavigate("browse")} /></Suspense>;

  if (workspace === "merchant-apply") return <Suspense fallback={<AsyncPageFallback label="正在载入店铺申请" />}><StoreApplicationPage onBack={() => onWorkspaceNavigate("browse")} onStoreChanged={onStoreChanged} /></Suspense>;

  if (workspace === "admin-stores" && canReviewStores) return <Suspense fallback={<AsyncPageFallback label="正在载入店铺审核" />}><PlatformStoreReviewPage onBack={() => onWorkspaceNavigate("browse")} /></Suspense>;

  if (workspace === "admin-products" && canReviewStores) return <Suspense fallback={<AsyncPageFallback label="正在载入商品审核" />}><PlatformProductReviewPage onBack={() => onWorkspaceNavigate("browse")} onChanged={onRefreshCatalog} /></Suspense>;

  if (workspace === "admin-orders" && canReviewStores) return <Suspense fallback={<AsyncPageFallback label="正在载入订单管理" />}><PlatformOrderManagementPage onBack={() => onWorkspaceNavigate("browse")} /></Suspense>;

  if (workspace === "admin-platform" && canReviewStores) return <Suspense fallback={<AsyncPageFallback label="正在载入平台治理" />}><PlatformAdminCenterPage onBack={() => onWorkspaceNavigate("browse")} /></Suspense>;

  if (workspace !== "browse") {
    return (
      <div className="flex h-full items-center justify-center bg-[#F7F8FB] px-6" data-testid="market-workspace-forbidden">
        <div className="w-full rounded-[24px] bg-white p-6 text-center shadow-sm ring-1 ring-slate-200">
          <ShieldCheck size={28} className="mx-auto text-slate-400" />
          <h1 className="mt-3 text-[17px] font-extrabold text-slate-950">无权访问此工作台</h1>
          <p className="mt-2 text-[12px] leading-5 text-slate-500">请使用具备对应店铺或平台角色的账号登录。</p>
          <button type="button" onClick={() => onWorkspaceNavigate("browse")} className="mt-4 h-10 rounded-full bg-slate-950 px-5 text-[12px] font-extrabold text-white">返回市场</button>
        </div>
      </div>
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
        cartBusyLines={cartBusyLines}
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
            <h1 className="text-[22px] font-extrabold leading-tight tracking-[-0.02em] text-slate-950">市场</h1>
          </div>
          <div className="flex flex-shrink-0 items-center gap-1.5">
            {merchantStore && (
              <button
                onClick={() => onWorkspaceNavigate("merchant-products")}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-slate-700 shadow-sm ring-1 ring-slate-200 transition-colors hover:bg-slate-50"
                aria-label="店铺商品管理"
                title={`${merchantStore.name} 商品管理`}
              >
                <Package size={15} strokeWidth={1.9} />
              </button>
            )}
            {merchantStore && (
              <button
                onClick={() => onWorkspaceNavigate("merchant-orders")}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-indigo-50 text-indigo-700 shadow-sm ring-1 ring-indigo-100 transition-colors hover:bg-indigo-100"
                aria-label="店铺订单管理"
                title={`${merchantStore.name} 订单管理`}
              >
                <ClipboardList size={15} strokeWidth={1.9} />
              </button>
            )}
            {merchantStore && (
              <button
                onClick={() => onWorkspaceNavigate("merchant-settlements")}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-50 text-emerald-700 shadow-sm ring-1 ring-emerald-100 transition-colors hover:bg-emerald-100"
                aria-label="店铺结算账本"
                title={`${merchantStore.name} 结算账本`}
              >
                <Landmark size={15} strokeWidth={1.9} />
              </button>
            )}
            {!merchantStore && (
              <button
                onClick={() => onWorkspaceNavigate("merchant-apply")}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-slate-700 shadow-sm ring-1 ring-slate-200 transition-colors hover:bg-slate-50"
                aria-label="申请开通店铺"
                title="申请开通店铺"
              >
                <Store size={15} strokeWidth={1.9} />
              </button>
            )}
            {canReviewStores && (
              <button
                onClick={() => onWorkspaceNavigate("admin-platform")}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-rose-50 text-rose-700 shadow-sm ring-1 ring-rose-100 transition-colors hover:bg-rose-100"
                aria-label="平台治理中心"
                title="平台治理中心"
              >
                <KeyRound size={15} strokeWidth={1.9} />
              </button>
            )}
            {canReviewStores && (
              <button
                onClick={() => onWorkspaceNavigate("admin-stores")}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-indigo-50 text-indigo-600 shadow-sm ring-1 ring-indigo-100 transition-colors hover:bg-indigo-100"
                aria-label="平台店铺审核"
                title="平台店铺审核"
              >
                <ShieldCheck size={15} strokeWidth={1.9} />
              </button>
            )}
            {canReviewStores && (
              <button
                onClick={() => onWorkspaceNavigate("admin-orders")}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-cyan-50 text-cyan-700 shadow-sm ring-1 ring-cyan-100 transition-colors hover:bg-cyan-100"
                aria-label="平台订单管理"
                title="平台订单管理"
              >
                <Truck size={15} strokeWidth={1.9} />
              </button>
            )}
            {canReviewStores && (
              <button
                onClick={() => onWorkspaceNavigate("admin-products")}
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
                  onBuy={() => productRequiresVariantSelection(product) ? onDetail(product) : onCheckout([product])}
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

        {!hasActiveDiscoveryFilter && !presentationDemoEnabled && marketExperience.loading && (
          <div role="status" aria-live="polite" className="mb-3 flex min-h-11 items-center justify-center gap-2 rounded-[18px] bg-white p-3 text-[10px] font-bold text-slate-500 ring-1 ring-slate-100"><RefreshCw aria-hidden="true" size={12} className="animate-spin motion-reduce:animate-none" />正在同步市场编排</div>
        )}
        {!hasActiveDiscoveryFilter && !presentationDemoEnabled && marketExperience.failure && (
          <div role="alert" className="mb-3 rounded-[18px] bg-amber-50 p-3 text-[10px] font-bold text-amber-800 ring-1 ring-amber-100">
            <PublicReadFailureDetails failure={marketExperience.failure}/>
            <button type="button" onClick={marketExperience.reload} className="mt-2 min-h-11 rounded-full bg-slate-950 px-4 text-white active:bg-slate-800">重新加载市场栏目</button>
          </div>
        )}
        {!hasActiveDiscoveryFilter&&!presentationDemoEnabled&&marketExperience.pageFailure&&<div role="alert" className="mb-3 rounded-[18px] bg-rose-50 p-3 text-[10px] font-bold text-rose-700 ring-1 ring-rose-100"><PublicReadFailureDetails failure={marketExperience.pageFailure}/></div>}
        {!hasActiveDiscoveryFilter&&!presentationDemoEnabled&&marketExperience.experience?.next_cursor&&<button type="button" onClick={()=>void marketExperience.loadMore()} aria-busy={marketExperience.pageBusy} disabled={marketExperience.pageBusy} className="mb-3 min-h-11 w-full rounded-[18px] bg-white px-3 text-[10px] font-extrabold text-slate-700 ring-1 ring-slate-200 active:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60">{marketExperience.pageBusy?"正在加载更多市场栏目":marketExperience.pageFailure?"重试加载更多市场栏目":"加载更多市场栏目"}</button>}
        {!hasActiveDiscoveryFilter&&!presentationDemoEnabled&&marketExperience.capped&&<p role="status" className="mb-3 rounded-[18px] bg-amber-50 p-3 text-[10px] font-bold text-amber-800">市场栏目已达到单次保留上限。</p>}
        {!hasActiveDiscoveryFilter&&!presentationDemoEnabled&&<div className="mb-3"><PublicReadEvidenceList evidence={marketExperience.evidence} label="匿名市场栏目展示"/></div>}
        <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">{marketExperience.pageBusy?"正在加载更多市场栏目":marketExperience.pageFailure?.message||(!marketExperience.experience?.next_cursor&&marketExperience.evidence.length>0?"市场栏目已全部加载":"")}</p>

        {!hasActiveDiscoveryFilter && marketIps.length > 0 && (
          <section className="mb-3">
            <div className="mb-2 flex items-center justify-between gap-3">
              <div className="flex items-center gap-1.5">
                <ShieldCheck size={14} className="text-indigo-600" />
                <h2 className="text-[16px] font-extrabold text-slate-950">IP 市场</h2>
              </div>
              <span className="text-[9px] font-bold text-slate-400">官方授权 · 店铺绑定</span>
            </div>
            <div className="-mx-5 flex gap-2.5 overflow-x-auto px-5 pb-1 scrollbar-hide">
              {marketIps.map(ip => {
                const authorizedStores = ip.storeIds
                  .map(storeId => marketStores.find(store => String(store.id) === String(storeId)))
                  .filter((store): store is MarketStore => Boolean(store));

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
              {catalogError&&<button type="button" onClick={()=>void onRefreshCatalog()} className="mt-1 min-h-11 text-left text-[10px] font-bold text-amber-700">{catalogError} · 点击重试</button>}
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
                onBuy={() => productRequiresVariantSelection(product) ? onDetail(product) : onCheckout([product])}
              />
            ))}
          </div>

          {catalogFailure&&<div role="alert" className="mt-3 rounded-[18px] bg-rose-50 p-3 text-[10px] font-bold text-rose-700"><PublicReadFailureDetails failure={catalogFailure}/></div>}
          {catalogPageFailure&&<div role="alert" className="mt-3 rounded-[18px] bg-rose-50 p-3 text-[10px] font-bold text-rose-700"><PublicReadFailureDetails failure={catalogPageFailure}/></div>}
          {catalogNextCursor&&<button type="button" onClick={()=>void onLoadMoreCatalog()} aria-busy={catalogPageBusy} disabled={catalogPageBusy} className="mt-3 min-h-11 w-full rounded-[18px] bg-white px-3 text-[10px] font-extrabold text-slate-700 ring-1 ring-slate-200 active:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60">{catalogPageBusy?"正在加载更多商品":catalogPageFailure?"重试加载更多商品":"加载更多商品"}</button>}
          {catalogCapped&&<p role="status" className="mt-3 rounded-[18px] bg-amber-50 p-3 text-[10px] font-bold text-amber-800">商品目录已达到单次保留上限，请使用筛选缩小范围。</p>}
          {!presentationDemoEnabled&&<div className="mt-3"><PublicReadEvidenceList evidence={catalogEvidence} label="匿名商品展示"/></div>}
          <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">{catalogPageBusy?"正在加载更多商品":catalogPageFailure?.message||(!catalogNextCursor&&catalogEvidence.length>0?"商品目录已全部加载":"")}</p>

          {visibleProducts.length === 0 && (
            <div className="flex h-44 flex-col items-center justify-center rounded-[24px] bg-white text-center shadow-sm ring-1 ring-slate-100">
              <Search size={26} className="mb-2 text-slate-300" />
              <p className="text-[14px] font-extrabold text-slate-800">暂时没有匹配的产品模板</p>
              <p className="mt-1 text-[11px] text-slate-500">换个关键词或创作分类试试</p>
              <button onClick={resetFilters} className="mt-3 h-8 rounded-full bg-slate-950 px-4 text-[10px] font-extrabold text-white">查看全部模板</button>
            </div>
          )}
        </section>

        {marketStores.length > 0 && <section className="mt-4">
          <div className="mb-2">
            <h2 className="text-[16px] font-extrabold text-slate-950">品牌与设计师</h2>
            <p className="mt-0.5 text-[10px] font-semibold text-slate-400">从认证店铺发现更多创作模板</p>
          </div>
          <div className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1 scrollbar-hide">
            {marketStores.map(store => (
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
        </section>}
      </div>
    </div>
  );
}
