import { useEffect, useState } from "react";
import {
  BookOpen,
  ChevronLeft,
  CircleCheckBig,
  Clock,
  Gem,
  Gift,
  Heart,
  Layers,
  LoaderCircle,
  MapPin,
  MessageSquare,
  Package,
  Paintbrush,
  Palette,
  PenLine,
  Ruler,
  RefreshCw,
  Settings,
  Share2,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Star,
  Store,
  X,
} from "lucide-react";
import type { ProductVariant } from "../features/catalog/types";
import type { ProductCommerceDetail } from "../features/catalog/types";
import { getProductCommerceDetail } from "../features/catalog/api";
import { ProductTemplateDetailIntro } from "./ProductTemplateDetailIntro";

const ACTION_GRADIENT = "linear-gradient(135deg,#090909 0%,#242424 100%)";

export type ProductDetailItem = {
  id: number;
  title: string;
  type: string;
  creator: string;
  price: string;
  remixes: number;
  rating: number;
  reviews: number;
  material: string;
  size: string;
  tag: string;
  story: string;
  img: string;
  remoteId?: string;
  priceVersion?: string;
  variants?: ProductVariant[];
  variantCount?: number;
  selectedVariant?: ProductVariant;
  quantity?: number;
};

type ProductDetailPageProps = {
  item: ProductDetailItem;
  customizable: boolean;
  creationCount: number;
  source: string;
  creatorImage: string;
  onBack: () => void;
  onCustomize: (item: ProductDetailItem) => void;
  onAddToCart: (item: ProductDetailItem) => void;
  onCheckout: (items: ProductDetailItem[]) => void;
  savedIds: Set<number>;
  onToggleSave: (id: number) => void;
};

function withSelectedVariant(item: ProductDetailItem, variant: ProductVariant): ProductDetailItem {
  const attributes = Object.values(variant.attributes || {}).filter(Boolean).join(" / ");
  return {
    ...item,
    selectedVariant: variant,
    priceVersion:variant.price_version,
    price: `¥${Number(variant.price).toLocaleString("zh-CN")}`,
    size: attributes || variant.name,
  };
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "undefined";
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const record=value as Readonly<Record<string,unknown>>;
  return `{${Object.keys(record).sort().map(key=>`${JSON.stringify(key)}:${canonical(record[key])}`).join(",")}}`;
}

function commerceDetailAuthority(detail: ProductCommerceDetail): string {
  return canonical({
    product:detail.product,
    variantTotal:detail.variants.total,
    commerce:{
      delivery_min_days:detail.commerce.delivery_min_days,delivery_max_days:detail.commerce.delivery_max_days,
      after_sales_summary:detail.commerce.after_sales_summary,shipping_method:detail.commerce.shipping_method,
      shipping_fee:detail.commerce.shipping_fee,price_version:detail.commerce.price_version,
      price_updated_at:detail.commerce.price_updated_at,
    },
    reviewAverage:detail.reviews.average,reviewTotal:detail.reviews.total,
  });
}

export function ProductDetailPage({
  item,
  customizable,
  creationCount,
  source,
  creatorImage,
  onBack,
  onCustomize,
  onAddToCart,
  onCheckout,
  savedIds,
  onToggleSave,
}: ProductDetailPageProps) {
  const [scene, setScene] = useState(0);
  const [followed, setFollowed] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [shared, setShared] = useState(false);
  const [commerceDetail,setCommerceDetail] = useState<ProductCommerceDetail | null>(null);
  const [commerceState,setCommerceState] = useState<"idle" | "loading" | "ready" | "error">(
    () => item.remoteId ? "loading" : "idle",
  );
  const [commerceError,setCommerceError] = useState("");
  const [commerceRevision,setCommerceRevision] = useState(0);
  const [variantPageState,setVariantPageState] = useState<"idle" | "loading" | "error">("idle");
  const [variantPageError,setVariantPageError] = useState("");
  const [variantPageHistory,setVariantPageHistory] = useState<ProductCommerceDetail["variants"][]>([]);

  useEffect(() => {
    if (!item.remoteId) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setCommerceState("loading");
      setCommerceError("");
    });
    void getProductCommerceDetail(item.remoteId,{ variantLimit:20,reviewLimit:6 }).then(result => {
      if (!active) return;
      setCommerceDetail(result);
      setCommerceState("ready");
      setVariantPageState("idle");
      setVariantPageError("");
      setVariantPageHistory([]);
    }).catch(caught => {
      if (!active) return;
      setCommerceDetail(null);
      setCommerceState("error");
      setCommerceError(caught instanceof Error ? caught.message : "商品实时信息暂时无法加载");
    });
    return () => { active = false; };
  },[commerceRevision,item.remoteId]);

  const currentCommerceDetail = commerceDetail?.product.id === item.remoteId ? commerceDetail : null;
  const variants = currentCommerceDetail?.variants.items ?? item.variants ?? [];
  const [selectedVariantId, setSelectedVariantId] = useState(
    () => variants.find(variant => variant.stock > 0)?.id ?? variants[0]?.id ?? "",
  );

  useEffect(() => {
    let active=true;
    queueMicrotask(()=>{
      if(!active)return;
      setScene(0);
      setCheckoutOpen(false);
    });
    return()=>{active=false;};
  }, [item.id]);

  const activeVariantId = variants.some(variant => variant.id === selectedVariantId)
    ? selectedVariantId
    : variants.find(variant => variant.stock > 0)?.id ?? variants[0]?.id ?? "";
  const selectedVariant = variants.find(variant => variant.id === activeVariantId);
  const authoritativeItem: ProductDetailItem = currentCommerceDetail ? {
    ...item,
    price:`¥${Number(currentCommerceDetail.product.base_price).toLocaleString("zh-CN")}`,
    priceVersion:currentCommerceDetail.commerce.price_version,
    variants,
    variantCount:currentCommerceDetail.variants.total,
  } : item;
  const purchaseItem = selectedVariant ? withSelectedVariant(authoritativeItem, selectedVariant) : authoritativeItem;
  const selectedVariantDetails = selectedVariant
    ? Object.values(selectedVariant.attributes || {}).filter(Boolean).join(" · ") || selectedVariant.name
    : "";
  const commercePending = Boolean(item.remoteId) && commerceState !== "ready";
  const soldOut = commercePending || (variants.length > 0 && (!selectedVariant || selectedVariant.stock <= 0));
  const purchaseLabel = commercePending
    ? commerceState === "error" ? "请重试核验" : "核验中"
    : soldOut ? "规格缺货" : customizable ? "购买成品" : "立即购买";
  const liked = savedIds.has(item.id);
  const startTemplateCreation = () => onCustomize(purchaseItem);
  const retryCommerceDetail = () => {
    setCommerceDetail(null);
    setCommerceState("loading");
    setCommerceRevision(value => value+1);
  };
  const loadMoreVariants = () => {
    if (!item.remoteId || !currentCommerceDetail?.variants.next_cursor || variantPageState === "loading") return;
    const cursor = currentCommerceDetail.variants.next_cursor;
    setVariantPageState("loading");
    setVariantPageError("");
    void getProductCommerceDetail(item.remoteId,{ variantCursor:cursor,variantLimit:20,reviewLimit:6 }).then(page => {
      const current = currentCommerceDetail;
      if (current.product.id !== item.remoteId || current.variants.next_cursor !== cursor
        || page.product.id !== item.remoteId || commerceDetailAuthority(page) !== commerceDetailAuthority(current)) {
        throw new Error("商品规格权威范围已变化，请重新读取详情");
      }
      const loaded = new Set([
        ...variantPageHistory.flatMap(historyPage=>historyPage.items.map(variant=>variant.id)),
        ...current.variants.items.map(variant => variant.id),
      ]);
      const retainedCount=variantPageHistory.reduce((count,historyPage)=>count+historyPage.items.length,0)
        + current.variants.items.length + page.variants.items.length;
      if (page.variants.items.some(variant => loaded.has(variant.id) || variant.product_id !== item.remoteId)
        || (page.variants.next_cursor !== null && page.variants.next_cursor === cursor)
        || retainedCount > current.variants.total
        || (page.variants.next_cursor !== null && retainedCount >= current.variants.total)
        || (page.variants.next_cursor === null && retainedCount !== current.variants.total)) {
        throw new Error("商品规格续页包含重复记录或游标未推进");
      }
      setCommerceDetail({ ...current,variants:{
        total:current.variants.total,
        items:page.variants.items,
        next_cursor:page.variants.next_cursor,
      } });
      setVariantPageHistory(history=>[...history,current.variants]);
      setVariantPageState("idle");
    }).catch(caught => {
      setVariantPageState("error");
      setVariantPageError(caught instanceof Error ? caught.message : "商品规格续页暂时无法加载");
    });
  };
  const showPreviousVariants = () => {
    const previous=variantPageHistory.at(-1);
    if (!previous || !currentCommerceDetail || variantPageState === "loading") return;
    setCommerceDetail({ ...currentCommerceDetail,variants:previous });
    setVariantPageHistory(history=>history.slice(0,-1));
    setVariantPageState("idle");
    setVariantPageError("");
  };

  const isOutdoorProduct = ["服装", "滑雪服", "滑雪板"].includes(item.type);
  const isJewelryProduct = ["戒指", "项链", "手链", "耳饰", "吊坠"].includes(item.type);
  const scenes = isOutdoorProduct
    ? ["场景效果", "细节特写", "材质效果", "户外搭配"]
    : ["佩戴效果", "细节特写", "材质效果", "礼物场景"];
  const sceneImages = isOutdoorProduct
    ? [
        item.img,
        item.img.replace("w=600&h=700", "w=800&h=800").replace("fit=crop", "fit=crop&crop=entropy"),
        "https://images.unsplash.com/photo-1518602164578-cd0074062767?w=800&h=800&fit=crop&auto=format",
        "https://images.unsplash.com/photo-1551524559-8af4e6624178?w=800&h=800&fit=crop&auto=format",
      ]
    : [
        item.img,
        item.img.replace("w=600&h=700", "w=800&h=800").replace("fit=crop", "fit=crop&crop=entropy"),
        "https://images.unsplash.com/photo-1611652022419-a9419f74343d?w=800&h=800&fit=crop&auto=format",
        "https://images.unsplash.com/photo-1549465220-1a8b9238cd48?w=800&h=800&fit=crop&auto=format",
      ];

  const customItems = isOutdoorProduct
    ? [
        { label: "面料", Icon: Layers, desc: item.material },
        { label: "尺码", Icon: Ruler, desc: item.size },
        { label: "配色", Icon: Palette, desc: "主色 / 辅色 / 拼接" },
        { label: "图案", Icon: Paintbrush, desc: "背部 / 袖口 / 板面" },
        { label: "标识", Icon: PenLine, desc: "名字 / 编号 / 队伍" },
        { label: "场景", Icon: MapPin, desc: "雪场 / 户外 / 通勤" },
      ]
    : isJewelryProduct
      ? [
          { label: "材质", Icon: Gem, desc: item.material },
          { label: "尺寸", Icon: Ruler, desc: item.size },
          { label: "刻字", Icon: PenLine, desc: "名字 / 日期 / 暗号" },
          { label: "图案", Icon: Paintbrush, desc: "AI 重绘或上传" },
          { label: "风格", Icon: Palette, desc: "极简 / 复古 / 可爱" },
          { label: "场景", Icon: Gift, desc: "日常 / 礼物 / 纪念" },
        ]
      : [
          { label: "材质", Icon: Layers, desc: item.material },
          { label: "规格", Icon: Ruler, desc: item.size },
          { label: "配色", Icon: Palette, desc: "主色 / 辅色" },
          { label: "图案", Icon: Paintbrush, desc: "AI 重绘或上传" },
          { label: "文字", Icon: PenLine, desc: "名字 / 缩写 / 日期" },
          { label: "场景", Icon: Gift, desc: "通勤 / 礼物 / 日常" },
        ];

  const productInfo: [typeof Clock, string, string][] = !customizable
    ? [
        [Clock, "发货周期", "2–5 工作日"],
        [Settings, "商品状态", "成品设计 · 选择规格购买"],
        [ShieldCheck, "售后政策", "质量问题支持售后处理"],
        [Package, "发货方式", "顺丰包邮"],
      ]
    : isOutdoorProduct
      ? [
          [Clock, "制作周期", "10–18 工作日"],
          [Settings, "工艺", item.type === "滑雪板" ? "热转印板面 · 防护覆膜" : "数码印花 · 防水压胶"],
          [ShieldCheck, "修改政策", "确认打样前可修改"],
          [Package, "发货方式", "顺丰大件 / 保价寄送"],
        ]
      : isJewelryProduct
        ? [
            [Clock, "制作周期", "7–14 工作日"],
            [Settings, "工艺", "蜡模精铸 · 手工抛光"],
            [ShieldCheck, "修改政策", "确认制作前可修改"],
            [Package, "发货方式", "顺丰包邮 · 保价寄送"],
          ]
        : [
            [Clock, "制作周期", "5–12 工作日"],
            [Settings, "工艺", "数字打样 · 定制装配"],
            [ShieldCheck, "修改政策", "确认打样前可修改"],
            [Package, "发货方式", "顺丰包邮"],
          ];

  const reviews = isOutdoorProduct
    ? [
        { name: "@雪场日记", score: 5, text: `${item.title}的实物配色和预览很接近，图案位置也按需求调整好了。`, date: "2026-07-06" },
        { name: "@Northbound", score: 5, text: "尺码建议很准确，定制沟通过程清楚，雪场拍摄效果很好。", date: "2026-06-28" },
        { name: "@周末户外", score: 4, text: "打样确认很直观，制作周期符合预期，希望后续增加更多面料选项。", date: "2026-06-16" },
      ]
    : isJewelryProduct
      ? [
          { name: "@纪念礼物", score: 5, text: `${item.title}的细节比效果图更精致，刻字清晰，佩戴也很舒服。`, date: "2026-07-08" },
          { name: "@银饰控", score: 5, text: "材质和尺寸都符合预期，AI 生成的方案一次就确认了。", date: "2026-07-02" },
          { name: "@设计爱好者", score: 4, text: "设计很有辨识度，等待周期稍长，但成品值得。", date: "2026-06-21" },
        ]
      : [
          { name: "@生活方式研究所", score: 5, text: `${item.title}的颜色和图案还原度很好，日常使用很协调。`, date: "2026-07-05" },
          { name: "@礼物清单", score: 5, text: "从模板修改到确认很顺畅，送礼效果不错。", date: "2026-06-29" },
          { name: "@简约控", score: 4, text: "定制选项足够清楚，希望后续增加更多规格。", date: "2026-06-18" },
        ];

  const displayedProductInfo: [typeof Clock,string,string][] = currentCommerceDetail ? [
    [Clock,customizable ? "制作周期" : "发货周期",`${currentCommerceDetail.commerce.delivery_min_days}–${currentCommerceDetail.commerce.delivery_max_days} 天`],
    [Settings,"价格库存","服务端实时核验"],
    [ShieldCheck,"售后政策",currentCommerceDetail.commerce.after_sales_summary],
    [Package,"发货方式",`${currentCommerceDetail.commerce.shipping_method} · ${currentCommerceDetail.commerce.shipping_fee > 0 ? `运费 ¥${currentCommerceDetail.commerce.shipping_fee.toLocaleString("zh-CN")}` : "包邮"}`],
  ] : productInfo;
  const displayedReviews = currentCommerceDetail ? currentCommerceDetail.reviews.items.map(review => ({
    name:review.reviewer_name,
    score:Math.max(1,Math.min(5,Math.round(review.rating))),
    text:review.body,
    date:new Intl.DateTimeFormat("zh-CN",{ year:"numeric",month:"2-digit",day:"2-digit" }).format(new Date(review.published_at)),
  })) : item.remoteId ? [] : reviews;
  const displayedRating = currentCommerceDetail?.reviews.average ?? item.rating;
  const displayedReviewTotal = currentCommerceDetail?.reviews.total ?? item.reviews;

  return (
    <div className="h-full flex flex-col overflow-hidden bg-background">
      <div className="relative flex-shrink-0" style={{ height: 320 }}>
        <img src={sceneImages[scene]} alt={scenes[scene]} className="h-full w-full object-cover transition-all duration-300" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-black/20" />

        <button onClick={onBack} aria-label="返回上一页" className="absolute left-4 top-12 flex h-9 w-9 items-center justify-center rounded-full bg-white/90 shadow-sm backdrop-blur-sm">
          <ChevronLeft size={18} />
        </button>
        <div className="absolute right-4 top-12 flex gap-2">
          <button onClick={() => onToggleSave(item.id)} aria-label={liked ? "取消收藏" : "收藏商品"} className="flex h-9 w-9 items-center justify-center rounded-full bg-white/90 shadow-sm backdrop-blur-sm transition-transform active:scale-90">
            <Heart size={16} className={liked ? "fill-red-500 text-red-500" : "text-gray-600"} />
          </button>
          <button onClick={() => { setShared(true); window.setTimeout(() => setShared(false), 1800); }} aria-label="分享商品" className="flex h-9 w-9 items-center justify-center rounded-full bg-white/90 shadow-sm backdrop-blur-sm transition-transform active:scale-90">
            <Share2 size={16} className={shared ? "text-teal-600" : "text-gray-600"} />
          </button>
        </div>
        {shared && <div className="absolute right-4 top-[92px] rounded-full bg-white/95 px-3 py-1.5 text-[11px] font-bold text-teal-700 shadow-sm">分享信息已准备</div>}
        <div className="absolute left-4 top-[96px] flex items-center gap-1.5 rounded-full bg-black/45 px-3 py-1.5 text-[10px] font-extrabold text-white backdrop-blur-md">
          {customizable && <Sparkles size={11} />}
          {customizable ? "AI 创作模板" : "成品设计 · 直接购买"}
        </div>
        <div className="absolute inset-x-0 bottom-4 flex justify-center gap-1.5 px-5">
          {scenes.map((label, index) => (
            <button
              key={label}
              onClick={() => setScene(index)}
              aria-pressed={index === scene}
              className="rounded-full px-3 py-1 text-[10px] font-bold transition-all"
              style={index === scene
                ? { background: "rgba(255,255,255,0.95)", color: "#1E293B" }
                : { background: "rgba(255,255,255,0.25)", color: "rgba(255,255,255,0.85)", backdropFilter: "blur(8px)" }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="scrollbar-hide flex-1 overflow-y-auto">
        <div className="border-b border-border bg-card px-5 pb-4 pt-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="mb-0.5 text-[11px] text-muted-foreground">{item.type} · {item.material} · {item.size}</p>
              <h1 className="text-[22px] font-extrabold leading-tight" style={{ fontFamily: "'Plus Jakarta Sans',sans-serif" }}>{item.title}</h1>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <div className="flex gap-0.5">
                  {Array.from({ length: 5 }).map((_, index) => (
                    <Star key={index} size={11} fill={index < Math.floor(displayedRating) ? "#F59E0B" : "#E5E7EB"} className={index < Math.floor(displayedRating) ? "text-amber-400" : "text-gray-200"} />
                  ))}
                </div>
                <span className="text-[12px] font-bold">{displayedRating}</span>
                <span className="text-[11px] text-muted-foreground">({displayedReviewTotal} 评价)</span>
                <span className="text-muted-foreground">·</span>
                <span className="text-[11px] text-muted-foreground">{customizable ? `${creationCount} 次创作` : "成品直购"}</span>
              </div>
            </div>
            <div className="flex-shrink-0 text-right">
              <p className="text-[28px] font-extrabold leading-none" style={{ background: ACTION_GRADIENT, WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent" }}>{purchaseItem.price}</p>
              <p className="mt-0.5 text-[10px] text-muted-foreground">{selectedVariant ? "当前规格" : customizable ? "基础价格" : "销售价格"}</p>
              {item.remoteId && <p className={`mt-1 text-[9px] font-extrabold ${commerceState === "ready" ? "text-emerald-600" : commerceState === "error" ? "text-amber-600" : "text-slate-400"}`}>{commerceState === "ready" ? "实时信息已核验" : commerceState === "error" ? "实时信息待重试" : "正在核验实时信息"}</p>}
            </div>
          </div>
          <div className="mt-3 flex gap-2">
            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-bold text-slate-700">{customizable ? "AI 可定制" : "仅支持直购"}</span>
            {item.tag && <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-bold text-slate-600">{item.tag}</span>}
            <span className="rounded-full bg-slate-950 px-2.5 py-1 text-[10px] font-bold text-white">可生产实体</span>
          </div>
        </div>

        <div className="space-y-4 px-5 pb-32 pt-4">
          <ProductTemplateDetailIntro customizable={customizable} creationCount={creationCount} options={customItems.map(option => option.label)} onStartCreate={startTemplateCreation} />

          {variants.length > 0 && (
            <section className="rounded-2xl border border-border bg-card p-4 shadow-sm" aria-labelledby="variant-heading">
              <div className="mb-3 flex items-center justify-between gap-3">
                <div>
                  <h2 id="variant-heading" className="text-[14px] font-extrabold text-slate-950">选择商品规格</h2>
                  <p className="mt-0.5 text-[11px] text-slate-500">价格与库存会随规格更新</p>
                </div>
                {selectedVariant && <span className={`rounded-full px-2.5 py-1 text-[10px] font-extrabold ${selectedVariant.stock > 0 ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-600"}`}>{selectedVariant.stock > 0 ? `库存 ${selectedVariant.stock}` : "缺货"}</span>}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {variants.map(variant => {
                  const active = variant.id === activeVariantId;
                  const details = Object.values(variant.attributes || {}).filter(Boolean).join(" / ");
                  return (
                    <button key={variant.id} type="button" onClick={() => setSelectedVariantId(variant.id)} disabled={variant.stock <= 0} aria-pressed={active} aria-label={`选择规格 ${variant.name}`} className={`rounded-[14px] border p-3 text-left transition-all ${active ? "border-teal-400 bg-teal-50 ring-2 ring-teal-100" : "border-slate-200 bg-white"} disabled:cursor-not-allowed disabled:opacity-45`}>
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-[12px] font-extrabold text-slate-900">{variant.name}</span>
                        <span className="text-[11px] font-extrabold text-teal-600">¥{Number(variant.price).toLocaleString("zh-CN")}</span>
                      </div>
                      <p className="mt-1 truncate text-[10px] text-slate-500">{details || variant.sku || "标准规格"}</p>
                      <p className="mt-1 text-[10px] font-bold text-slate-400">{variant.stock > 0 ? `剩余 ${variant.stock} 件` : "暂时缺货"}</p>
                    </button>
                  );
                })}
              </div>
              {currentCommerceDetail && (variantPageHistory.length > 0 || currentCommerceDetail.variants.next_cursor) && (
                <div className="mt-3 rounded-xl bg-slate-50 p-3" role={variantPageState === "error" ? "alert" : "status"} aria-live="polite">
                  <p className={`text-[10px] font-semibold ${variantPageState === "error" ? "text-rose-600" : "text-slate-500"}`}>
                    {variantPageState === "error" ? variantPageError : `第 ${variantPageHistory.length+1} 页 · 本页 ${variants.length} 个 / 共 ${currentCommerceDetail.variants.total} 个真实规格`}
                  </p>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <button type="button" onClick={showPreviousVariants} disabled={variantPageHistory.length === 0 || variantPageState === "loading"} aria-label="返回上一页商品规格" className="min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-[11px] font-extrabold text-slate-700 disabled:opacity-40">上一页规格</button>
                    <button
                      type="button"
                      onClick={loadMoreVariants}
                      disabled={!currentCommerceDetail.variants.next_cursor || variantPageState === "loading"}
                      aria-label={variantPageState === "error" ? "重试当前商品规格页" : "读取下一页商品规格"}
                      className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-slate-950 px-3 text-[11px] font-extrabold text-white disabled:opacity-50"
                    >
                      {variantPageState === "loading" && <LoaderCircle size={12} className="animate-spin" />}
                      {variantPageState === "error" ? "重试当前规格页" : variantPageState === "loading" ? "正在读取…" : "下一页规格"}
                    </button>
                  </div>
                </div>
              )}
              {selectedVariant?.sku && <p className="mt-3 text-[10px] text-slate-400">SKU：{selectedVariant.sku}</p>}
            </section>
          )}

          <div className="flex items-center gap-3 rounded-2xl border border-border bg-card p-3.5 shadow-sm">
            <div className="h-11 w-11 flex-shrink-0 overflow-hidden rounded-xl"><img src={creatorImage} alt={item.creator} className="h-full w-full object-cover" /></div>
            <div className="min-w-0 flex-1">
              <p className="text-[14px] font-bold">{source}</p>
              <div className="mt-0.5 flex items-center gap-1">
                <Store size={10} className="text-slate-500" />
                <span className="text-[11px] font-semibold text-slate-500">认证店铺</span>
                <span className="mx-1 text-border">·</span>
                <span className="text-[11px] text-muted-foreground">{customizable ? `${creationCount} 次创作` : "提供成品购买"}</span>
              </div>
            </div>
            <button onClick={() => setFollowed(value => !value)} className="flex-shrink-0 rounded-xl px-4 py-2 text-[12px] font-bold transition-all" style={followed ? { background: "#F3F4F6", color: "#9CA3AF" } : { background: ACTION_GRADIENT, color: "#fff" }}>{followed ? "已关注" : "关注"}</button>
          </div>

          <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
            <div className="mb-2.5 flex items-center gap-1.5"><BookOpen size={13} className="text-blue-500" /><h3 className="text-[14px] font-bold">设计故事</h3></div>
            <p className="text-[13px] leading-relaxed text-muted-foreground">{item.story}</p>
          </div>

          <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-1.5"><Package size={13} className="text-blue-500" /><h3 className="text-[14px] font-bold">{customizable ? "制作与服务" : "购买与服务"}</h3></div>
              <div className="flex items-center gap-1.5 rounded-xl px-2.5 py-1" style={{ background: "linear-gradient(135deg,#EEF2FF,#F0FDF4)" }}><ShieldCheck size={11} className="text-emerald-600" /><span className="text-[11px] font-bold text-emerald-700">{customizable ? "安心定制" : "正品保障"}</span></div>
            </div>
            {item.remoteId && commerceState !== "ready" && (
              <div className={`mb-3 flex items-center justify-between gap-3 rounded-xl px-3 py-2 text-[10px] font-bold ${commerceState === "error" ? "bg-amber-50 text-amber-700" : "bg-slate-50 text-slate-500"}`} data-testid="product-commerce-status">
                <span className="flex items-center gap-1.5">{commerceState === "loading" && <LoaderCircle size={12} className="animate-spin" />}{commerceState === "error" ? commerceError : "正在读取服务端履约承诺"}</span>
                {commerceState === "error" && <button onClick={retryCommerceDetail} className="flex flex-shrink-0 items-center gap-1"><RefreshCw size={11} />重试</button>}
              </div>
            )}
            <div className="space-y-2.5">
              {displayedProductInfo.map(([Icon, key, value]) => (
                <div key={key} className="flex items-center gap-3"><Icon size={14} className="w-5 flex-shrink-0 text-teal-600" /><span className="w-16 flex-shrink-0 text-[12px] text-muted-foreground">{key}</span><span className="text-[12px] font-semibold text-foreground">{value}</span></div>
              ))}
              <div className="flex items-center gap-3"><Gem size={14} className="w-5 flex-shrink-0 text-teal-600" /><span className="w-16 flex-shrink-0 text-[12px] text-muted-foreground">材质</span><span className="text-[12px] font-semibold text-foreground">{item.material}</span></div>
            </div>
          </div>

          <div>
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-1.5"><MessageSquare size={13} className="text-blue-500" /><h3 className="text-[14px] font-bold">用户评价</h3></div>
              <div className="flex items-center gap-1.5"><div className="flex gap-0.5">{Array.from({ length: 5 }).map((_, index) => <Star key={index} size={10} fill={index < Math.floor(displayedRating) ? "#F59E0B" : "#E5E7EB"} className={index < Math.floor(displayedRating) ? "text-amber-400" : "text-gray-200"} />)}</div><span className="text-[12px] font-bold">{displayedRating}</span></div>
            </div>
            <div className="space-y-3">
              {displayedReviews.map(review => (
                <div key={`${review.name}-${review.date}`} className="rounded-2xl border border-border bg-card p-3.5 shadow-sm">
                  <div className="mb-2 flex items-center justify-between"><span className="text-[13px] font-semibold">{review.name}</span><div className="flex gap-0.5">{Array.from({ length: review.score }).map((_, index) => <Star key={index} size={10} fill="#F59E0B" className="text-amber-400" />)}</div></div>
                  <p className="text-[12px] leading-relaxed text-muted-foreground">{review.text}</p><p className="mt-2 text-[10px] text-muted-foreground">{review.date}</p>
                </div>
              ))}
              {item.remoteId && commerceState === "loading" && <div className="flex items-center justify-center gap-2 rounded-2xl border border-border bg-card p-4 text-[11px] font-bold text-slate-500"><LoaderCircle size={13} className="animate-spin" />正在核验真实评价</div>}
              {commerceState === "ready" && displayedReviews.length === 0 && <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-4 text-center text-[11px] font-bold text-slate-500">暂无已核验评价，评价数据不会使用虚构内容填充。</div>}
            </div>
          </div>
        </div>
      </div>

      <div className="flex-shrink-0 border-t border-border bg-card/95 px-5 pb-6 pt-3 backdrop-blur-2xl">
        <div className={`grid gap-2 ${customizable ? "grid-cols-[1fr_44px_92px]" : "grid-cols-[44px_1fr]"}`}>
          {customizable && (
            <button onClick={startTemplateCreation} className="flex h-12 min-w-0 items-center justify-center gap-1.5 rounded-[15px] bg-slate-950 px-3 text-[12px] font-extrabold text-white shadow-[0_10px_22px_rgba(0,0,0,0.16)]"><Sparkles size={14} /> 开始创作</button>
          )}
          <button onClick={() => onAddToCart(purchaseItem)} disabled={soldOut} className="flex h-12 items-center justify-center rounded-[15px] bg-white text-slate-600 ring-1 ring-slate-200 disabled:cursor-not-allowed disabled:text-slate-300" aria-label="加入购物车"><ShoppingCart size={15} /></button>
          <button onClick={() => setCheckoutOpen(true)} disabled={soldOut} className={`h-12 rounded-[15px] px-2 text-[11px] font-extrabold disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400 ${customizable ? "bg-white text-slate-600 ring-1 ring-slate-200" : "bg-slate-950 text-white shadow-[0_10px_22px_rgba(0,0,0,0.16)]"}`}>{purchaseLabel}</button>
        </div>
      </div>

      {checkoutOpen && (
        <div className="absolute inset-0 z-50 flex items-end" style={{ background: "rgba(8,12,26,0.42)" }}>
          <div className="w-full rounded-t-[24px] bg-card px-5 pb-7 pt-5" style={{ boxShadow: "0 -12px 40px rgba(8,12,26,0.18)" }}>
            <div className="mb-4 flex items-start gap-3">
              <img src={purchaseItem.img} alt={purchaseItem.title} className="h-14 w-14 rounded-[12px] border border-border object-cover" />
              <div className="min-w-0 flex-1"><p className="text-[16px] font-extrabold leading-tight">{purchaseItem.title}</p><p className="mt-0.5 text-[11px] text-muted-foreground">{selectedVariant ? `${selectedVariant.name} · ${selectedVariantDetails}` : `${item.material} · ${item.size}`} · {customizable ? "预计 7–14 工作日" : "预计 2–5 工作日发货"}</p></div>
              <button onClick={() => setCheckoutOpen(false)} className="flex h-8 w-8 items-center justify-center rounded-full bg-muted" aria-label="关闭"><X size={14} /></button>
            </div>
            <div className="mb-4 space-y-2 rounded-[14px] bg-muted/45 px-4 py-3">
              {[["商品金额", purchaseItem.price], ["购买方式", customizable ? "购买模板成品" : "直接购买成品"], ["顺丰配送", "已包含"]].map(([key, value]) => (
                <div key={key} className="flex justify-between text-[12px]"><span className="text-muted-foreground">{key}</span><span className="font-bold">{value}</span></div>
              ))}
            </div>
            <button onClick={() => { setCheckoutOpen(false); onCheckout([purchaseItem]); }} className="flex w-full items-center justify-center gap-2 rounded-[16px] py-3.5 text-[14px] font-bold text-white" style={{ background: ACTION_GRADIENT }}><CircleCheckBig size={15} /> 确认规格，进入结算</button>
          </div>
        </div>
      )}
    </div>
  );
}
