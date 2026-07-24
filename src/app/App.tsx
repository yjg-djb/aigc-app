import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import {
  addCartItem,
  addFavorite,
  createAddress,
  createOrder as createOrderRecord,
  getMerchantStore,
  listAddresses,
  listCart,
  listCreations,
  listFavorites,
  listOrders,
  listProducts,
  removeCartItem,
  removeFavorite,
  saveCreation,
  updateCartItem,
  type ApiAddress,
  type MerchantStore,
} from "./services/api";
import { DiscoverPage } from "./pages/DiscoverPage";
import { CreatePage } from "./pages/CreatePage";
import { DisplayPage } from "./pages/DisplayPage";
import {
  apiProductToItem,
  AsyncPageFallback,
  getMarketMeta,
  ResourceMarketplacePage,
} from "./pages/MarketplacePage";
import { AuthGate } from "./components/AuthGate";
import { mergeCloudProductIds } from "./utils/catalogSync";
import { apiOrderToDisplayOrder, type DisplayOrder } from "./utils/commerce";
import { useNavigationStack } from "./navigation/useNavigationStack";
import { type AppRoute, type MainTab } from "./navigation/routes";
import {
  fallbackImageForType,
  PRODUCTS,
  productById,
  withSelectedVariant,
  type ProductItem,
} from "./domain/catalog";
import { cartLineKey, type CartLineState } from "./domain/cart";
import {
  isValidCreationPayload,
  type CreatedProductPayload,
} from "./domain/creation";
import {
  CREATOR_IMGS,
  getCreatorMeta,
  type ShareItem,
} from "./domain/content";
import {
  readInitialCartLines,
  readInitialCatalog,
  readInitialOrders,
  readValidCreations,
} from "./persistence/appLocalState";
import {
  readStored,
  STORAGE_KEYS,
  writeStored,
} from "./persistence/localStorage";
import { ORDER_STEPS } from "./order";
import {
  getCurrentSession,
  isSupabaseConfigured,
  onAuthStateChange,
  signOut as signOutSupabase,
  type AuthSession,
} from "./services/supabase";
import {
  Sparkles, Heart, Home, Wand2, Box, ShoppingBag, ShoppingCart, User,
  ChevronRight, ChevronLeft, CheckCircle2,
  Settings, Share2, X,
  Crown,
  MessageSquare,
  Award, TrendingUp, Truck, RefreshCw,
  Plus,
  Play
} from "lucide-react";

const CheckoutPage = lazy(() => import("./components/CheckoutPage").then(module => ({ default:module.CheckoutPage })));
const OrderDetailPage = lazy(() => import("./components/OrderDetailPage").then(module => ({ default:module.OrderDetailPage })));
const ProductDetailPage = lazy(() => import("./components/ProductDetailPage").then(module => ({ default:module.ProductDetailPage })));
type ProfileIdentity = {
  displayName: string;
  email?: string;
  avatarUrl: string;
  isDemo: boolean;
};

const AG  = "linear-gradient(135deg,#090909 0%,#242424 100%)";
const SOFT_BORDER = "1px solid rgba(10,10,10,0.09)";

const ORDERS: DisplayOrder[] = [
  { id:"#2026-0342", title:"猫爪银戒 · 12号", status:"制作中", step:3, date:"2026-07-05", delivery:"预计 2026-07-19 到达", price:"¥680", material:"925银", size:"12号", tracking:"SF1234567890", itemIds:[1], img:"https://images.unsplash.com/photo-1605100804763-247f67b3557e?w=200&h=200&fit=crop&auto=format" },
  { id:"#2026-0287", title:"星月项链 · 45cm", status:"已发货", step:5, date:"2026-06-28", delivery:"预计 2026-07-13 到达", price:"¥1,280", material:"18K金", size:"45cm", tracking:"SF0987654321", itemIds:[2], img:"https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?w=200&h=200&fit=crop&auto=format" },
  { id:"#2026-0201", title:"极简耳饰套装", status:"已完成", step:6, date:"2026-06-16", delivery:"2026-06-29 已签收", price:"¥560", material:"925银", size:"1.2cm", tracking:"SF1122334455", itemIds:[4], img:"https://images.unsplash.com/photo-1535632066927-ab7c9ab60908?w=200&h=200&fit=crop&auto=format" },
];

// ── Content Detail ───────────────────────────────────────────────────────────
function CreatorDetailView({ item, onBack, onProduct, onContent, onCustomize }: { item: ShareItem; onBack: () => void; onProduct: (item: ProductItem) => void; onContent: (item: ShareItem) => void; onCustomize: (item: ProductItem) => void }) {
  const creator = getCreatorMeta(item.creator);
  const creatorProducts = PRODUCTS.filter(product => product.creator === item.creator);
  const shownProducts = creatorProducts.length > 0
    ? creatorProducts
    : [item.product, ...PRODUCTS.filter(product => product.id !== item.product.id).slice(0, 3)];
  const contentWorks: ShareItem[] = [
    item,
    { ...item, id:`${item.id}-wear`, kind:"scene", title:`${item.product.title}佩戴细节`, desc:"近距离看比例、光泽和日常搭配效果。", tag:"佩戴实拍", cover:item.product.img, duration:undefined },
    { ...item, id:`${item.id}-gift`, kind:"scene", title:"礼物场景记录", desc:"从包装、上手到搭配，呈现完整的使用氛围。", tag:"送礼场景", cover:"https://images.unsplash.com/photo-1549465220-1a8b9238cd48?w=900&h=1100&fit=crop&auto=format", duration:undefined },
  ];

  return (
    <div className="h-full overflow-y-auto scrollbar-hide bg-background pb-8">
      <div className="relative h-[246px]">
        <img src={item.cover} alt={item.title} className="h-full w-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/74 via-black/12 to-black/28" />
        <button onClick={onBack}
          className="absolute left-4 top-12 flex h-9 w-9 items-center justify-center rounded-full bg-white/92 shadow-sm"
          aria-label="返回">
          <ChevronLeft size={18} />
        </button>
        <button className="absolute right-4 top-12 flex h-9 w-9 items-center justify-center rounded-full bg-white/92 shadow-sm" aria-label="分享作者">
          <Share2 size={16} />
        </button>
        <div className="absolute bottom-5 left-5 right-5 flex items-end gap-3">
          <img src={creator.avatarImg} alt={creator.name} className="h-16 w-16 rounded-[20px] border-2 border-white object-cover shadow-sm" />
          <div className="min-w-0 flex-1 text-white">
            <p className="truncate text-[22px] font-extrabold leading-tight">{creator.name}</p>
            <p className="mt-1 text-[12px] text-white/78">生活方式定制创作者 · {creator.lvl}</p>
          </div>
          <button className="rounded-full px-4 py-2 text-[12px] font-extrabold text-white shadow-sm" style={{background:AG}}>
            关注
          </button>
        </div>
      </div>

      <div className="px-5 pt-4">
        <div className="rounded-[20px] bg-card p-4 shadow-sm" style={{border:SOFT_BORDER}}>
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            专注把纪念感、穿搭场景和可定制产品结合起来，作品更偏真实佩戴和送礼氛围。
          </p>
          <div className="mt-4 grid grid-cols-3 gap-2 text-center">
            {[
              ["作品", creator.works],
              ["粉丝", creator.fans],
              ["风格", item.category],
            ].map(([label, value]) => (
              <div key={label} className="rounded-[14px] bg-muted/55 px-2 py-3">
                <p className="truncate text-[14px] font-extrabold">{value}</p>
                <p className="mt-0.5 text-[10px] font-bold text-muted-foreground">{label}</p>
              </div>
            ))}
          </div>
        </div>

        <section className="mt-5">
          <div className="mb-3 flex items-end justify-between">
            <div>
              <h2 className="text-[16px] font-extrabold leading-tight">场景内容</h2>
              <p className="mt-0.5 text-[11px] text-muted-foreground">佩戴、送礼和真实使用记录</p>
            </div>
            <span className="text-[11px] font-bold text-muted-foreground">{contentWorks.length} 条</span>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {contentWorks.map(work => (
              <button key={work.id} onClick={() => onContent(work)} className="overflow-hidden rounded-[18px] bg-card text-left shadow-sm" style={{border:SOFT_BORDER}}>
                <div className="relative h-[148px]">
                  <img src={work.cover} alt={work.title} className="h-full w-full object-cover" />
                  <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/62 to-transparent" />
                  <span className="absolute left-2 top-2 rounded-full bg-white/92 px-2 py-0.5 text-[9px] font-bold text-foreground">{work.tag}</span>
                  {work.kind === "video" && <Play size={18} fill="#fff" className="absolute bottom-2 left-2 text-white" />}
                </div>
                <div className="p-2.5">
                  <p className="line-clamp-1 text-[13px] font-extrabold">{work.title}</p>
                  <p className="mt-1 line-clamp-2 text-[10px] leading-relaxed text-muted-foreground">{work.desc}</p>
                </div>
              </button>
            ))}
          </div>
        </section>

        <section className="mt-5">
          <div className="mb-3 flex items-end justify-between">
            <div>
              <h2 className="text-[16px] font-extrabold leading-tight">产品作品</h2>
              <p className="mt-0.5 text-[11px] text-muted-foreground">可看同款，也可继续个性化定制</p>
            </div>
            <span className="text-[11px] font-bold text-muted-foreground">{shownProducts.length} 件</span>
          </div>
          <div className="space-y-2.5">
            {shownProducts.map(product => (
              <div key={`creator-${product.id}`} className="flex gap-3 rounded-[18px] bg-card p-3 shadow-sm" style={{border:SOFT_BORDER}}>
                <button onClick={() => onProduct(product)} className="h-[84px] w-[84px] flex-shrink-0 overflow-hidden rounded-[14px]">
                  <img src={product.img} alt={product.title} className="h-full w-full object-cover" />
                </button>
                <div className="min-w-0 flex-1">
                  <button onClick={() => onProduct(product)} className="block w-full text-left">
                    <p className="truncate text-[14px] font-extrabold">{product.title}</p>
                    <p className="mt-1 truncate text-[11px] text-muted-foreground">{product.material} · {product.type}</p>
                  </button>
                  <div className="mt-2 flex items-center justify-between">
                    <span className="text-[15px] font-extrabold text-teal-600">{product.price}</span>
                    <div className="flex gap-1.5">
                      <button onClick={() => onProduct(product)} className="rounded-full bg-muted px-3 py-1.5 text-[10px] font-bold text-foreground">看同款</button>
                      <button onClick={() => onCustomize(product)} className="rounded-full px-3 py-1.5 text-[10px] font-bold text-white" style={{background:AG}}>定制同款</button>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

function ContentDetailView({ item, onBack, onProduct, onCustomize, onBuy }: { item: ShareItem; onBack: () => void; onProduct: (item: ProductItem) => void; onCustomize: (item: ProductItem) => void; onBuy: (item: ProductItem) => void }) {
  const isVideo = item.kind === "video";
  const related = item.product;
  return (
    <div className="h-full flex flex-col overflow-hidden bg-background">
      <div className="relative flex-shrink-0" style={{height:330}}>
        <img src={item.cover} alt={item.title} className="w-full h-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/78 via-black/12 to-black/26" />
        <button onClick={onBack}
          className="absolute top-12 left-4 w-9 h-9 rounded-full bg-white/92 flex items-center justify-center shadow-sm">
          <ChevronLeft size={18} />
        </button>
        <button className="absolute top-12 right-4 w-9 h-9 rounded-full bg-white/92 flex items-center justify-center shadow-sm">
          <Share2 size={16} />
        </button>
        {isVideo && (
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="w-16 h-16 rounded-full bg-white/92 flex items-center justify-center shadow-sm">
              <Play size={26} fill="#0F172A" className="ml-1 text-slate-900" />
            </span>
          </div>
        )}
        <div className="absolute left-5 right-5 bottom-5">
          <div className="mb-3 flex items-center gap-2">
            <span className="rounded-full bg-white/92 px-2.5 py-1 text-[10px] font-bold text-foreground">{isVideo ? "视频内容" : "场景分享"}</span>
            <span className="rounded-full px-2.5 py-1 text-[10px] font-bold text-white" style={{background:AG}}>{item.tag}</span>
            {item.duration && <span className="rounded-full bg-black/42 px-2.5 py-1 text-[10px] font-bold text-white">{item.duration}</span>}
          </div>
          <h1 className="text-[24px] font-extrabold leading-tight text-white">{item.title}</h1>
          <p className="mt-2 text-[13px] leading-relaxed text-white/78">{item.desc}</p>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto scrollbar-hide px-5 pt-4 pb-28">
        <div className="flex items-center gap-3 rounded-2xl bg-card border border-border p-3.5 shadow-sm">
          <img src={item.avatarImg} alt={item.creator} className="w-11 h-11 rounded-xl object-cover" />
          <div className="min-w-0 flex-1">
            <p className="font-bold text-[14px]">{item.creator}</p>
            <p className="text-[11px] text-muted-foreground">{item.location ? `${item.location} · ` : ""}{item.likes} 喜欢 · {item.comments} 评论</p>
          </div>
          <button className="rounded-xl px-4 py-2 text-[12px] font-bold text-white" style={{background:AG}}>关注</button>
        </div>

        <div className="mt-4 rounded-2xl bg-card border border-border p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-[15px] font-extrabold">关联产品</h2>
            <span className="text-[11px] font-bold text-muted-foreground">{related.type}</span>
          </div>
          <button onClick={() => onProduct(related)} className="flex w-full gap-3 text-left">
            <img src={related.img} alt={related.title} className="w-[92px] h-[92px] rounded-[16px] object-cover flex-shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-extrabold leading-tight">{related.title}</p>
              <p className="mt-1 text-[11px] text-muted-foreground line-clamp-2">{related.story}</p>
              <div className="mt-2 flex items-center justify-between">
                <span className="text-[16px] font-extrabold text-teal-600">{related.price}</span>
                <span className="rounded-full bg-muted px-2.5 py-1 text-[10px] font-bold text-muted-foreground">查看详情</span>
              </div>
            </div>
          </button>
        </div>

        <div className="mt-4 rounded-2xl bg-card border border-border p-4 shadow-sm">
          <h2 className="text-[15px] font-extrabold mb-2">{isVideo ? "动态展示亮点" : "场景搭配亮点"}</h2>
          <div className="grid grid-cols-3 gap-2">
            {[
              ["真实效果", isVideo ? "动作中看比例" : "生活场景实拍"],
              ["可承接", "关联同款产品"],
              ["可定制", "支持改材质尺寸"],
            ].map(([title, desc]) => (
              <div key={title} className="rounded-[14px] bg-muted/55 px-3 py-3">
                <p className="text-[11px] font-extrabold">{title}</p>
                <p className="mt-1 text-[9px] leading-snug text-muted-foreground">{desc}</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="absolute bottom-0 left-0 right-0 bg-card/96 backdrop-blur-2xl border-t border-border px-5 pt-3 pb-6">
        <div className="grid grid-cols-2 gap-2">
          <button onClick={() => onBuy(related)}
            className="py-3.5 rounded-[15px] bg-muted text-[13px] font-bold text-foreground flex items-center justify-center gap-1.5">
            <ShoppingBag size={14} /> 购买
          </button>
          <button onClick={() => onCustomize(related)}
            className="py-3.5 rounded-[15px] text-[13px] font-bold text-white flex items-center justify-center gap-1.5"
            style={{background:AG}}>
            <Sparkles size={14} /> 定制同款
          </button>
        </div>
      </div>
    </div>
  );
}

function CreatedProductView({ payload, onBack, onBuy, onStudio, onAddToCart, inCart }: { payload: CreatedProductPayload; onBack: () => void; onBuy: (item: ProductItem) => void; onStudio: () => void; onAddToCart: (item: ProductItem) => void; inCart: boolean }) {
  const { item, attrs } = payload;
  const attrRows = [
    ["设计方案", attrs.style],
    ["材质", attrs.material || item.material],
    ["颜色", attrs.color],
    ["点缀", attrs.accent],
    ["尺寸", attrs.size || item.size],
    ["位置", attrs.position],
    ["刻字", attrs.engraving],
    ["视角", attrs.view],
  ].filter(([, value]) => Boolean(value));

  return (
    <div className="flex h-full flex-col bg-[#F7F8FB]">
      <div className="flex-shrink-0 px-5 pb-3 pt-8">
        <div className="flex items-center justify-between">
          <button onClick={onBack} className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-slate-700 shadow-sm ring-1 ring-slate-200" aria-label="返回创作">
            <ChevronLeft size={20} />
          </button>
          <div className="rounded-full bg-emerald-50 px-3 py-1.5 text-[11px] font-extrabold text-emerald-600 ring-1 ring-emerald-100">
            已生成
          </div>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4 scrollbar-hide">
        <section className="overflow-hidden rounded-[30px] bg-white shadow-[0_18px_48px_rgba(15,23,42,0.1)] ring-1 ring-slate-100">
          <div className="relative h-[430px] overflow-hidden bg-slate-900">
            <img src={item.img} alt={item.title} className="h-full w-full object-cover" />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/78 via-slate-950/12 to-transparent" />
            <div className="absolute left-4 top-4 rounded-full bg-white/86 px-3 py-1.5 text-[11px] font-extrabold text-slate-800 shadow-sm backdrop-blur-md">
              AI 定制作品
            </div>
            <div className="absolute bottom-4 left-4 right-4 text-white">
              <p className="text-[12px] font-bold text-white/78">{item.type} · {item.creator}</p>
              <h1 className="mt-1 text-[27px] font-extrabold leading-tight tracking-tight">{item.title}</h1>
              <p className="mt-2 line-clamp-2 text-[12px] leading-5 text-white/78">
                {attrs.prompt || item.story}
              </p>
            </div>
          </div>
        </section>

        <section className="mt-3 rounded-[26px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-[17px] font-extrabold text-slate-950">产品信息</h2>
              <p className="mt-1 text-[12px] text-slate-500">已自动保存到“我的创作”，可以先去虚拟试穿，也可以继续购买。</p>
            </div>
            <span className="flex-shrink-0 text-[23px] font-extrabold text-teal-600">{item.price}</span>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2">
            {attrRows.map(([label, value]) => (
              <div key={label} className="rounded-[18px] bg-slate-50 px-3 py-2.5">
                <p className="text-[10px] font-bold text-slate-400">{label}</p>
                <p className="mt-1 truncate text-[13px] font-extrabold text-slate-800">{value}</p>
              </div>
            ))}
          </div>
        </section>
      </div>

      <div className="flex-shrink-0 border-t border-slate-200 bg-white/95 px-5 pb-5 pt-3 backdrop-blur-xl">
        <div className="grid grid-cols-3 gap-2">
          <button onClick={() => onBuy(item)} className="flex h-12 items-center justify-center gap-1.5 rounded-[17px] text-[13px] font-extrabold text-white shadow-[0_12px_24px_rgba(14,165,233,0.2)]" style={{background:AG}}>
            <ShoppingBag size={15} />
            购买
          </button>
          <button onClick={() => onAddToCart(item)} className={`flex h-12 items-center justify-center gap-1.5 rounded-[17px] text-[13px] font-extrabold ${inCart ? "bg-emerald-50 text-emerald-600 ring-1 ring-emerald-100" : "bg-slate-100 text-slate-700"}`}>
            {inCart ? <CheckCircle2 size={15} /> : <ShoppingCart size={15} />}
            {inCart ? "已加购" : "购物车"}
          </button>
          <button data-testid="created-product-studio" onClick={onStudio} className="flex h-12 items-center justify-center gap-1.5 rounded-[17px] border border-slate-200 bg-white text-[13px] font-extrabold text-slate-700">
            <Box size={15} />
            去试穿
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Profile ───────────────────────────────────────────────────────────────────
type WorkStatus = "创作中"|"已生成场景"|"待发布"|"已发布"|"已购买";

const MY_WORKS: (typeof PRODUCTS[0] & { status: WorkStatus })[] = [
  { ...PRODUCTS[0], status:"已发布"     },
  { ...PRODUCTS[1], status:"已购买"     },
  { ...PRODUCTS[2], status:"创作中"     },
  { ...PRODUCTS[3], status:"已发布"     },
  { ...PRODUCTS[4], status:"待发布"     },
  { ...PRODUCTS[5], status:"已生成场景" },
];

const MESSAGES = [
  { cat:"订单", icon:"📦", title:"猫爪银戒已进入制作阶段", sub:"制作方已确认，预计 7 个工作日完成", time:"刚刚", unread:true },
  { cat:"订单", icon:"🚚", title:"星月项链已发货", sub:"顺丰快递 SF1234567890，预计明天到达", time:"1小时前", unread:true },
  { cat:"创作建议", icon:"✨", title:"作品可以继续优化", sub:"你的草稿「星月吊坠」有一条新的视觉建议", time:"昨天", unread:true },
  { cat:"作品", icon:"✅", title:"作品已发布", sub:"「猫爪银戒 · 极简版」已出现在你的展示空间", time:"昨天", unread:false },
  { cat:"互动", icon:"🎨", title:"有人定制了你的作品", sub:"Li Ming 基于「猫爪银戒」定制了新版本", time:"昨天", unread:false },
  { cat:"互动", icon:"🛒", title:"有人购买了你的作品", sub:"Chen Xiao 购买了「极简耳饰套装」¥560", time:"2天前", unread:false },
  { cat:"互动", icon:"❤️", title:"Zhang Wei 收藏了你的作品", sub:"猫爪银戒 · 极简版 被收藏了", time:"2天前", unread:false },
  { cat:"通知", icon:"🔔", title:"平台公告", sub:"新增树脂材质支持，快去试试吧！", time:"3天前", unread:false },
  { cat:"客服", icon:"💬", title:"客服回复", sub:"关于您咨询的戒指尺寸问题已有答复", time:"3天前", unread:false },
];

const CREATOR_SALES = [
  { title:"猫爪银戒", buyer:"Li Ming",   price:"¥680",   type:"购买", date:"今天",  img:productById(1).img },
  { title:"极简耳饰",  buyer:"Chen Xiao", price:"¥560",   type:"定制", date:"昨天",  img:productById(4).img },
  { title:"玫瑰金对戒",buyer:"Wang Fang", price:"¥1,980", type:"购买", date:"3天前", img:productById(6).img },
];

function WorkStatusBadge({ status }: { status: WorkStatus }) {
  const cfg: Record<WorkStatus, string> = {
    "创作中":    "bg-gray-100 text-gray-500",
    "已生成场景":"bg-blue-100 text-blue-700",
    "待发布":    "bg-amber-100 text-amber-700",
    "已发布":    "bg-emerald-100 text-emerald-700",
    "已购买":    "bg-violet-100 text-violet-700",
  };
  return <span className={`text-[9px] font-bold px-2 py-0.5 rounded-full ${cfg[status]}`}>{status}</span>;
}

function ProfilePage({ orders, createdProducts, products, initialSection, onOrder, onCustomize, onNavigate, savedIds, onToggleSave, identity, onSignOut }: { orders: typeof ORDERS; createdProducts: CreatedProductPayload[]; products: ProductItem[]; initialSection: number; onOrder: (order: typeof ORDERS[0]) => void; onCustomize: (item: ProductItem) => void; onNavigate: (tab: MainTab) => void; savedIds: Set<number>; onToggleSave: (id: number) => void; identity: ProfileIdentity; onSignOut: () => void }) {
  const [section, setSection] = useState(initialSection);
  const [msgCat, setMsgCat]   = useState("全部");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [notificationEnabled, setNotificationEnabled] = useState(true);
  const [autoSaveEnabled, setAutoSaveEnabled] = useState(true);
  const [publicByDefault, setPublicByDefault] = useState(false);
  const sections = ["作品","订单","收藏","通知"];
  const msgCats  = ["全部","订单","创作建议","作品","互动","通知","客服"];

  const orderStatusCls = (s: string) =>
    s==="已完成"||s==="已签收" ? "bg-emerald-100 text-emerald-700"
    : s==="设计确认中" ? "bg-cyan-100 text-cyan-700"
    : s==="已发货" ? "bg-blue-100 text-blue-700"
    : s==="制作中"||s==="生产中" ? "bg-violet-100 text-violet-700"
    : "bg-gray-100 text-gray-600";

  const filteredMsgs = msgCat === "全部" ? MESSAGES : MESSAGES.filter(m => m.cat === msgCat);
  const unreadCount  = MESSAGES.filter(m => m.unread).length;
  const generatedProfileWorks: (typeof PRODUCTS[0] & { status: WorkStatus })[] = createdProducts.filter(isValidCreationPayload).map(payload => ({
    ...payload.item,
    status:"创作中",
  }));
  const profileWorks = [
    ...generatedProfileWorks,
    ...MY_WORKS.filter(work => !generatedProfileWorks.some(generated => generated.id === work.id)),
  ];

  return (
    <div className="premium-profile relative h-full overflow-y-auto scrollbar-hide">

      {/* ── Hero ── */}
      <div className="relative overflow-hidden px-5 pb-4 pt-8">
        <div className="absolute inset-0 opacity-[0.04]" style={{background:AG}} />
        <div className="relative mb-4 flex items-center gap-3">
          <div className="relative flex-shrink-0">
            <div className="h-14 w-14 overflow-hidden rounded-[18px] border-2 border-white shadow-md">
              <img src={identity.avatarUrl} alt={identity.displayName} className="w-full h-full object-cover" />
            </div>
            <div className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full flex items-center justify-center shadow-sm" style={{background:AG}}>
              <Sparkles size={9} className="text-white" />
            </div>
          </div>
          <div className="flex-1 min-w-0">
            <h2 className="truncate text-[18px] font-extrabold leading-tight text-slate-950" style={{fontFamily:"'Plus Jakarta Sans',sans-serif"}}>{identity.displayName}</h2>
            <p className="mt-1 truncate text-[11px] font-medium text-slate-500">{identity.email ?? "本地演示账号"}</p>
          </div>
          <div className="flex flex-shrink-0 items-center gap-2">
            <button
              onClick={() => { setSection(3); setMsgCat("互动"); }}
              className="relative flex h-8 w-8 items-center justify-center rounded-full border border-border bg-card shadow-sm transition-transform active:scale-95"
              aria-label="互动消息"
            >
              <MessageSquare size={15} />
              {unreadCount > 0 && (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-slate-950 px-1 text-[8px] font-extrabold text-white ring-2 ring-background">
                  {unreadCount}
                </span>
              )}
            </button>
            <button onClick={() => setSettingsOpen(true)} className="w-8 h-8 rounded-full bg-card border border-border shadow-sm flex items-center justify-center" aria-label="设置">
              <Settings size={15} />
            </button>
          </div>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-3 overflow-hidden rounded-[18px] bg-card shadow-sm ring-1 ring-slate-100 divide-x divide-slate-100">
          {([[String(profileWorks.length),"作品",0],[String(orders.length),"订单",1],[String(savedIds.size),"收藏",2]] as [string,string,number][]).map(([v,l,target]) => (
            <button key={l} onClick={() => setSection(target)} className="py-3 text-center transition-colors active:bg-slate-50">
              <p className="font-extrabold text-[18px] leading-none">{v}</p>
              <p className="text-[10px] text-muted-foreground mt-1">{l}</p>
            </button>
          ))}
        </div>
      </div>

      {/* ── Tabs ── */}
      <div className="sticky top-0 z-10 bg-background/95 backdrop-blur-xl px-5 pb-2 border-b border-border">
        <div className="grid grid-cols-4 gap-0.5 rounded-xl bg-muted p-1">
          {sections.map((s, i) => (
            <button key={s} onClick={() => setSection(i)}
              className={`flex-1 py-1.5 text-[11px] font-bold rounded-[10px] transition-all relative ${section===i ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}>
              {s}
              {i === 3 && unreadCount > 0 && (
                <span className="absolute -top-1 -right-0.5 w-3.5 h-3.5 rounded-full text-[8px] font-bold text-white flex items-center justify-center"
                  style={{background:AG}}>{unreadCount}</span>
              )}
            </button>
          ))}
        </div>
      </div>

      <div className="px-5 pt-4 pb-8">

        {/* ── 作品 Tab ── */}
        {section === 0 && (
          <div>
            <div className="flex items-center justify-between mb-3">
              <span className="text-[12px] text-muted-foreground">{profileWorks.length} 件作品</span>
              <button data-testid="profile-new-create" onClick={() => onNavigate("create")} className="flex h-9 items-center gap-1.5 rounded-full bg-blue-50 px-3 text-[12px] font-bold text-blue-600 ring-1 ring-blue-100 transition-transform active:scale-95">
                <Plus size={13}/> 新建创作
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {profileWorks.map(item => (
                <div key={item.id} className="overflow-hidden rounded-[18px] bg-card shadow-sm ring-1 ring-slate-100">
                  <div className="relative h-40">
                    <img
                      src={item.img}
                      alt={item.title}
                      className="w-full h-full object-cover"
                      onError={event => { event.currentTarget.src = fallbackImageForType(item.type); }}
                    />
                    <div className="absolute top-2 left-2">
                      <WorkStatusBadge status={item.status} />
                    </div>
                  </div>
                  <div className="p-3">
                    <p className="truncate text-[13px] font-bold leading-snug">{item.title}</p>
                    <p className="mt-1 truncate text-[10px] text-muted-foreground">{item.type} · {item.material}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── 订单 Tab ── */}
        {section === 1 && (
          <div className="space-y-3">
            {orders.map(order => (
              <button key={order.id} onClick={() => onOrder(order)} className="w-full text-left">
                <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
                  <div className="flex gap-3 p-3.5">
                    <img src={order.img} alt={order.title} className="w-14 h-14 rounded-xl object-cover flex-shrink-0 border border-border" />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between mb-0.5">
                        <span className="text-[10px] text-muted-foreground">{order.id}</span>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${orderStatusCls(order.status)}`}>{order.status}</span>
                      </div>
                      <p className="font-bold text-[13px] leading-snug">{order.title}</p>
                      <p className="text-[11px] text-muted-foreground mt-0.5">{order.date} · <span className="font-semibold text-foreground">{order.price}</span></p>
                    </div>
                    <ChevronRight size={14} className="text-muted-foreground flex-shrink-0 self-center" />
                  </div>
                  {/* Progress bar */}
                  <div className="px-3.5 pb-3.5">
                    <div className="flex items-center gap-0.5 mb-1.5">
                      {ORDER_STEPS.map((_, j) => (
                        <div key={j} className="h-1 flex-1 rounded-full" style={j <= order.step ? {background:AG} : {background:"#E5E7EB"}} />
                      ))}
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[9px] font-semibold text-slate-500">当前：{ORDER_STEPS[Math.min(order.step, ORDER_STEPS.length - 1)]}</span>
                      <span className="text-[9px] text-muted-foreground">{Math.min(order.step + 1, ORDER_STEPS.length)} / {ORDER_STEPS.length}</span>
                    </div>
                  </div>
                  {/* delivery note */}
                  <div className="border-t border-border px-3.5 py-2.5 flex items-center gap-2">
                    <Truck size={11} className="text-muted-foreground flex-shrink-0" />
                    <span className="text-[11px] text-muted-foreground">{order.delivery}</span>
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}

        {/* ── 收藏 Tab ── */}
        {section === 2 && (() => {
          const saved = products.filter(p => savedIds.has(p.id));
          return saved.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <div className="w-14 h-14 rounded-full bg-muted flex items-center justify-center mb-3">
                <Heart size={22} className="text-muted-foreground" />
              </div>
              <p className="font-bold text-[15px] mb-1">还没有收藏</p>
              <p className="text-[12px] text-muted-foreground leading-relaxed">在首页或市场点击 ❤ 收藏<br/>喜欢的产品会出现在这里</p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              {saved.map(p => (
                <div key={p.id} className="bg-card rounded-[22px] overflow-hidden shadow-sm" style={{border:"1px solid rgba(12,14,26,0.06)"}}>
                  <div className="relative h-44">
                    <img src={p.img} alt={p.title} className="w-full h-full object-cover" />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/50 via-transparent to-transparent" />
                    <button onClick={() => onToggleSave(p.id)}
                      className="absolute top-2 right-2 w-7 h-7 bg-white/90 backdrop-blur-sm rounded-full flex items-center justify-center shadow-sm transition-transform active:scale-90">
                      <Heart size={12} className="fill-red-500 text-red-500" />
                    </button>
                    <div className="absolute bottom-2 left-2.5 right-2.5 flex items-end justify-between">
                      <span className="text-white font-bold text-[11px]">{p.type}</span>
                      <span className="text-white font-extrabold text-[12px]">{p.price}</span>
                    </div>
                  </div>
                  <div className="px-3 pt-2.5 pb-3">
                    <p className="font-bold text-[13px] leading-snug mb-0.5">{p.title}</p>
                    <p className="mb-2.5 text-[10px] text-muted-foreground">{p.type} · {p.price}</p>
                    <button onClick={() => onCustomize(p)}
                      className="w-full py-2 rounded-[12px] text-[11px] font-bold text-white mb-1.5 flex items-center justify-center gap-1"
                      style={{background:AG}}>
                      <Sparkles size={9}/> 定制同款
                    </button>
                  </div>
                </div>
              ))}
            </div>
          );
        })()}

        {/* ── 消息 Tab ── */}
        {section === 3 && (
          <div>
            {/* Category filter */}
            <div className="flex gap-1.5 overflow-x-auto scrollbar-hide -mx-5 px-5 mb-4">
              {msgCats.map(c => (
                <button key={c} onClick={() => setMsgCat(c)}
                  className="flex-shrink-0 px-3 py-1.5 rounded-full text-[11px] font-bold border transition-all"
                  style={msgCat===c
                    ? {background:AG,color:"#fff",borderColor:"transparent"}
                    : {background:"#fff",color:"#6B7280",borderColor:"rgba(8,12,26,0.1)"}}>
                  {c}
                  {c === "全部" && unreadCount > 0 && ` (${unreadCount})`}
                </button>
              ))}
            </div>

            <div className="space-y-2.5">
              {filteredMsgs.map((m, i) => (
                <div key={i}
                  className={`flex gap-3 bg-card rounded-2xl border p-3.5 shadow-sm ${m.unread ? "border-blue-200" : "border-border"}`}>
                  <div className={`w-10 h-10 rounded-2xl flex items-center justify-center flex-shrink-0 text-[18px] ${m.unread ? "bg-blue-50" : "bg-muted"}`}>
                    {m.icon}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2 mb-0.5">
                      <p className={`text-[13px] font-bold leading-snug ${m.unread ? "text-foreground" : "text-muted-foreground"}`}>{m.title}</p>
                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        {m.unread && <span className="w-1.5 h-1.5 rounded-full" style={{background:AG}} />}
                        <span className="text-[9px] text-muted-foreground">{m.time}</span>
                      </div>
                    </div>
                    <p className="text-[11px] text-muted-foreground leading-relaxed">{m.sub}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── 创作者 Tab ── */}
        {section === 4 && (
          <div className="space-y-4">
            {/* Level card */}
            <div className="rounded-2xl p-5 text-white overflow-hidden relative" style={{background:AG}}>
              <div className="absolute right-4 top-4 opacity-10">
                <Crown size={64} />
              </div>
              <div className="flex items-center gap-2 mb-0.5">
                <Crown size={15} className="text-amber-300" />
                <span className="font-extrabold text-[15px]">AI Designer Lv.3</span>
              </div>
              <p className="text-[12px] opacity-75 mb-3">再 250 XP 即可升级至 Lv.4，解锁更多创作权限</p>
              <div className="h-2 bg-white/20 rounded-full overflow-hidden mb-1">
                <div className="h-full bg-white rounded-full" style={{width:"75%"}} />
              </div>
              <p className="text-[11px] opacity-70">750 / 1000 XP</p>
            </div>

            {/* Stats grid */}
            <div className="grid grid-cols-2 gap-3">
              {([
                ["¥ 12,840","累计收益",      "text-emerald-600"],
                ["¥ 4,280", "本月收益",       "text-blue-600"  ],
                ["23",      "已上架作品",     "text-foreground"],
                ["780",     "被定制次数",     "text-violet-600"],
                ["1.2K",    "粉丝",          "text-foreground"],
                ["94%",     "好评率",         "text-amber-600" ],
              ] as [string,string,string][]).map(([v, l, cls]) => (
                <div key={l} className="bg-card rounded-2xl border border-border p-4 shadow-sm">
                  <p className={`font-extrabold text-[22px] leading-none ${cls}`}>{v}</p>
                  <p className="text-[11px] text-muted-foreground mt-1.5">{l}</p>
                </div>
              ))}
            </div>

            {/* Recent sales */}
            <div>
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-bold text-[14px] flex items-center gap-1.5">
                  <TrendingUp size={13} className="text-blue-500" /> 最近交易
                </h3>
                <button className="text-[12px] text-blue-500 font-semibold">全部</button>
              </div>
              <div className="space-y-2.5">
                {CREATOR_SALES.map((s, i) => (
                  <div key={i} className="flex items-center gap-3 bg-card rounded-2xl border border-border p-3 shadow-sm">
                    <img src={s.img} alt={s.title} className="w-10 h-10 rounded-xl object-cover flex-shrink-0 border border-border" />
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold text-[13px] leading-snug truncate">{s.title}</p>
                      <p className="text-[10px] text-muted-foreground">{s.buyer} · {s.date}</p>
                    </div>
                    <div className="text-right flex-shrink-0">
                      <p className="font-extrabold text-[14px]" style={{background:AG,WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent"}}>{s.price}</p>
                      <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full ${s.type==="定制" ? "bg-violet-100 text-violet-700" : "bg-emerald-100 text-emerald-700"}`}>{s.type}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Withdraw */}
            <button className="w-full py-4 rounded-2xl text-white font-bold text-[14px] flex items-center justify-center gap-2 shadow-lg"
              style={{background:AG, boxShadow:"0 4px 20px rgba(59,130,246,0.3)"}}>
              <Award size={16}/> 申请提现
            </button>
          </div>
        )}

      </div>

      {settingsOpen && (
        <div className="absolute inset-0 z-40 flex items-end bg-slate-950/18 backdrop-blur-[2px]">
          <button className="absolute inset-0 cursor-default" onClick={() => setSettingsOpen(false)} aria-label="关闭设置" />
          <section className="relative w-full rounded-t-[24px] bg-white px-5 pb-6 pt-3 shadow-[0_-16px_40px_rgba(15,23,42,0.16)]">
            <span className="mx-auto mb-4 block h-1 w-10 rounded-full bg-slate-200" />
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h3 className="text-[18px] font-extrabold text-slate-950">偏好设置</h3>
                <p className="mt-0.5 text-[11px] text-slate-500">设置会自动保存在当前设备</p>
              </div>
              <button onClick={() => setSettingsOpen(false)} className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-slate-500" aria-label="完成设置">
                <X size={14} />
              </button>
            </div>
            <div className="mb-3 flex items-center gap-3 rounded-[16px] bg-slate-50 px-3.5 py-3">
              <img src={identity.avatarUrl} alt="" className="h-10 w-10 rounded-[13px] object-cover" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-extrabold text-slate-900">{identity.displayName}</p>
                <p className="mt-0.5 truncate text-[10px] text-slate-500">{identity.email ?? "配置 Supabase 公开密钥后启用真实账号"}</p>
              </div>
              {!identity.isDemo && (
                <button
                  onClick={() => { setSettingsOpen(false); onSignOut(); }}
                  className="h-8 rounded-[10px] border border-slate-200 bg-white px-3 text-[11px] font-extrabold text-slate-700"
                >
                  退出
                </button>
              )}
            </div>
            <div className="space-y-2">
              {[
                ["消息提醒", "订单、互动和创作进度", notificationEnabled, () => setNotificationEnabled(value => !value)],
                ["自动保存创作", "编辑时持续保存草稿", autoSaveEnabled, () => setAutoSaveEnabled(value => !value)],
                ["作品默认公开", "发布时允许社区浏览", publicByDefault, () => setPublicByDefault(value => !value)],
              ].map(([label, desc, enabled, toggle]) => (
                <button key={String(label)} onClick={toggle as () => void} aria-pressed={Boolean(enabled)} className="flex w-full items-center justify-between rounded-[16px] bg-slate-50 px-3.5 py-3 text-left">
                  <span>
                    <span className="block text-[13px] font-extrabold text-slate-800">{String(label)}</span>
                    <span className="mt-0.5 block text-[10px] text-slate-500">{String(desc)}</span>
                  </span>
                  <span className={`relative h-6 w-10 rounded-full transition-colors ${enabled ? "bg-teal-500" : "bg-slate-300"}`}>
                    <span className={`absolute top-1 h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${enabled ? "translate-x-5" : "translate-x-1"}`} />
                  </span>
                </button>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

// ── Order Detail ──────────────────────────────────────────────────────────────
function BottomNav({ active, onNavigate, cartCount }: { active: MainTab; onNavigate: (t: MainTab) => void; cartCount: number }) {
  const unreadCount = MESSAGES.filter(message => message.unread).length;
  const tabs: { id: MainTab; label: string; Icon: typeof Home }[] = [
    { id:"discover", label:"首页", Icon:Home },
    { id:"create",   label:"创作", Icon:Wand2 },
    { id:"studio",   label:"展示", Icon:Box },
    { id:"market",   label:"市场", Icon:ShoppingBag },
    { id:"profile",  label:"我的", Icon:User },
  ];
  return (
    <div className="soft-bottom-nav flex-shrink-0 bg-card/95 backdrop-blur-2xl border-t border-border">
      <div className="flex py-2 px-1 pb-3">
        {tabs.map(({ id, label, Icon }) => {
          const isA = active===id;
          return (
            <button key={id} onClick={() => onNavigate(id)} aria-label={label} aria-current={isA ? "page" : undefined}
              className="flex-1 min-h-[48px] flex flex-col items-center justify-center gap-0.5 py-1 transition-all active:scale-95">
              <div className={`relative w-8 h-8 rounded-[10px] flex items-center justify-center transition-all ${isA?"scale-105":""}`}
                style={isA?{background:AG}:{}}>
                <Icon size={16} strokeWidth={isA?2.2:1.7} className={isA?"text-white":"text-muted-foreground"} />
                {id === "market" && cartCount > 0 && (
                  <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-teal-500 px-1 text-[8px] font-extrabold text-white ring-2 ring-[#EEF4F8]">
                    {cartCount > 99 ? "99+" : cartCount}
                  </span>
                )}
                {id === "profile" && unreadCount > 0 && (
                  <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-slate-950 px-1 text-[8px] font-extrabold text-white ring-2 ring-[#EEF4F8]">
                    {unreadCount > 99 ? "99+" : unreadCount}
                  </span>
                )}
              </div>
              <span className={`text-[10px] font-bold ${isA?"text-blue-600":"text-muted-foreground"}`}>{label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ── App root ──────────────────────────────────────────────────────────────────
export default function App() {
  const presentationDemo = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("demo") === "1";
  const cloudModeEnabled = isSupabaseConfigured;
  const [tab, setTab] = useState<MainTab>("discover");
  const {
    route,
    push: pushRoute,
    replace: replaceRoute,
    pop: popRoute,
    clear: clearRoute,
  } = useNavigationStack<AppRoute>();
  const [createTemplate, setCreateTemplate] = useState<ProductItem | null>(productById(53));
  const [profileInitialSection, setProfileInitialSection] = useState(0);
  const [savedIds, setSavedIds] = useState<Set<number>>(() => new Set(readStored<number[]>(STORAGE_KEYS.savedProductIds, [1, 4, 6])));
  const [cartLines, setCartLines] = useState<CartLineState[]>(readInitialCartLines);
  const [createdProducts, setCreatedProducts] = useState<CreatedProductPayload[]>(readValidCreations);
  const [orders, setOrders] = useState<DisplayOrder[]>(() => readInitialOrders(ORDERS));
  const [addresses, setAddresses] = useState<ApiAddress[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [authSession, setAuthSession] = useState<AuthSession | null>(null);
  const [authReady, setAuthReady] = useState(presentationDemo || !cloudModeEnabled);
  const [merchantStore, setMerchantStore] = useState<MerchantStore | null>(null);
  const [catalogProducts, setCatalogProducts] = useState<ProductItem[]>(() => readInitialCatalog(PRODUCTS));
  const [catalogLoading, setCatalogLoading] = useState(true);
  const selectedCreateTemplate = createTemplate
    ? catalogProducts.find(product => product.id === createTemplate.id) ?? createTemplate
    : null;
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasCloudIdentity = Boolean(authSession) || presentationDemo;
  const cartIds = [...new Set(cartLines.map(line => line.productId))];

  const showNotice = useCallback((message: string) => {
    setNotice(message);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 1800);
  }, []);

  useEffect(() => { writeStored(STORAGE_KEYS.savedProductIds, [...savedIds]); }, [savedIds]);
  useEffect(() => {
    writeStored(STORAGE_KEYS.cartLines, cartLines);
    writeStored(STORAGE_KEYS.legacyCartProductIds, [...new Set(cartLines.map(line => line.productId))]);
  }, [cartLines]);
  useEffect(() => { writeStored(STORAGE_KEYS.creations, createdProducts); }, [createdProducts]);
  useEffect(() => { writeStored(STORAGE_KEYS.orders, orders); }, [orders]);
  useEffect(() => () => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
  }, []);
  useEffect(() => {
    if (!cloudModeEnabled || presentationDemo) return;

    let active = true;
    getCurrentSession()
      .then(session => {
        if (active) setAuthSession(session);
      })
      .catch(() => {
        if (active) setAuthSession(null);
      })
      .finally(() => {
        if (active) setAuthReady(true);
      });

    const unsubscribe = onAuthStateChange((_event, session) => {
      if (!active) return;
      setAuthSession(session);
      setAuthReady(true);
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [cloudModeEnabled, presentationDemo]);

  useEffect(() => {
    if (!authReady || (cloudModeEnabled && !hasCloudIdentity)) return;
    listCreations<CreatedProductPayload>()
      .then(remoteItems => {
        const validRemoteItems = remoteItems.filter(isValidCreationPayload);
        if (!validRemoteItems.length) return;
        setCreatedProducts(localItems => [
          ...validRemoteItems,
          ...localItems.filter(local => !validRemoteItems.some(remote => remote.item.id === local.item.id)),
        ]);
      })
      .catch(() => undefined);
  }, [authReady, authSession?.user.id, cloudModeEnabled, hasCloudIdentity]);

  const refreshMerchantStore = useCallback(async () => {
    if (!authReady || (cloudModeEnabled && !hasCloudIdentity)) {
      setMerchantStore(null);
      return;
    }
    try {
      setMerchantStore(await getMerchantStore());
    } catch {
      setMerchantStore(null);
    }
  }, [authReady, cloudModeEnabled, hasCloudIdentity]);

  useEffect(() => { void refreshMerchantStore(); }, [authSession?.user.id, refreshMerchantStore]);

  const loadCatalog = useCallback(async () => {
    setCatalogLoading(true);
    try {
      const remoteProducts = (await listProducts()).map(apiProductToItem);
      setCatalogProducts(remoteProducts);
      writeStored(STORAGE_KEYS.marketCatalog, remoteProducts);
    } catch {
      setCatalogProducts(current => current.length ? current : ([...PRODUCTS] as ProductItem[]));
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authReady || (cloudModeEnabled && !hasCloudIdentity)) return;
    void loadCatalog();
  }, [authReady, authSession?.user.id, cloudModeEnabled, hasCloudIdentity, loadCatalog]);

  useEffect(() => {
    if (!cloudModeEnabled || !authReady || !hasCloudIdentity || catalogLoading) return;

    let active = true;
    Promise.all([listFavorites(), listCart()])
      .then(([favorites, cart]) => {
        if (!active) return;
        setSavedIds(current => new Set(mergeCloudProductIds(
          [...current],
          favorites.map(item => item.product_id),
          catalogProducts,
        )));
        const cloudLines = cart.flatMap<CartLineState>(cartItem => {
          const product = catalogProducts.find(item => item.remoteId === cartItem.product_id);
          if (!product) return [];
          const variantId = cartItem.variant_id || undefined;
          return [{
            key: cartLineKey(product.id, variantId),
            productId: product.id,
            variantId,
            quantity: Math.max(1, Math.min(Number(cartItem.quantity) || 1, 99)),
            remoteCartId: cartItem.id,
          }];
        });
        setCartLines(current => {
          const cloudKeys = new Set(cloudLines.map(line => line.key));
          return [...cloudLines, ...current.filter(line => !cloudKeys.has(line.key))];
        });
      })
      .catch(() => {
        if (active) showNotice("云端收藏与购物车暂时无法同步，已保留本机数据");
      });

    return () => { active = false; };
  }, [authReady, authSession?.user.id, catalogLoading, catalogProducts, cloudModeEnabled, hasCloudIdentity, showNotice]);

  useEffect(() => {
    if (!cloudModeEnabled || !authReady || !hasCloudIdentity || catalogLoading) return;

    let active = true;
    Promise.all([listAddresses(), listOrders()])
      .then(([remoteAddresses, remoteOrders]) => {
        if (!active) return;
        const cloudOrders = remoteOrders.map(order => apiOrderToDisplayOrder(order, catalogProducts));
        setAddresses(remoteAddresses);
        setOrders([
          ...cloudOrders,
          ...ORDERS.filter(demoOrder => !cloudOrders.some(order => order.id === demoOrder.id)),
        ]);
      })
      .catch(() => {
        if (active) showNotice("云端地址与订单暂时无法同步，已保留本机订单");
      });

    return () => { active = false; };
  }, [authReady, authSession?.user.id, catalogLoading, catalogProducts, cloudModeEnabled, hasCloudIdentity, showNotice]);

  const currentUser = authSession?.user;
  const profileIdentity: ProfileIdentity = {
    displayName: String(
      currentUser?.user_metadata?.display_name
      ?? currentUser?.user_metadata?.full_name
      ?? currentUser?.email?.split("@")[0]
      ?? "演示用户",
    ),
    email: currentUser?.email,
    avatarUrl: String(
      currentUser?.user_metadata?.avatar_url
      ?? "https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=120&h=120&fit=crop&auto=format",
    ),
    isDemo: presentationDemo || !cloudModeEnabled,
  };

  const handleSignOut = async () => {
    try {
      await signOutSupabase();
      setAuthSession(null);
      showNotice("已退出登录");
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "退出失败，请重试");
    }
  };

  const goTab = (t: MainTab) => {
    if (t === "profile") setProfileInitialSection(0);
    setTab(t);
    clearRoute();
    if (t !== "create") setCreateTemplate(null);
  };
  const goProfileOrders = () => {
    setProfileInitialSection(1);
    setTab("profile");
    clearRoute();
  };
  const goCustomize = (item: ProductItem) => {
    setCreateTemplate(item);
    setTab("create");
    clearRoute();
  };
  const goCheckout = (items: ProductItem[], source?: string) => {
    pushRoute({ view: "checkout", data: { items, source } });
  };
  const findProduct = (id: number) => catalogProducts.find(product => product.id === id);
  const toggleSave = async (id: number) => {
    const removing = savedIds.has(id);
    const product = findProduct(id);
    setSavedIds(s => {
      const n = new Set(s);
      if (removing) n.delete(id);
      else n.add(id);
      return n;
    });
    if (!product?.remoteId || !cloudModeEnabled || !hasCloudIdentity) {
      showNotice(removing ? "已取消收藏（仅保存在本机）" : "已加入收藏（仅保存在本机）");
      return;
    }
    try {
      await (removing ? removeFavorite(product.remoteId) : addFavorite(product.remoteId));
      showNotice(removing ? "已取消收藏并同步" : "已加入收藏并同步");
    } catch {
      setSavedIds(current => {
        const next = new Set(current);
        if (removing) next.add(id);
        else next.delete(id);
        return next;
      });
      showNotice("收藏同步失败，操作已撤销，请稍后重试");
    }
  };
  const addToCart = async (item: ProductItem) => {
    const variant = item.selectedVariant;
    if (item.variants?.length && !variant) {
      showNotice("请先选择颜色、尺码等商品规格");
      pushRoute({ view: "productDetail", data: item });
      return;
    }
    if (variant && variant.stock <= 0) {
      showNotice("当前规格暂时缺货");
      return;
    }
    const key = cartLineKey(item.id, variant?.id);
    if (cartLines.some(line => line.key === key)) {
      showNotice("该规格已在购物车中，可在购物车调整数量");
      return;
    }
    const line: CartLineState = { key, productId:item.id, variantId:variant?.id, quantity:1 };
    setCartLines(lines => [line, ...lines]);
    if (!item.remoteId || !cloudModeEnabled || !hasCloudIdentity) {
      showNotice("已加入购物车（仅保存在本机）");
      return;
    }
    try {
      const created = await addCartItem({ productId: item.remoteId, variantId: variant?.id, quantity: 1, customization: variant?.attributes });
      setCartLines(lines => lines.map(current => current.key === key ? { ...current, remoteCartId:created.id } : current));
      showNotice("已加入购物车并同步");
    } catch {
      setCartLines(lines => lines.filter(current => current.key !== key));
      showNotice("购物车同步失败，操作已撤销，请稍后重试");
    }
  };
  const removeFromCart = async (item: ProductItem) => {
    const key = item.cartLineId ?? cartLineKey(item.id, item.selectedVariant?.id);
    const previous = cartLines.find(line => line.key === key);
    if (!previous) return;
    setCartLines(lines => lines.filter(line => line.key !== key));
    if (!previous.remoteCartId || !cloudModeEnabled || !hasCloudIdentity) {
      showNotice("已移出购物车（仅保存在本机）");
      return;
    }
    try {
      await removeCartItem(previous.remoteCartId);
      showNotice("已移出购物车并同步");
    } catch {
      setCartLines(lines => lines.some(line => line.key === key) ? lines : [previous, ...lines]);
      showNotice("购物车同步失败，操作已撤销，请稍后重试");
    }
  };
  const updateCartQuantity = async (item: ProductItem, requestedQuantity: number) => {
    const key = item.cartLineId ?? cartLineKey(item.id, item.selectedVariant?.id);
    const previous = cartLines.find(line => line.key === key);
    if (!previous) return;
    const maxQuantity = Math.min(item.selectedVariant?.stock ?? 99, 99);
    const quantity = Math.max(1, Math.min(requestedQuantity, maxQuantity));
    if (quantity === previous.quantity) return;
    setCartLines(lines => lines.map(line => line.key === key ? { ...line, quantity } : line));
    if (!item.remoteId || !cloudModeEnabled || !hasCloudIdentity) return;
    try {
      const updated = previous.remoteCartId
        ? await updateCartItem(previous.remoteCartId, { quantity, customization:item.selectedVariant?.attributes })
        : await addCartItem({ productId:item.remoteId, variantId:item.selectedVariant?.id, quantity, customization:item.selectedVariant?.attributes });
      setCartLines(lines => lines.map(line => line.key === key ? { ...line, remoteCartId:updated.id } : line));
    } catch (caught) {
      setCartLines(lines => lines.map(line => line.key === key ? previous : line));
      showNotice(caught instanceof Error ? caught.message : "数量更新失败，已恢复原数量");
    }
  };
  const completeCreation = (payload: CreatedProductPayload) => {
    setCreatedProducts(items => [payload, ...items.filter(item => item.item.id !== payload.item.id)]);
    saveCreation(payload).catch(() => undefined);
    showNotice("作品已保存到我的创作");
    pushRoute({ view: "createdProduct", data: payload });
  };
  const createCheckoutAddress = async (input: Omit<ApiAddress, "id">) => {
    const created = await createAddress(input);
    setAddresses(current => [
      created,
      ...current
        .filter(address => address.id !== created.id)
        .map(address => created.is_default ? { ...address, is_default:false } : address),
    ]);
    showNotice("收货地址已保存到账号");
    return created;
  };
  const completeCheckout = async (
    order: DisplayOrder,
    items: ProductItem[],
    addressId: string,
    paymentMethod: "wechat" | "alipay",
  ) => {
    if (items.some(item => item.cartIssue)) {
      showNotice("购物车中有失效规格或库存不足，请先处理");
      return false;
    }
    if (items.some(item => item.variants?.length && !item.selectedVariant)) {
      showNotice("订单中有商品尚未选择规格，请返回商品详情选择");
      return false;
    }
    const remoteItems = items.filter(item => item.remoteId);
    if (cloudModeEnabled) {
      if (!hasCloudIdentity) {
        showNotice("登录状态已失效，请重新登录后提交订单");
        return false;
      }
      if (remoteItems.length !== items.length || remoteItems.length === 0) {
        showNotice("订单中包含尚未上架的演示商品，暂时无法提交");
        return false;
      }
      try {
        const created = await createOrderRecord({
          items: remoteItems.map(item => ({
            product_id: item.remoteId!,
            variant_id: item.selectedVariant?.id,
            quantity: item.quantity ?? 1,
            customization: { material:item.material, size:item.size, variant_name:item.selectedVariant?.name, ...(item.selectedVariant?.attributes || {}) },
          })),
          addressId,
          note: `支付偏好：${paymentMethod === "wechat" ? "微信支付" : "支付宝"}`,
        });
        const syncedOrder = apiOrderToDisplayOrder(created, catalogProducts);
        setOrders(existing => [syncedOrder, ...existing.filter(item => item.id !== syncedOrder.id)]);
        const purchasedKeys = new Set(items.map(item => item.cartLineId ?? cartLineKey(item.id, item.selectedVariant?.id)));
        setCartLines(lines => lines.filter(line => !purchasedKeys.has(line.key)));
        showNotice("订单已提交并同步，当前状态为待支付");
        replaceRoute({ view: "orderDetail", data: syncedOrder });
        return true;
      } catch (caught) {
        showNotice(caught instanceof Error ? caught.message : "订单提交失败，请稍后重试");
        return false;
      }
    }

    setOrders(existing => [order, ...existing.filter(item => item.id !== order.id)]);
    const purchasedKeys = new Set(items.map(item => item.cartLineId ?? cartLineKey(item.id, item.selectedVariant?.id)));
    setCartLines(lines => lines.filter(line => !purchasedKeys.has(line.key)));
    showNotice("已创建本机演示订单");
    replaceRoute({ view: "orderDetail", data: order });
    return true;
  };
  const cartItems = cartLines
    .map(line => {
      const product = catalogProducts.find(item => item.id === line.productId);
      const variant = product?.variants?.find(item => item.id === line.variantId);
      const selected = product && variant ? withSelectedVariant(product, variant) : product;
      const cartIssue: ProductItem["cartIssue"] = line.variantId && !variant
        ? "variant_unavailable"
        : variant && line.quantity > variant.stock ? "stock_shortage" : undefined;
      return selected ? { ...selected, cartLineId:line.key, remoteCartId:line.remoteCartId, quantity:line.quantity, cartIssue } : undefined;
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item));

  if (cloudModeEnabled && !presentationDemo && !authReady) {
    return (
      <div className="app-soft-ui min-h-screen flex justify-center items-start">
        <div className="app-soft-ui-shell flex h-screen w-full max-w-[414px] items-center justify-center overflow-hidden bg-background shadow-2xl">
          <div className="flex items-center gap-2 text-[13px] font-bold text-slate-500">
            <RefreshCw size={16} className="animate-spin" />
            正在恢复账号
          </div>
        </div>
      </div>
    );
  }

  if (cloudModeEnabled && !presentationDemo && !authSession) {
    return (
      <div className="app-soft-ui min-h-screen flex justify-center items-start bg-[#f1f1f0]">
        <div className="app-soft-ui-shell h-screen w-full max-w-[414px] overflow-hidden bg-background shadow-2xl">
          <AuthGate onSession={setAuthSession} />
        </div>
      </div>
    );
  }

  return (
    <div className="app-soft-ui min-h-screen flex justify-center items-start">
      <div className="app-soft-ui-shell w-full max-w-[414px] h-screen bg-background flex flex-col overflow-hidden relative"
        style={{fontFamily:"'Inter','Plus Jakarta Sans',system-ui,sans-serif"}}>

        {notice && (
          <div className="pointer-events-none absolute left-1/2 top-4 z-[100] flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full bg-slate-950/88 px-4 py-2.5 text-[12px] font-extrabold text-white shadow-[0_14px_32px_rgba(15,23,42,0.24)] backdrop-blur-xl">
            <CheckCircle2 size={15} className="text-teal-300" />
            {notice}
          </div>
        )}

        {/* sub-views render over main content, full screen */}
        {route?.view === "productDetail" && (
          <Suspense fallback={<AsyncPageFallback label="正在载入商品详情" />}>
            <ProductDetailPage
              key={route.data.id}
              item={route.data}
              customizable={getMarketMeta(route.data).resource === "支持定制"}
              creationCount={Math.max(getMarketMeta(route.data).customCount, route.data.remixes)}
              source={getMarketMeta(route.data).source}
              creatorImage={CREATOR_IMGS[route.data.creator] ?? CREATOR_IMGS["Zhang Wei"]}
              onBack={popRoute}
              onCustomize={item => goCustomize(item as ProductItem)}
              onAddToCart={item => addToCart(item as ProductItem)}
              onCheckout={items => goCheckout(items as ProductItem[], "product")}
              savedIds={savedIds}
              onToggleSave={toggleSave}
            />
          </Suspense>
        )}
        {route?.view === "createdProduct" && (
          <CreatedProductView
            payload={route.data}
            onBack={() => goTab("create")}
            onBuy={item => goCheckout([item], "created")}
            onStudio={() => goTab("studio")}
            onAddToCart={addToCart}
            inCart={cartIds.includes(route.data.item.id)}
          />
        )}
        {route?.view === "contentDetail" && (
          <ContentDetailView
            item={route.data}
            onBack={popRoute}
            onProduct={item => pushRoute({ view: "productDetail", data: item })}
            onCustomize={goCustomize}
            onBuy={item => goCheckout([item], "content")}
          />
        )}
        {route?.view === "creatorDetail" && (
          <CreatorDetailView
            item={route.data}
            onBack={popRoute}
            onProduct={item => pushRoute({ view: "productDetail", data: item })}
            onContent={item => pushRoute({ view: "contentDetail", data: item })}
            onCustomize={goCustomize}
          />
        )}
        {route?.view === "orderDetail" && (
          <Suspense fallback={<AsyncPageFallback label="正在载入订单详情" />}>
            <OrderDetailPage
              order={route.data}
              onBack={goProfileOrders}
              onSupport={() => showNotice("在线客服已接入，请描述你的问题")}
              onShare={() => showNotice("订单分享链接已准备")}
              onBuyAgain={() => {
                const currentOrder = route.data;
                const lineItems = (currentOrder.lines ?? []).flatMap(line => {
                  const product = line.productId ? catalogProducts.find(item => item.id === line.productId) : undefined;
                  if (!product) return [];
                  const variant = line.variantId ? product.variants?.find(item => item.id === line.variantId) : undefined;
                  if (line.variantId && !variant) return [];
                  const selected = variant ? withSelectedVariant(product, variant) : product;
                  return [{ ...selected, quantity:line.quantity }];
                });
                const repeatItems = lineItems.length ? lineItems : (currentOrder.itemIds ?? [])
                  .map(id => catalogProducts.find(product => product.id === id))
                  .filter((item): item is ProductItem => Boolean(item));
                if (repeatItems.length) goCheckout(repeatItems, "reorder");
                else goTab("market");
              }}
            />
          </Suspense>
        )}
        {route?.view === "checkout" && (
          <Suspense fallback={<AsyncPageFallback label="正在载入结算页面" />}>
            <CheckoutPage
              payload={route.data}
              fallbackItem={PRODUCTS[0]}
              addresses={addresses}
              onBack={popRoute}
              onDone={(order, addressId, paymentMethod) => completeCheckout(order, route.data.items, addressId, paymentMethod)}
              onCustomize={item => goCustomize(item as ProductItem)}
              onCreateAddress={createCheckoutAddress}
            />
          </Suspense>
        )}

        {/* Keep the current tab mounted behind detail views so return restores its exact state. */}
        <div className={`${route === null ? "flex" : "hidden"} min-h-0 flex-1 flex-col`}>
            <div className="flex-1 overflow-hidden relative">
              {tab === "discover" && (
                <DiscoverPage
                  products={catalogProducts}
                  onNavigate={goTab}
                  onDetail={item => pushRoute({ view: "productDetail", data: item })}
                  onCustomize={goCustomize}
                  onCreatorDetail={item => pushRoute({ view: "creatorDetail", data: item })}
                />
              )}
              {tab === "create" && (
                <CreatePage onComplete={completeCreation} template={selectedCreateTemplate} products={catalogProducts} />
              )}
              {tab === "studio"  && (
                <DisplayPage
                  createdProducts={createdProducts}
                  cartItems={cartItems}
                  cartIds={cartIds}
                  onNavigate={goTab}
                  onAddToCart={addToCart}
                  onBuy={items => goCheckout(items, "studio")}
                />
              )}
              {tab === "market"  && (
                <ResourceMarketplacePage
                  products={catalogProducts}
                  catalogLoading={catalogLoading}
                  merchantStore={merchantStore}
                  canReviewStores={authSession?.user.app_metadata?.role === "admin"}
                  onStoreChanged={refreshMerchantStore}
                  onRefreshCatalog={loadCatalog}
                  onDetail={item => pushRoute({ view: "productDetail", data: item })}
                  onNavigate={goTab}
                  onCustomize={goCustomize}
                  onCheckout={items => goCheckout(items, "market")}
                  savedIds={savedIds}
                  onToggleSave={toggleSave}
                  cartIds={cartIds}
                  cartItems={cartItems}
                  onAddToCart={addToCart}
                  onRemoveFromCart={removeFromCart}
                  onQuantityChange={updateCartQuantity}
                />
              )}
              {tab === "profile" && (
                <ProfilePage
                  orders={orders}
                  createdProducts={createdProducts}
                  products={catalogProducts}
                  initialSection={profileInitialSection}
                  onOrder={order => pushRoute({ view: "orderDetail", data: order })}
                  onCustomize={goCustomize}
                  onNavigate={goTab}
                  savedIds={savedIds}
                  onToggleSave={toggleSave}
                  identity={profileIdentity}
                  onSignOut={() => void handleSignOut()}
                />
              )}
            </div>
            <BottomNav active={tab} onNavigate={goTab} cartCount={cartItems.reduce((sum, item) => sum + (item.quantity ?? 1), 0)} />
        </div>
      </div>
    </div>
  );
}
