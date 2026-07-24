import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleCheckBig,
  Download,
  Gem,
  Heart,
  Image as ImageIcon,
  Images,
  MessageSquare,
  Music2,
  Pause,
  Play,
  Plus,
  Search,
  Share2,
  Star,
  Video,
  X,
} from "lucide-react";
import { HOME_VIDEO_STORIES } from "../data/homeVideoStories";
import { TRY_ON_SHARE_STORIES } from "../data/tryOnAssets";
import { PRODUCTS, productById, type ProductItem } from "../domain/catalog";
import { getCreatorMeta, type ShareItem } from "../domain/content";
import type { MainTab } from "../navigation/routes";

const AG = "linear-gradient(135deg,#090909 0%,#242424 100%)";
const SOFT_BORDER = "1px solid rgba(10,10,10,0.09)";

type SheetState = "collapsed" | "half" | "full";

function nextSheetState(state: SheetState): SheetState {
  return state === "collapsed" ? "half" : state === "half" ? "full" : "half";
}

function previousSheetState(state: SheetState): SheetState {
  return state === "full" ? "half" : "collapsed";
}

type RelatedProductSheetProps = {
  state: SheetState;
  setState: (state: SheetState) => void;
  products: ProductItem[];
  variant?: "hero" | "compact";
  onDetail: (product: ProductItem) => void;
  onCustomize: (product: ProductItem) => void;
  onQuickBuy: (product: ProductItem) => void;
};

function RelatedProductSheet({
  state,
  setState,
  products,
  variant = "compact",
  onDetail,
  onCustomize,
  onQuickBuy,
}: RelatedProductSheetProps) {
    const [dragStartY, setDragStartY] = useState<number | null>(null);
    const [productIndex, setProductIndex] = useState(0);
    const [productDragStartX, setProductDragStartX] = useState<number | null>(null);
    const [productTurn, setProductTurn] = useState({ nonce:0, direction:1 as 1 | -1 });
    const isHero = variant === "hero";
    const heightMap = isHero
      ? { collapsed:82, half:352, full:352 }
      : { collapsed:60, half:154, full:230 };
    const sheetHeight = heightMap[state];
    const expanded = state !== "collapsed";
    const activeProduct = products[Math.min(productIndex, products.length - 1)] ?? products[0];
    const previewProducts = products
      .map((product, index) => ({ product, index }))
      .filter(item => item.index !== productIndex);
    const hint = state === "collapsed" ? "上滑查看同款" : isHero ? "左右滑动查看更多" : state === "half" ? "继续上滑展开" : "下滑收起隐藏";
    const openSheetState = isHero ? "half" : nextSheetState(state);
    const previousSheet = isHero ? "collapsed" : previousSheetState(state);
    const selectProduct = (nextIndex: number) => {
      if (products.length < 2) return;
      if (nextIndex === productIndex) return;
      const clockwise = nextIndex > productIndex || (productIndex === products.length - 1 && nextIndex === 0);
      setProductTurn(turn => ({ nonce:turn.nonce + 1, direction:clockwise ? 1 : -1 }));
      setProductIndex(nextIndex);
    };
    const moveProduct = (direction: 1 | -1) => {
      if (products.length < 2) return;
      const nextIndex = (productIndex + direction + products.length) % products.length;
      setProductTurn(turn => ({ nonce:turn.nonce + 1, direction }));
      setProductIndex(nextIndex);
    };
    const onPointerUp = (clientY: number) => {
      if (dragStartY === null) return;
      const delta = dragStartY - clientY;
      if (delta > 24) setState(openSheetState);
      if (delta < -24) setState(previousSheet);
      setDragStartY(null);
    };
    const onProductPointerUp = (clientX: number) => {
      if (productDragStartX === null) return;
      const delta = productDragStartX - clientX;
      if (delta > 24) moveProduct(1);
      if (delta < -24) moveProduct(-1);
      setProductDragStartX(null);
    };

    return (
      <div
        className="absolute bottom-0 left-0 right-0 z-20 overflow-hidden rounded-t-[28px] border-t border-white/45 bg-white/88 text-foreground shadow-[0_-10px_28px_rgba(15,23,42,0.08)] backdrop-blur-2xl transition-all duration-300"
        data-sheet-state={state}
        style={{height:sheetHeight}}
        onPointerDown={e => { e.stopPropagation(); setDragStartY(e.clientY); }}
        onPointerUp={e => { e.stopPropagation(); onPointerUp(e.clientY); }}
      >
        <button onClick={() => setState(state === "collapsed" ? openSheetState : previousSheet)} className="block w-full px-4 pt-2 text-left">
          <span className="mx-auto mb-2 block h-1.5 w-10 rounded-full bg-slate-300" />
          <span className="flex items-center justify-between gap-3">
            <span>
              <span className="block text-[14px] font-extrabold leading-tight">本场景关联产品</span>
              <span className="mt-0.5 block text-[10px] font-semibold text-muted-foreground">{hint}</span>
            </span>
            <span className="flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-bold text-slate-600">
              {products.length} 件 {state === "collapsed" ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            </span>
          </span>
        </button>

        <div className={`px-4 pt-3 transition-opacity duration-200 ${expanded ? "opacity-100" : "pointer-events-none opacity-0"}`}>
          {isHero ? (
            <div
              className="relative h-[252px]"
              style={{perspective:"900px"}}
              onPointerDown={e => { e.stopPropagation(); setProductDragStartX(e.clientX); }}
              onPointerUp={e => { e.stopPropagation(); onProductPointerUp(e.clientX); }}
            >
              <div className="absolute right-0 top-8 h-[168px] w-[122px]">
                {previewProducts.map(({product, index}, order) => (
                  <button
                    key={`preview-${product.id}-${productTurn.nonce}`}
                    onClick={() => selectProduct(index)}
                    className="product-preview-card absolute overflow-hidden rounded-[18px] bg-white shadow-lg ring-1 ring-slate-200/80 transition-transform duration-300"
                    style={{
                      width:112,
                      height:150,
                      right: order * 12,
                      top: order * 10,
                      zIndex: 5 - order,
                      transform:`rotate(${order === 0 ? 4 : -3}deg) scale(${order === 0 ? 1 : 0.93})`,
                      opacity: order === 0 ? 0.96 : 0.82,
                      animationDelay:`${order * 42}ms`,
                    }}
                    aria-label={`切换到${product.title}`}
                  >
                    <img src={product.img} alt={product.title} className="h-full w-full object-cover" />
                    <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-2 pb-2 pt-8 text-left text-[10px] font-extrabold text-white">
                      {product.title}
                    </span>
                  </button>
                ))}
              </div>

              <div
                key={`active-${activeProduct.id}-${productTurn.nonce}`}
                className={`product-turn-card relative z-10 w-[256px] overflow-hidden rounded-[22px] bg-white shadow-sm ring-1 ring-slate-200/80 ${productTurn.direction === 1 ? "product-turn-next" : "product-turn-prev"}`}
              >
                <button onClick={() => onDetail(activeProduct)} className="block w-full text-left">
                  <img src={activeProduct.img} alt={activeProduct.title} className="h-[170px] w-full object-cover" />
                  <span className="block px-3 py-2">
                    <span className="flex items-center justify-between gap-2">
                      <span className="min-w-0">
                        <span className="block truncate text-[14px] font-extrabold">{activeProduct.title}</span>
                        <span className="mt-0.5 block truncate text-[10px] font-semibold text-muted-foreground">{activeProduct.material} · {activeProduct.type} · {activeProduct.size}</span>
                      </span>
                      <span className="text-[15px] font-extrabold text-teal-600">{activeProduct.price}</span>
                    </span>
                  </span>
                </button>
                <div className="grid grid-cols-2 gap-1.5 px-3 pb-2.5">
                  <button onClick={() => onQuickBuy(activeProduct)} className="min-h-9 rounded-full bg-slate-100 px-3 py-1.5 text-[11px] font-bold text-slate-700">购买</button>
                  <button onClick={() => onCustomize(activeProduct)} className="min-h-9 rounded-full px-3 py-1.5 text-[11px] font-bold text-white" style={{background:AG}}>定制同款</button>
                </div>
              </div>

              {products.length > 1 && (
                <div className="absolute bottom-0 left-0 flex items-center gap-1.5">
                  <button onClick={() => moveProduct(-1)} className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-600 transition-transform active:scale-95" aria-label="上一个关联产品">
                    <ChevronLeft size={14} />
                  </button>
                  <div className="flex gap-1.5">
                    {products.map((product, index) => (
                      <button
                        key={`dot-${product.id}`}
                        onClick={() => selectProduct(index)}
                        className="flex h-9 w-9 items-center justify-center rounded-full transition-transform active:scale-95"
                        aria-label={`查看第${index + 1}个产品`}
                        aria-current={index === productIndex ? "true" : undefined}
                      >
                        <span className={`h-1.5 rounded-full transition-all ${index === productIndex ? "w-5 bg-teal-500" : "w-1.5 bg-slate-300"}`} />
                      </button>
                    ))}
                  </div>
                  <button onClick={() => moveProduct(1)} className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-600 transition-transform active:scale-95" aria-label="下一个关联产品">
                    <ChevronRight size={14} />
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              {products.map(product => (
                <div key={`${variant}-${product.id}`} className="flex gap-2 rounded-[14px] bg-slate-50 p-2 ring-1 ring-slate-200/70">
                  <button onClick={() => onDetail(product)} className="flex flex-1 gap-2 text-left">
                    <img src={product.img} alt={product.title} className="h-14 w-14 flex-shrink-0 rounded-[10px] object-cover" />
                    <span className="block min-w-0 flex-1">
                      <span className="block truncate text-[12px] font-extrabold">{product.title}</span>
                      <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">{product.material}</span>
                      <span className="mt-1 block text-[14px] font-extrabold text-slate-950">{product.price}</span>
                    </span>
                  </button>
                  <div className="flex w-[86px] flex-col gap-1.5">
                    <button onClick={() => onDetail(product)} className="rounded-full bg-white py-1.5 text-[10px] font-bold text-slate-600 ring-1 ring-slate-200">看同款</button>
                    <button onClick={() => onCustomize(product)} className="rounded-full py-1.5 text-[10px] font-bold text-white" style={{background:AG}}>定制同款</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

export function DiscoverPage({ products, onNavigate, onDetail, onCustomize, onCreatorDetail }: { products: ProductItem[]; onNavigate: (t: MainTab) => void; onDetail: (item: ProductItem) => void; onCustomize: (item: ProductItem) => void; onCreatorDetail: (item: ShareItem) => void }) {
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [feed, setFeed] = useState<"recommend"|"following">("recommend");
  const [followed, setFollowed] = useState<Set<number>>(new Set([1, 3]));
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set(["scene-gift", "video-tryon"]));
  const [savedStoryIds, setSavedStoryIds] = useState<Set<string>>(new Set(["video-snow-kit"]));
  const [commentOpen, setCommentOpen] = useState<ShareItem | null>(null);
  const [commentDraft, setCommentDraft] = useState("");
  const [localComments, setLocalComments] = useState<Record<string, string[]>>({});
  const [shareOpen, setShareOpen] = useState<ShareItem | null>(null);
  const [shareCopied, setShareCopied] = useState(false);
  const [quickBuyItem, setQuickBuyItem] = useState<ProductItem | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);
  const [heroSheetState, setHeroSheetState] = useState<SheetState>("collapsed");
  const [currentIndex, setCurrentIndex] = useState(0);
  const [pausedStoryIds, setPausedStoryIds] = useState<Set<string>>(new Set());
  const [musicOn, setMusicOn] = useState(false);
  const [pageHidden, setPageHidden] = useState(() => typeof document !== "undefined" && document.hidden);
  const [gestureStart, setGestureStart] = useState<{ x: number; y: number } | null>(null);
  const gestureMovedRef = useRef(false);
  const wheelLockRef = useRef(0);
  const storyVideoRef = useRef<HTMLVideoElement>(null);
  const toggleFollow = (id: number) => setFollowed(current => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const toggleLike = (id: string) => setLikedIds(current => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const toggleStorySave = (id: string) => setSavedStoryIds(current => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });

  const standardTryOnShares: ShareItem[] = TRY_ON_SHARE_STORIES.flatMap(story => {
    const product = products.find(candidate => candidate.id === story.productId) ?? PRODUCTS.find(candidate => candidate.id === story.productId);
    if (!product) return [];
    const creator = getCreatorMeta(product.creator);
    return [{
      ...story,
      kind:"scene" as const,
      product,
      creator:product.creator,
      creatorId:creator.id,
      avatarImg:creator.avatarImg,
      cover:product.img,
      category:product.type,
      price:product.price,
    }];
  });

  const sceneShares: ShareItem[] = [
    ...standardTryOnShares,
    { id:"scene-snow", kind:"scene", product:productById(2), title:"雪场第一天", desc:"银色项链配白色滑雪服，阳光下很出片。", creator:"Li Ming", creatorId:2, avatarImg:getCreatorMeta("Li Ming").avatarImg, cover:"https://images.unsplash.com/photo-1551524559-8af4e6624178?w=900&h=1100&fit=crop&auto=format", tag:"户外场景", category:"项链", price:productById(2).price, likes:426, comments:52, height:276, location:"长白山雪场" },
    { id:"scene-gift", kind:"scene", product:productById(1), title:"纪念日礼物开箱", desc:"猫爪戒指放进礼盒里，比单看产品图更有温度。", creator:"Zhang Wei", creatorId:1, avatarImg:getCreatorMeta("Zhang Wei").avatarImg, cover:"https://images.unsplash.com/photo-1549465220-1a8b9238cd48?w=900&h=1100&fit=crop&auto=format", tag:"送礼场景", category:"戒指", price:productById(1).price, likes:512, comments:86, height:248, location:"生日晚餐" },
    { id:"scene-outfit", kind:"scene", product:productById(4), title:"黑色西装的耳饰搭配", desc:"极简耳饰把轮廓提亮，不抢衣服但很显精致。", creator:"Chen Xiao", creatorId:4, avatarImg:getCreatorMeta("Chen Xiao").avatarImg, cover:"https://images.unsplash.com/photo-1487412720507-e7ab37603c6f?w=900&h=1100&fit=crop&auto=format", tag:"穿搭场景", category:"耳饰", price:productById(4).price, likes:367, comments:44, height:266, location:"通勤穿搭" },
    { id:"scene-cafe", kind:"scene", product:productById(3), title:"周末咖啡店手链实拍", desc:"手腕活动时不硌手，拍照也有自然的线条感。", creator:"Wang Fang", creatorId:3, avatarImg:getCreatorMeta("Wang Fang").avatarImg, cover:"https://images.unsplash.com/photo-1522335789203-aabd1fc54bc9?w=900&h=1100&fit=crop&auto=format", tag:"使用场景", category:"手链", price:productById(3).price, likes:274, comments:31, height:240, location:"周末咖啡店" },
  ];

  const videoShares: ShareItem[] = HOME_VIDEO_STORIES.map(story => {
    const product = productById(story.productId);
    const creator = getCreatorMeta(story.creatorMetaName);
    return {
      ...story,
      kind:"video" as const,
      product,
      creatorId:creator.id,
      avatarImg:creator.avatarImg,
      price:product.price,
    };
  });

  const spotlightProducts: ProductItem[] = [63]
    .map(id => products.find(product => product.id === id) ?? PRODUCTS.find(product => product.id === id))
    .filter((product): product is ProductItem => Boolean(product));
  const spotlightSource = HOME_VIDEO_STORIES[0];
  const spotlightCreator = getCreatorMeta(spotlightSource.creatorMetaName);
  const spotlightVideo: ShareItem = {
    ...spotlightSource,
    id:"video-snow-kit",
    kind:"video",
    product:spotlightProducts[0],
    creatorId:spotlightCreator.id,
    avatarImg:spotlightCreator.avatarImg,
    price:spotlightProducts[0].price,
    likes:1560,
    comments:168,
    height:520,
  };

  const buildRelatedProducts = (primary: ProductItem) => {
    const fashionTypes = ["服装", "T恤", "长袖", "裤子", "半身裙", "睡衣", "滑雪服", "帽子", "鞋履", "服装配饰", "箱包"];
    const relatedTypes = primary.type === "服装配饰"
      ? fashionTypes
      : primary.type === "汽车配饰"
        ? ["汽车配饰"]
        : primary.type === "电子饰品"
          ? ["电子饰品"]
          : primary.type === "箱包"
            ? ["箱包", "服装配饰", "服装"]
            : fashionTypes.includes(primary.type)
              ? fashionTypes
              : products.filter(product => ![...fashionTypes, "滑雪裤", "滑雪头盔", "滑雪板", "汽车配饰", "电子饰品"].includes(product.type)).map(product => product.type);
    const companions = products
      .filter(product => product.id !== primary.id)
      .filter(product => relatedTypes.includes(product.type))
      .slice(0, 2);
    return [primary, ...companions].slice(0, 3);
  };

  const flowStories = [
    spotlightVideo,
    ...standardTryOnShares,
    ...videoShares,
    ...sceneShares.filter(item => !item.id.startsWith("standard-style-")),
  ]
    .map(item => {
      const product = products.find(candidate => candidate.id === item.product.id) ?? item.product;
      return { ...item, product, price: product.price };
    })
    .filter(item => feed === "recommend" || followed.has(item.creatorId))
    .filter(item => {
      const q = search.trim().toLowerCase();
      if (!q) return true;
      return [item.title, item.desc, item.creator, item.tag, item.category, item.product.title].some(value => String(value).toLowerCase().includes(q));
    });
  const safeIndex = flowStories.length ? Math.min(currentIndex, flowStories.length - 1) : 0;
  const currentStory = flowStories[safeIndex] ?? spotlightVideo;
  const mappedProducts = (currentStory.relatedProductIds ?? [])
    .map(id => products.find(product => product.id === id) ?? PRODUCTS.find(product => product.id === id))
    .filter((product): product is ProductItem => Boolean(product));
  const currentProducts = mappedProducts.length
    ? mappedProducts
    : currentStory.id === spotlightVideo.id
      ? spotlightProducts
      : buildRelatedProducts(currentStory.product);
  const isCurrentSaved = savedStoryIds.has(currentStory.id);
  const isCurrentLiked = likedIds.has(currentStory.id);
  const isFollowingCurrentCreator = followed.has(currentStory.creatorId);
  const isCurrentPaused = pausedStoryIds.has(currentStory.id);
  const currentCommentCount = currentStory.comments + (localComments[currentStory.id]?.length ?? 0);
  const hasFlowOverlay = Boolean(commentOpen || shareOpen || quickBuyItem || publishOpen || heroSheetState !== "collapsed");
  useEffect(() => {
    const handleVisibilityChange = () => setPageHidden(document.hidden);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, []);
  useEffect(() => {
    const video = storyVideoRef.current;
    if (!video) return;
    if (isCurrentPaused || pageHidden || hasFlowOverlay) {
      video.pause();
      return;
    }
    video.play().catch(() => undefined);
  }, [currentStory.id, isCurrentPaused, pageHidden, hasFlowOverlay]);
  const toggleStoryPlayback = () => {
    if (gestureMovedRef.current) return;
    setPausedStoryIds(ids => {
      const next = new Set(ids);
      if (next.has(currentStory.id)) next.delete(currentStory.id);
      else next.add(currentStory.id);
      return next;
    });
  };

  const goNextStory = () => {
    if (flowStories.length < 2) return;
    setCommentOpen(null);
    setShareOpen(null);
    setHeroSheetState("collapsed");
    setCurrentIndex(index => (index + 1) % flowStories.length);
  };

  const goPreviousStory = () => {
    if (flowStories.length < 2) return;
    setCommentOpen(null);
    setShareOpen(null);
    setHeroSheetState("collapsed");
    setCurrentIndex(index => (index - 1 + flowStories.length) % flowStories.length);
  };

  const handleFlowPointerUp = (clientX: number, clientY: number) => {
    if (!gestureStart || hasFlowOverlay) {
      setGestureStart(null);
      return;
    }
    const dx = gestureStart.x - clientX;
    const dy = gestureStart.y - clientY;
    const horizontal = Math.abs(dx);
    const vertical = Math.abs(dy);
    const didSwipe = horizontal > 56 || vertical > 44;
    if (didSwipe) {
      gestureMovedRef.current = true;
      window.setTimeout(() => { gestureMovedRef.current = false; }, 80);
    }
    if (horizontal > vertical && dx > 56) onCreatorDetail(currentStory);
    if (vertical > horizontal && dy > 44) goNextStory();
    if (vertical > horizontal && dy < -44) goPreviousStory();
    setGestureStart(null);
  };

  const handleFlowWheel = (deltaY: number) => {
    if (hasFlowOverlay) return;
    const now = Date.now();
    if (Math.abs(deltaY) < 36 || now - wheelLockRef.current < 620) return;
    wheelLockRef.current = now;
    gestureMovedRef.current = true;
    window.setTimeout(() => { gestureMovedRef.current = false; }, 120);
    if (deltaY > 0) goNextStory();
    else goPreviousStory();
  };
  const resetFilters = () => {
    setSearch("");
    setSearchOpen(false);
  };
  const formatCount = (n: number) => n >= 1000 ? `${(n / 1000).toFixed(n % 1000 === 0 ? 0 : 1)}k` : String(n);
  const commentSamples = [
    { name:"Yuki", text:"这个礼物场景很有氛围，戒指和项链放在一起比单品图更好理解。", likes:18 },
    { name:"Chen", text:"想看这条项链的上身长度，感觉配毛衣会很好看。", likes:9 },
    { name:"Mina", text:"底部同款入口挺自然，不会挡住视频主体。", likes:6 },
  ];
  const submitComment = () => {
    const text = commentDraft.trim();
    if (!commentOpen || !text) return;
    setLocalComments(comments => ({
      ...comments,
      [commentOpen.id]: [...(comments[commentOpen.id] ?? []), text],
    }));
    setCommentDraft("");
  };

  return (
    <div className="premium-discover flex h-full flex-col overflow-hidden bg-background">
      <div className="min-h-0 flex-1 overflow-hidden bg-slate-950">
        {flowStories.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center rounded-[24px] bg-card p-8 text-center shadow-sm" style={{border:SOFT_BORDER}}>
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
              <Search size={18} className="text-muted-foreground" />
            </div>
            <p className="text-[15px] font-extrabold">暂时没有匹配内容</p>
            <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">换一个关键词，或者回到推荐内容流。</p>
            <button onClick={() => { setFeed("recommend"); resetFilters(); setCurrentIndex(0); }}
              className="mt-4 rounded-full px-4 py-2 text-[12px] font-bold text-white"
              style={{background:AG}}>
              回到推荐
            </button>
          </div>
        ) : (
          <section className="h-full">
            <div
              className="relative h-full overflow-hidden bg-slate-950 transition-all duration-300 ease-out"
              data-active-story={currentStory.id}
              style={{
                transform: commentOpen ? "translateY(-46px) scale(0.9)" : "translateY(0) scale(1)",
                transformOrigin: "top center",
                boxShadow: commentOpen ? "0 18px 52px rgba(15,23,42,0.22)" : "none",
              }}
              onPointerDown={e => { gestureMovedRef.current = false; setGestureStart({ x:e.clientX, y:e.clientY }); }}
              onPointerUp={e => handleFlowPointerUp(e.clientX, e.clientY)}
              onWheel={e => handleFlowWheel(e.deltaY)}
            >
              <button
                onClick={() => { if (currentStory.kind === "video") toggleStoryPlayback(); }}
                className="block h-full w-full text-left"
                aria-label={currentStory.kind === "video" ? (isCurrentPaused ? "播放视频" : "暂停视频") : "查看场景"}
              >
                {currentStory.kind === "video" && currentStory.videoUrl ? (
                  <video
                    key={currentStory.id}
                    ref={storyVideoRef}
                    src={currentStory.videoUrl}
                    poster={currentStory.cover}
                    muted={!musicOn}
                    loop
                    playsInline
                    preload="metadata"
                    className="h-full w-full object-cover opacity-95"
                  />
                ) : (
                  <img src={currentStory.cover} alt={currentStory.title} className="h-full w-full object-cover opacity-95 transition-transform duration-500" />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/10 to-black/18" />
                {currentStory.kind === "video" && isCurrentPaused && (
                  <span className="absolute left-1/2 top-[40%] flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 shadow-sm">
                    <Play size={26} fill="#0F172A" className="ml-1 text-slate-900" />
                  </span>
                )}
                {currentStory.kind === "video" && !isCurrentPaused && (
                  <span className="absolute left-1/2 top-[40%] flex h-12 w-12 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/18 text-white opacity-0 backdrop-blur-sm transition-opacity active:opacity-100">
                    <Pause size={20} fill="#fff" />
                  </span>
                )}
              </button>

              <div className="pointer-events-none absolute left-0 right-0 top-0 z-30 px-5 pt-8">
                <div className="pointer-events-auto flex items-start justify-between gap-4">
                  <div className="flex items-end gap-4 drop-shadow-[0_3px_12px_rgba(0,0,0,0.34)]">
                    {(["recommend","following"] as const).map(tab => (
                      <button
                        key={tab}
                        onClick={() => { setFeed(tab); setCurrentIndex(0); setHeroSheetState("collapsed"); }}
                        className={`relative inline-flex min-h-11 items-center pb-1 text-[20px] font-extrabold leading-none tracking-tight transition-colors ${feed===tab ? "text-white" : "text-white/52"}`}
                        aria-pressed={feed === tab}
                      >
                        {tab === "recommend" ? "推荐" : "关注"}
                        {feed === tab && <span className="absolute bottom-0 left-0 h-0.5 w-7 rounded-full bg-cyan-300" />}
                      </button>
                    ))}
                  </div>
                  <button
                    onClick={() => setSearchOpen(open => !open)}
                    className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full text-white shadow-sm backdrop-blur-xl transition-transform active:scale-95 ${searchOpen ? "bg-white/24" : "bg-black/24"}`}
                    aria-label="搜索内容"
                  >
                    <Search size={18} />
                  </button>
                </div>
                {searchOpen && (
                  <div className="pointer-events-auto mt-4 flex items-center gap-2.5 rounded-full bg-white/18 px-3.5 py-2.5 text-white shadow-sm ring-1 ring-white/22 backdrop-blur-2xl">
                    <Search size={15} className="flex-shrink-0 text-white/80" />
                    <input
                      value={search}
                      onChange={e => { setSearch(e.target.value); setCurrentIndex(0); setHeroSheetState("collapsed"); }}
                      placeholder="搜索作品、主题、创作者"
                      className="min-w-0 flex-1 bg-transparent text-[13px] font-semibold outline-none placeholder:text-white/62"
                    />
                    {search && (
                      <button onClick={() => { setSearch(""); setCurrentIndex(0); }} className="flex h-9 w-9 items-center justify-center rounded-full bg-white/18 transition-transform active:scale-95" aria-label="清空搜索">
                        <X size={12} />
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div
                className="absolute right-4 z-10 flex flex-col items-center gap-3 text-white drop-shadow-[0_3px_12px_rgba(0,0,0,0.38)] transition-all duration-300 ease-out"
                style={{bottom: heroSheetState === "collapsed" ? 150 : 350}}
              >
                <div className="flex flex-col items-center">
                  <button onClick={() => onCreatorDetail(currentStory)} className="transition-transform active:scale-95" aria-label="进入作者主页">
                    <img src={currentStory.avatarImg} alt={currentStory.creator} className="h-11 w-11 rounded-full border-2 border-cyan-200 object-cover shadow-sm" />
                  </button>
                  <button
                    onClick={() => toggleFollow(currentStory.creatorId)}
                    className="-mt-3 flex h-11 w-11 items-center justify-center transition-transform active:scale-90"
                    aria-label={isFollowingCurrentCreator ? "取消关注作者" : "关注作者"}
                    aria-pressed={isFollowingCurrentCreator}
                  >
                    <span
                      className="flex h-5 w-5 items-center justify-center rounded-full border border-white/90 shadow-sm"
                      style={{background:isFollowingCurrentCreator ? "rgba(255,255,255,0.94)" : AG, color:isFollowingCurrentCreator ? "#0F172A" : "#FFFFFF"}}
                    >
                      {isFollowingCurrentCreator ? <Check size={12} strokeWidth={2.6} /> : <Plus size={13} strokeWidth={2.5} />}
                    </span>
                  </button>
                </div>
                <button onClick={() => toggleLike(currentStory.id)} className="flex min-w-11 flex-col items-center gap-1 text-[12px] font-extrabold transition-transform active:scale-95" aria-label={isCurrentLiked ? "取消点赞" : "点赞"} aria-pressed={isCurrentLiked}>
                  <Heart size={27} fill={isCurrentLiked ? "#F43F5E" : "#fff"} className={isCurrentLiked ? "text-rose-500" : "text-white"} />
                  {formatCount(isCurrentLiked ? currentStory.likes + 1 : currentStory.likes)}
                </button>
                <button onClick={() => { setHeroSheetState("collapsed"); setCommentOpen(currentStory); }} className="flex min-w-11 flex-col items-center gap-1 text-[12px] font-extrabold transition-transform active:scale-95" aria-label="查看评论">
                  <MessageSquare size={26} fill="#fff" className="text-white" />
                  {currentCommentCount}
                </button>
                <button onClick={() => toggleStorySave(currentStory.id)} className="flex min-w-11 flex-col items-center gap-1 text-[12px] font-extrabold transition-transform active:scale-95" aria-label={isCurrentSaved ? "取消收藏内容" : "收藏内容"} aria-pressed={isCurrentSaved}>
                  <Star size={27} fill={isCurrentSaved ? "#FACC15" : "#fff"} className={isCurrentSaved ? "text-amber-300" : "text-white"} />
                  {isCurrentSaved ? "已收藏" : "收藏"}
                </button>
                <button
                  onClick={() => { setHeroSheetState("collapsed"); setShareOpen(currentStory); }}
                  className="flex min-w-11 flex-col items-center gap-1 text-[12px] font-extrabold transition-transform active:scale-95"
                  aria-label="分享视频"
                >
                  <Share2 size={25} className="text-white" />
                  分享
                </button>
                <button
                  onClick={() => setMusicOn(value => !value)}
                  className={`relative mt-0.5 flex h-10 w-10 items-center justify-center overflow-hidden rounded-full border-2 bg-black/45 shadow-lg transition-transform active:scale-95 ${musicOn ? "border-cyan-300" : "border-white/85"}`}
                  aria-label={musicOn ? "关闭背景音乐" : "播放背景音乐"}
                  aria-pressed={musicOn}
                >
                  <img
                    src={currentStory.cover}
                    alt=""
                    className="h-full w-full animate-spin object-cover opacity-80"
                    style={{animationDuration:"8s"}}
                  />
                  <span className="absolute inset-0 flex items-center justify-center bg-black/18">
                    <Music2 size={15} className="text-white" />
                  </span>
                </button>
              </div>

              <div className="absolute left-0 top-1/2 z-10 flex -translate-y-1/2 flex-col items-center">
                {flowStories.slice(0, 8).map((story, index) => (
                  <button
                    key={story.id}
                    onClick={() => { setCurrentIndex(index); setHeroSheetState("collapsed"); }}
                    className="flex h-10 w-10 items-center justify-center rounded-full transition-transform active:scale-95"
                    aria-label={`切换到${story.title}`}
                    aria-current={safeIndex === index ? "true" : undefined}
                  >
                    <span className={`rounded-full transition-all ${safeIndex === index ? "h-7 w-1.5 bg-white" : "h-1.5 w-1.5 bg-white/45"}`} />
                  </button>
                ))}
              </div>

              <div
                className="absolute left-5 right-20 z-10 max-w-[270px] text-white transition-all duration-300"
                style={{bottom: heroSheetState === "collapsed" ? 102 : 348}}
              >
                <button onClick={() => onCreatorDetail(currentStory)} className="mb-2 flex min-h-9 max-w-full items-center gap-2 rounded-full bg-white/16 px-2 py-1.5 text-left shadow-sm backdrop-blur-md transition-transform active:scale-95">
                  <img src={currentStory.avatarImg} alt={currentStory.creator} className="h-[22px] w-[22px] rounded-full border border-white/40 object-cover" />
                  <span className="truncate text-[11px] font-extrabold">{currentStory.creator}</span>
                  <span className="rounded-full bg-white/18 px-1.5 py-0.5 text-[9px] font-bold text-white/76">创作者</span>
                  <ChevronRight size={12} />
                </button>
                <h3 className="text-[22px] font-extrabold leading-[1.15] tracking-tight drop-shadow-[0_4px_14px_rgba(0,0,0,0.34)]">{currentStory.title}</h3>
                <p className="mt-1.5 max-w-[260px] text-[12px] leading-5 text-white/82 line-clamp-2">{currentStory.desc}</p>
              </div>

              <RelatedProductSheet
                state={heroSheetState}
                setState={setHeroSheetState}
                products={currentProducts}
                variant="hero"
                onDetail={onDetail}
                onCustomize={onCustomize}
                onQuickBuy={setQuickBuyItem}
              />
            </div>
          </section>
        )}
      </div>

      {commentOpen && (
        <div
          className="absolute inset-0 z-50 flex items-end"
          style={{background:"linear-gradient(180deg, rgba(248,250,252,0.02) 0%, rgba(8,12,26,0.08) 46%, rgba(8,12,26,0.22) 100%)"}}
        >
          <div className="w-full rounded-t-[26px] bg-card/98 px-5 pt-3 pb-6 shadow-[0_-20px_52px_rgba(15,23,42,0.22)] ring-1 ring-white/70 backdrop-blur-2xl">
            <span className="mx-auto mb-3 block h-1.5 w-11 rounded-full bg-slate-300" />
            <div className="mb-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[17px] font-extrabold leading-tight">评论</p>
                <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                  {commentOpen.title} · {commentOpen.comments + (localComments[commentOpen.id]?.length ?? 0)} 条
                </p>
              </div>
              <button onClick={() => setCommentOpen(null)} className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-muted" aria-label="关闭评论">
                <X size={14} />
              </button>
            </div>

            <div className="max-h-[250px] space-y-3 overflow-y-auto scrollbar-hide pr-1">
              {commentSamples.map(comment => (
                <div key={`${comment.name}-${comment.text}`} className="flex gap-2.5">
                  <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-slate-100 text-[11px] font-extrabold text-slate-600">
                    {comment.name.slice(0, 1)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[12px] font-extrabold">{comment.name}</p>
                      <button className="flex items-center gap-1 text-[10px] font-bold text-muted-foreground">
                        <Heart size={11} /> {comment.likes}
                      </button>
                    </div>
                    <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">{comment.text}</p>
                  </div>
                </div>
              ))}
              {(localComments[commentOpen.id] ?? []).map((text, index) => (
                <div key={`local-${index}`} className="flex gap-2.5">
                  <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-[11px] font-extrabold text-white" style={{background:AG}}>
                    我
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[12px] font-extrabold">我</p>
                    <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">{text}</p>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-4 flex items-center gap-2 rounded-[18px] bg-muted/60 p-2 shadow-inner">
              <input
                value={commentDraft}
                onChange={event => setCommentDraft(event.target.value)}
                placeholder="说说你对这个场景的想法"
                className="min-w-0 flex-1 bg-transparent px-2 text-[13px] outline-none placeholder:text-muted-foreground/60"
              />
              <button
                onClick={submitComment}
                className="rounded-full px-4 py-2 text-[12px] font-extrabold text-white disabled:opacity-40"
                style={{background:AG}}
                disabled={!commentDraft.trim()}
              >
                发布
              </button>
            </div>
          </div>
        </div>
      )}

      {shareOpen && (
        <div className="absolute inset-0 z-50 flex items-end" style={{background:"rgba(8,12,26,0.24)"}}>
          <div className="w-full rounded-t-[26px] bg-card/98 px-5 pt-3 pb-7 shadow-[0_-20px_52px_rgba(15,23,42,0.22)] ring-1 ring-white/70 backdrop-blur-2xl">
            <span className="mx-auto mb-3 block h-1.5 w-11 rounded-full bg-slate-300" />
            <div className="mb-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[17px] font-extrabold leading-tight">分享视频</p>
                <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{shareOpen.title} · 分享场景和同款产品</p>
              </div>
              <button onClick={() => { setShareOpen(null); setShareCopied(false); }} className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-muted" aria-label="关闭分享">
                <X size={14} />
              </button>
            </div>

            <div className="mb-4 flex items-center gap-3 rounded-[18px] bg-muted/45 p-2.5">
              <img src={shareOpen.cover} alt={shareOpen.title} className="h-16 w-16 flex-shrink-0 rounded-[14px] object-cover" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-extrabold">{shareOpen.title}</p>
                <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">{shareOpen.desc}</p>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2">
              {[
                { label:"微信", desc:"分享给好友", Icon:Share2 },
                { label:"海报", desc:"生成场景卡", Icon:ImageIcon },
                { label:"链接", desc:"复制链接", Icon:ChevronRight },
                { label:"保存", desc:"保存视频", Icon:Download },
              ].map(({label, desc, Icon}) => (
                <button
                  key={label}
                  onClick={() => {
                    if (label === "链接") {
                      setShareCopied(true);
                      setTimeout(() => setShareCopied(false), 1600);
                    }
                  }}
                  className="rounded-[16px] bg-background p-3 text-center shadow-sm ring-1 ring-slate-200/70 transition-transform active:scale-95"
                >
                  <span className="mx-auto flex h-9 w-9 items-center justify-center rounded-full text-white" style={{background:AG}}>
                    <Icon size={16} />
                  </span>
                  <span className="mt-2 block text-[12px] font-extrabold">{label}</span>
                  <span className="mt-0.5 block text-[9px] leading-tight text-muted-foreground">{desc}</span>
                </button>
              ))}
            </div>

            {shareCopied && (
              <div className="mt-3 rounded-full bg-emerald-50 px-3 py-2 text-center text-[11px] font-extrabold text-emerald-700">
                已复制分享链接
              </div>
            )}
          </div>
        </div>
      )}

      {quickBuyItem && (
        <div className="absolute inset-0 z-50 flex items-end" style={{background:"rgba(8,12,26,0.36)"}}>
          <div className="w-full bg-card rounded-t-[24px] px-5 pt-5 pb-7" style={{boxShadow:"0 -12px 40px rgba(8,12,26,0.18)"}}>
            <div className="flex items-start gap-3 mb-4">
              <img src={quickBuyItem.img} alt={quickBuyItem.title} className="w-14 h-14 rounded-[12px] object-cover border border-border" />
              <div className="flex-1 min-w-0">
                <p className="font-extrabold text-[16px] leading-tight">{quickBuyItem.title}</p>
                <p className="text-[11px] text-muted-foreground mt-0.5">{quickBuyItem.material} · {quickBuyItem.size} · 现货同款</p>
              </div>
              <button onClick={() => setQuickBuyItem(null)} className="w-8 h-8 rounded-full bg-muted flex items-center justify-center" aria-label="关闭">
                <X size={14} />
              </button>
            </div>
            <div className="rounded-[14px] bg-muted/45 px-4 py-3 mb-4 space-y-2">
              {[["商品金额", quickBuyItem.price], ["定制服务", "¥0"], ["顺丰保价", "已包含"]].map(([k,v]) => (
                <div key={k} className="flex justify-between text-[12px]">
                  <span className="text-muted-foreground">{k}</span>
                  <span className="font-bold">{v}</span>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button onClick={() => { const item = quickBuyItem; setQuickBuyItem(null); onDetail(item); }}
                className="py-3 rounded-[15px] border border-border text-[13px] font-bold text-foreground">
                查看详情
              </button>
              <button onClick={() => { setQuickBuyItem(null); onNavigate("profile"); }}
                className="py-3 rounded-[15px] text-[13px] font-bold text-white flex items-center justify-center gap-1.5"
                style={{background:AG}}>
                <CircleCheckBig size={14} /> 确认购买
              </button>
            </div>
          </div>
        </div>
      )}

      {publishOpen && (
        <div className="absolute inset-0 z-50 flex items-end" style={{background:"rgba(8,12,26,0.36)"}}>
          <div className="w-full bg-card rounded-t-[24px] px-5 pt-5 pb-7" style={{boxShadow:"0 -12px 40px rgba(8,12,26,0.18)"}}>
            <div className="flex items-center justify-between mb-4">
              <div>
                <p className="text-[16px] font-extrabold">发布作品</p>
                <p className="text-[11px] text-muted-foreground mt-0.5">选择你想分享的内容类型</p>
              </div>
              <button onClick={() => setPublishOpen(false)} className="w-8 h-8 rounded-full bg-muted flex items-center justify-center" aria-label="关闭发布方式">
                <X size={14} />
              </button>
            </div>
            <div className="space-y-2">
              {[
                { label:"发布产品", desc:"发布设计作品本身，适合购买和定制", Icon:Gem },
                { label:"发布场景图", desc:"分享佩戴、穿搭、使用或送礼场景", Icon:Images },
                { label:"发布视频", desc:"分享上手、穿搭、户外或开箱动态", Icon:Video },
              ].map(({label, desc, Icon}) => (
                <button key={label} onClick={() => { setPublishOpen(false); onNavigate("create"); }}
                  className="w-full flex items-center gap-3 rounded-[16px] border border-border bg-background p-3.5 text-left transition-transform active:scale-[0.99]">
                  <span className="w-11 h-11 rounded-[14px] flex items-center justify-center text-white flex-shrink-0" style={{background:AG}}>
                    <Icon size={18} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-extrabold">{label}</span>
                    <span className="block text-[11px] text-muted-foreground mt-0.5">{desc}</span>
                  </span>
                  <ChevronRight size={16} className="text-muted-foreground" />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
