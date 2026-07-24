import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import {
  addCartItem,
  addFavorite,
  createAddress,
  createOrder as createOrderRecord,
  generateDisplayScene,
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
  type MarketApiProduct,
  type MerchantStore,
} from "./services/api";
import { DiscoverPage } from "./pages/DiscoverPage";
import { CreatePage } from "./pages/CreatePage";
import { AuthGate } from "./components/AuthGate";
import { CartQuantityControl } from "./components/CartQuantityControl";
import {
  FeaturedMarketTemplateCard,
  MarketTemplateCard,
  type MarketTemplateCardData,
} from "./components/MarketTemplateCard";
import { mergeCloudProductIds } from "./utils/catalogSync";
import { apiOrderToDisplayOrder, type DisplayOrder } from "./utils/commerce";
import { useNavigationStack } from "./navigation/useNavigationStack";
import { type AppRoute, type MainTab } from "./navigation/routes";
import {
  fallbackImageForType,
  PRODUCT_ASSETS,
  PRODUCTS,
  productById,
  withSelectedVariant,
  type MarketCatalogMeta,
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
import {
  TRY_ON_MODEL_OPTIONS,
  TRY_ON_STANDARD_WORK_IDS,
  TRY_ON_STANDARD_WORKS,
} from "./data/tryOnAssets";
import {
  areDisplayProductsCompatible,
  buildDisplayGenerationPrompt,
  getDisplayModeLabel,
  getDisplayScenes,
  getDisplaySlot,
  getDisplaySubjectKind,
  getDisplaySubjectLabel,
  type DisplaySubjectKind,
} from "./utils/displayCompatibility";
import {
  buildDisplayAnglePrompt,
  DISPLAY_VIEW_ANGLES,
  getDisplayAngleLabel,
  getNextDisplayAngle,
  type DisplayViewAngle,
} from "./utils/displayRotation";
import { ORDER_STEPS } from "./order";
import {
  getCurrentSession,
  isSupabaseConfigured,
  onAuthStateChange,
  signOut as signOutSupabase,
  type AuthSession,
} from "./services/supabase";
import {
  Search, Sparkles, Heart, Home, Wand2, Box, ShoppingBag, ShoppingCart, User,
  ChevronRight, ChevronLeft, CheckCircle2,
  RotateCw, Settings, Share2, X,
  Package, PackageCheck, Crown, ShieldCheck,
  MessageSquare, Upload,
  Award, TrendingUp, Truck, RefreshCw,
  Plus, Check,
  Play,
  Images, Store, ClipboardList
} from "lucide-react";

const PlatformStoreReviewPage = lazy(() => import("./components/PlatformStoreReviewPage").then(module => ({ default:module.PlatformStoreReviewPage })));
const PlatformProductReviewPage = lazy(() => import("./components/PlatformProductReviewPage").then(module => ({ default:module.PlatformProductReviewPage })));
const PlatformOrderManagementPage = lazy(() => import("./components/PlatformOrderManagementPage").then(module => ({ default:module.PlatformOrderManagementPage })));
const StoreApplicationPage = lazy(() => import("./components/StoreApplicationPage").then(module => ({ default:module.StoreApplicationPage })));
const StoreProductManagerPage = lazy(() => import("./components/StoreProductManagerPage").then(module => ({ default:module.StoreProductManagerPage })));
const MerchantOrderManagementPage = lazy(() => import("./components/MerchantOrderManagementPage").then(module => ({ default:module.MerchantOrderManagementPage })));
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
type DisplayWork = { id: number; title: string; type: string; tag: string; desc: string; img: string; product?: ProductItem };

function DisplayPage({
  createdProducts,
  cartItems,
  cartIds,
  onNavigate,
  onAddToCart,
  onBuy,
}: {
  createdProducts: CreatedProductPayload[];
  cartItems: ProductItem[];
  cartIds: number[];
  onNavigate: (tab: MainTab) => void;
  onAddToCart: (item: ProductItem) => void;
  onBuy: (items: ProductItem[]) => void;
}) {
  type DisplayTab = "created"|"saved"|"cart";
  type DisplaySource = "system"|"self";
  const [tab, setTab] = useState<DisplayTab>("created");
  const [hero, setHero] = useState(0);
  const [previewPickerOpen, setPreviewPickerOpen] = useState(false);
  const [selectedWorkIds, setSelectedWorkIds] = useState<number[]>([]);
  const [displaySource, setDisplaySource] = useState<DisplaySource>("system");
  const [selectedSubjectIds, setSelectedSubjectIds] = useState<Record<DisplaySubjectKind, string>>({
    person:"female-bob",
    vehicle:"vehicle-city",
    device:"device-desk",
    sport:"sport-slope",
    scene:"scene-lifestyle",
  });
  const [uploadedModel, setUploadedModel] = useState("");
  const [uploadedSubjectImages, setUploadedSubjectImages] = useState<Partial<Record<DisplaySubjectKind, string>>>({});
  const [scenePreset, setScenePreset] = useState("生活方式");
  const [sceneOverrides, setSceneOverrides] = useState<Record<number, string>>({});
  const [sceneAngleOverrides, setSceneAngleOverrides] = useState<Record<number, Partial<Record<DisplayViewAngle, string>>>>({});
  const [generatedPreviewModes, setGeneratedPreviewModes] = useState<Record<number, "live">>({});
  const [displayAngle, setDisplayAngle] = useState<DisplayViewAngle>("front");
  const [sceneGeneratingAngles, setSceneGeneratingAngles] = useState<DisplayViewAngle[]>([]);
  const [sceneGenerating, setSceneGenerating] = useState(false);
  const [sceneError, setSceneError] = useState("");
  const [shareStatus, setShareStatus] = useState("");
  const [matchedProductsOpen, setMatchedProductsOpen] = useState(false);
  const modelUploadRef = useRef<HTMLInputElement>(null);
  const sceneUploadRef = useRef<HTMLInputElement>(null);
  const shareStatusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const selectHero = (index: number) => {
    setHero(index);
    setDisplayAngle("front");
  };

  const systemModels = [
    ...TRY_ON_MODEL_OPTIONS,
    {id:"ski", name:"雪场运动模特", meta:"滑雪 · 真人穿搭", img:PRODUCT_ASSETS.ski[4]},
  ];
  const vehicleSubjects = [
    {id:"vehicle-city", name:"城市轿跑", meta:"外观 · 城市出行", img:PRODUCT_ASSETS.carAccessories[0]},
    {id:"vehicle-premium", name:"高级座舱", meta:"内饰 · 近景搭配", img:"https://images.unsplash.com/photo-1503376780353-7e6692767b70?w=900&h=1200&fit=crop&auto=format"},
  ];
  const deviceSubjects = [
    {id:"device-desk", name:"创意桌面", meta:"数码设备 · 桌面使用", img:"https://images.unsplash.com/photo-1517336714731-489689fd1ca8?w=900&h=1200&fit=crop&auto=format"},
    {id:"device-mobile", name:"移动设备", meta:"手机 · 随身使用", img:"https://images.unsplash.com/photo-1511707171634-5f897ff02aa9?w=900&h=1200&fit=crop&auto=format"},
  ];
  const sportSubjects = [
    {id:"sport-slope", name:"雪场运动主体", meta:"滑雪 · 动态展示", img:PRODUCT_ASSETS.ski[4]},
    {id:"sport-gear", name:"雪山装备场", meta:"装备 · 完整陈列", img:PRODUCT_ASSETS.ski[3]},
  ];
  const sceneSubjects = [
    {id:"scene-lifestyle", name:"生活方式空间", meta:"自然光 · 高级日常", img:"https://images.unsplash.com/photo-1494438639946-1ebd1d20bf85?w=900&h=1200&fit=crop&auto=format"},
    {id:"scene-gift", name:"礼物展示台", meta:"暖光 · 仪式感", img:"https://images.unsplash.com/photo-1549465220-1a8b9238cd48?w=900&h=1200&fit=crop&auto=format"},
  ];

  const baseCreatedWorks: DisplayWork[] = [
    ...TRY_ON_STANDARD_WORKS,
    {
      id:2,
      title:"星月故事项链",
      type:"项链",
      tag:"搭配展示",
      desc:"暖光下的项链佩戴氛围",
      img:"https://images.unsplash.com/photo-1515562141207-7a88fb7ce338?w=900&h=1100&fit=crop&auto=format",
    },
    {
      id:3,
      title:"流云轻叠手链",
      type:"手链",
      tag:"生活方式",
      desc:"适合叠戴的轻盈手腕细节",
      img:"https://images.unsplash.com/photo-1611591437281-460bfbe1220a?w=900&h=1100&fit=crop&auto=format",
    },
    {
      id:4,
      title:"冬日礼物灵感",
      type:"礼物",
      tag:"场景展示",
      desc:"礼盒、首饰和故事感的组合",
      img:"https://images.unsplash.com/photo-1549465220-1a8b9238cd48?w=900&h=1100&fit=crop&auto=format",
    },
    {
      id:8,
      title:"曜石丝巾扣",
      type:"服装配饰",
      tag:"搭配展示",
      desc:"丝巾、包带和外套领口都能使用的配饰模板",
      img:PRODUCT_ASSETS.fashionAccessories[0],
    },
    {
      id:9,
      title:"星环车载香氛",
      type:"汽车配饰",
      tag:"车内场景",
      desc:"车内氛围、名字缩写和香型标签的展示图",
      img:PRODUCT_ASSETS.carAccessories[0],
    },
    {
      id:10,
      title:"透明磁吸手机壳",
      type:"电子饰品",
      tag:"电子饰品",
      desc:"手机壳图案、磁吸环和桌面搭配效果",
      img:PRODUCT_ASSETS.electronics[0],
    },
    {
      id:11,
      title:"云朵托特包",
      type:"箱包",
      tag:"生活方式",
      desc:"通勤、礼物和包带定制的场景展示",
      img:PRODUCT_ASSETS.bags[0],
    },
  ];

  const retiredDisplayTitles = new Set(["雪线定制滑雪服", "极光自由式滑雪板", "雪峰机能滑雪裤", "极镜一体滑雪头盔", "云境机能冲锋衣", "山野机能外套"]);
  const generatedWorks: DisplayWork[] = createdProducts
    .filter(isValidCreationPayload)
    .filter(payload => !retiredDisplayTitles.has(payload.item.title))
    .map(payload => ({
    id:10000 + payload.item.id,
    title:payload.item.title,
    type:payload.item.type,
    tag:"AI 定制作品",
    desc:payload.attrs.prompt || `已完成${payload.attrs.material || payload.item.material}版本，可继续生成佩戴或场景展示`,
    img:payload.item.img,
    product:payload.item,
  }));
  const createdWorks = [
    ...generatedWorks,
    ...baseCreatedWorks.filter(work => !generatedWorks.some(created => created.title === work.title)),
  ].sort((left, right) => {
    const skiTypes = ["滑雪服", "滑雪裤", "滑雪头盔", "滑雪板"];
    return Number(right.id >= 10000) - Number(left.id >= 10000)
      || Number(TRY_ON_STANDARD_WORK_IDS.has(right.id)) - Number(TRY_ON_STANDARD_WORK_IDS.has(left.id))
      || Number(skiTypes.includes(right.type)) - Number(skiTypes.includes(left.type));
  });

  const savedWorks: DisplayWork[] = [
    {
      id:11,
      title:"极简耳饰套装",
      type:"耳饰",
      tag:"收藏作品",
      desc:"干净的镜面工艺与通勤穿搭",
      img:"https://images.unsplash.com/photo-1605100804763-247f67b3557e?w=900&h=1100&fit=crop&auto=format",
    },
    {
      id:12,
      title:"礼盒佩戴记录",
      type:"场景",
      tag:"收藏场景",
      desc:"适合发布的送礼氛围图",
      img:"https://images.unsplash.com/photo-1549465220-1a8b9238cd48?w=900&h=1100&fit=crop&auto=format",
    },
    {
      id:13,
      title:"珍珠叠戴灵感",
      type:"穿搭",
      tag:"生活方式",
      desc:"柔和白色系的配饰展示",
      img:"https://images.unsplash.com/photo-1611591437281-460bfbe1220a?w=900&h=1100&fit=crop&auto=format",
    },
    {
      id:16,
      title:"珍珠链条腰饰",
      type:"服装配饰",
      tag:"收藏搭配",
      desc:"适合礼物和穿搭内容的配饰灵感",
      img:PRODUCT_ASSETS.fashionAccessories[1],
    },
    {
      id:18,
      title:"皮革钥匙扣",
      type:"汽车配饰",
      tag:"收藏车品",
      desc:"车钥匙、包挂和送礼场景都适合",
      img:PRODUCT_ASSETS.carAccessories[1],
    },
    {
      id:19,
      title:"星轨耳机保护套",
      type:"电子饰品",
      tag:"收藏电子饰品",
      desc:"情侣款和礼物款电子小配件",
      img:PRODUCT_ASSETS.electronics[1],
    },
    {
      id:20,
      title:"城市通勤斜挎包",
      type:"箱包",
      tag:"收藏箱包",
      desc:"包身主色、肩带图案和挂饰搭配",
      img:PRODUCT_ASSETS.bags[1],
    },
  ];

  const cartWorks: DisplayWork[] = cartItems
    .filter(item => !retiredDisplayTitles.has(item.title))
    .map(item => ({
    id:20000 + item.id,
    title:item.title,
    type:item.type,
    tag:"购物车 · 可生成场景",
    desc:`已加入购物车，可直接生成${["服装", "滑雪服", "滑雪裤", "滑雪头盔"].includes(item.type) ? "穿搭" : "使用"}场景或继续定制`,
    img:item.img,
    product:item,
  }));
  const activeList = tab === "created" ? createdWorks : tab === "saved" ? savedWorks : cartWorks;
  const heroWork = activeList[hero] ?? activeList[0] ?? null;
  const selectedWorks = activeList.filter(work => selectedWorkIds.includes(work.id));
  const previewWorks = heroWork
    ? [heroWork, ...selectedWorks.filter(work => work.id !== heroWork.id)].slice(0, 4)
    : selectedWorks.slice(0, 4);
  const primaryWork = heroWork ?? previewWorks[0] ?? null;
  const subjectKind = primaryWork ? getDisplaySubjectKind(primaryWork.type) : "scene";
  const isVirtualTryOn = subjectKind === "person";
  const hasSkiProduct = previewWorks.some(work => /滑雪服|滑雪裤|滑雪头盔/.test(work.type));
  const availableScenes = getDisplayScenes(subjectKind, hasSkiProduct);
  const effectiveScenePreset = availableScenes.includes(scenePreset) ? scenePreset : availableScenes[0];
  const subjectOptionsByKind: Record<DisplaySubjectKind, typeof systemModels> = {
    person:systemModels,
    vehicle:vehicleSubjects,
    device:deviceSubjects,
    sport:sportSubjects,
    scene:sceneSubjects,
  };
  const subjectOptions = subjectOptionsByKind[subjectKind];
  const selectedSubject = subjectOptions.find(subject => subject.id === selectedSubjectIds[subjectKind]) ?? subjectOptions[0];
  const subjectImage = isVirtualTryOn && displaySource === "self" && uploadedModel
    ? uploadedModel
    : uploadedSubjectImages[subjectKind] || selectedSubject.img;
  const hasGeneratedPreview = Boolean(primaryWork && generatedPreviewModes[primaryWork.id] === "live" && sceneOverrides[primaryWork.id]);
  const activeAngleImage = primaryWork
    ? displayAngle === "front"
      ? sceneOverrides[primaryWork.id]
      : sceneAngleOverrides[primaryWork.id]?.[displayAngle]
    : "";
  const previewImage = primaryWork
    ? hasGeneratedPreview ? activeAngleImage || sceneOverrides[primaryWork.id] : subjectImage
    : "";
  const displayAngleLabel = getDisplayAngleLabel(displayAngle);
  const previewContextLabel = isVirtualTryOn && displaySource === "self" && uploadedModel
    ? "本人照片"
    : uploadedSubjectImages[subjectKind]
      ? `自定义${getDisplaySubjectLabel(subjectKind)}`
      : selectedSubject.name;
  const displayModeLabel = primaryWork ? getDisplayModeLabel(primaryWork.type) : "场景展示";
  const subjectLabel = getDisplaySubjectLabel(subjectKind);
  const linkedProducts = previewWorks.map(work => ({
    work,
    product: work.product
      ?? PRODUCTS.find(product => product.title === work.title)
      ?? PRODUCTS.find(product => product.type === work.type),
  }));

  const toggleWorkSelection = (work: DisplayWork) => {
    const currentIds = selectedWorkIds.length > 0
      ? selectedWorkIds
      : primaryWork
        ? [primaryWork.id]
        : [];
    const currentWorks = activeList.filter(item => currentIds.includes(item.id));
    const nextIndex = activeList.findIndex(item => item.id === work.id);

    if (currentIds.includes(work.id)) {
      if (currentIds.length === 1) {
        setSceneError("预览中至少需要保留 1 件作品");
        return;
      }
      const nextIds = currentIds.filter(id => id !== work.id);
      clearGeneratedPreviews(currentIds);
      setSelectedWorkIds(nextIds);
      const nextHeroIndex = activeList.findIndex(item => item.id === nextIds[0]);
      if (nextHeroIndex >= 0) selectHero(nextHeroIndex);
      setSceneError("");
      return;
    }

    const referenceWork = currentWorks[0];
    if (referenceWork && !areDisplayProductsCompatible(referenceWork.type, work.type)) {
      clearGeneratedPreviews([...currentIds, work.id]);
      setSelectedWorkIds([work.id]);
      if (nextIndex >= 0) selectHero(nextIndex);
      setSceneError(`已切换为${getDisplayModeLabel(work.type)}，${getDisplaySubjectLabel(getDisplaySubjectKind(work.type))}只关联适配品类`);
      return;
    }

    const sameSlotWork = currentWorks.find(item => getDisplaySlot(item.type) === getDisplaySlot(work.type));
    if (!sameSlotWork && currentIds.length >= 4) {
      setSceneError("最多组合 4 件作品，请先移除一件再添加");
      return;
    }

    const nextIds = sameSlotWork
      ? currentIds.map(id => id === sameSlotWork.id ? work.id : id)
      : [...currentIds, work.id];
    clearGeneratedPreviews([...currentIds, work.id]);
    setSelectedWorkIds(Array.from(new Set(nextIds)));
    if (nextIndex >= 0) selectHero(nextIndex);
    setSceneError("");
  };

  const validatePreviewImage = (file?: File) => {
    if (!file) return false;
    if (!file.type.startsWith("image/")) {
      setSceneError("请选择 JPG、PNG 或 WebP 图片");
      return false;
    }
    if (file.size > 10 * 1024 * 1024) {
      setSceneError("图片不能超过 10MB，请压缩后重试");
      return false;
    }
    return true;
  };

  const clearPrimarySceneOverride = () => {
    if (!primaryWork) return;
    setDisplayAngle("front");
    setSceneOverrides(current => {
      if (!(primaryWork.id in current)) return current;
      const next = { ...current };
      delete next[primaryWork.id];
      return next;
    });
    setSceneAngleOverrides(current => {
      if (!(primaryWork.id in current)) return current;
      const next = { ...current };
      delete next[primaryWork.id];
      return next;
    });
    setGeneratedPreviewModes(current => {
      if (!(primaryWork.id in current)) return current;
      const next = { ...current };
      delete next[primaryWork.id];
      return next;
    });
  };

  const clearGeneratedPreviews = (workIds: number[]) => {
    if (!workIds.length) return;
    setDisplayAngle("front");
    setSceneOverrides(current => {
      const next = { ...current };
      workIds.forEach(id => delete next[id]);
      return next;
    });
    setSceneAngleOverrides(current => {
      const next = { ...current };
      workIds.forEach(id => delete next[id]);
      return next;
    });
    setGeneratedPreviewModes(current => {
      const next = { ...current };
      workIds.forEach(id => delete next[id]);
      return next;
    });
  };

  const handleModelUpload = (file?: File) => {
    if (!validatePreviewImage(file) || !file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setUploadedModel(String(reader.result || ""));
      setDisplaySource("self");
      clearPrimarySceneOverride();
      setPreviewPickerOpen(false);
      setSceneError("");
    };
    reader.onerror = () => setSceneError("图片读取失败，请重新选择");
    reader.readAsDataURL(file);
  };

  const handleSceneUpload = (file?: File) => {
    if (!primaryWork || !validatePreviewImage(file) || !file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setUploadedSubjectImages(current => ({...current, [subjectKind]: String(reader.result || "")}));
      clearPrimarySceneOverride();
      setPreviewPickerOpen(false);
      setSceneError("");
    };
    reader.onerror = () => setSceneError("图片读取失败，请重新选择");
    reader.readAsDataURL(file);
  };

  const showShareStatus = (message: string) => {
    setShareStatus(message);
    if (shareStatusTimer.current) clearTimeout(shareStatusTimer.current);
    shareStatusTimer.current = setTimeout(() => setShareStatus(""), 2200);
  };

  useEffect(() => () => {
    if (shareStatusTimer.current) clearTimeout(shareStatusTimer.current);
  }, []);

  const handleSharePreview = async () => {
    if (!primaryWork) return;
    const title = `${primaryWork.title} · 智定意展示预览`;
    const text = `我正在用「${previewContextLabel}」预览${previewWorks.map(work => work.title).join("、")}，当前为${displayAngleLabel}视图。`;
    try {
      if (navigator.share) {
        await navigator.share({title, text, url:window.location.href});
        showShareStatus("分享面板已打开");
        return;
      }
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(`${title}\n${text}\n${window.location.href}`);
        showShareStatus("分享内容已复制");
        return;
      }
      showShareStatus("当前浏览器暂不支持分享");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      showShareStatus("分享失败，请稍后重试");
    }
  };

  const requestDisplayAngleScene = async (angle: DisplayViewAngle, referenceImage: string) => {
    if (!primaryWork) throw new Error("当前没有可生成的作品");
    const titles = previewWorks.map(work => work.title).join("、");
    const types = previewWorks.map(work => work.type).join("、");
    const basePrompt = buildDisplayGenerationPrompt({
      kind:subjectKind,
      titles,
      subjectName:previewContextLabel,
      scene:effectiveScenePreset,
    });
    const result = await generateDisplayScene({
      title:`${titles} · ${getDisplayAngleLabel(angle)}视图`,
      productType:types,
      sourceImageUrl:primaryWork.img,
      productImageUrls:previewWorks.map(work => work.img),
      referenceImage,
      prompt:buildDisplayAnglePrompt({basePrompt, angle}),
    });
    if (result.mode !== "live") {
      throw new Error(`${getDisplayAngleLabel(angle)}视图生成服务暂未连接`);
    }
    return result.imageUrl;
  };

  const handleGenerateScene = async () => {
    if (!primaryWork || sceneGenerating) return;
    setSceneGenerating(true);
    setSceneGeneratingAngles(["front"]);
    setSceneError("");
    try {
      const titles = previewWorks.map(work => work.title).join("、");
      const types = previewWorks.map(work => work.type).join("、");
      const result = await generateDisplayScene({
        title: titles,
        productType: types,
        sourceImageUrl: primaryWork.img,
        productImageUrls:previewWorks.map(work => work.img),
        referenceImage:subjectImage,
        prompt:buildDisplayGenerationPrompt({
          kind:subjectKind,
          titles,
          subjectName:previewContextLabel,
          scene:effectiveScenePreset,
        }),
      });
      if (result.mode !== "live") {
        throw new Error("AI 试穿服务暂未连接，本次没有生成试穿效果");
      }
      setSceneOverrides(current => ({
        ...current,
        [primaryWork.id]:result.imageUrl,
      }));
      setSceneAngleOverrides(current => {
        if (!(primaryWork.id in current)) return current;
        const next = { ...current };
        delete next[primaryWork.id];
        return next;
      });
      setGeneratedPreviewModes(current => ({...current, [primaryWork.id]:"live"}));
      setDisplayAngle("front");

      const supplementalAngles: DisplayViewAngle[] = ["side", "back"];
      setSceneGeneratingAngles(supplementalAngles);
      const angleResults = await Promise.allSettled(
        supplementalAngles.map(async angle => ({
          angle,
          imageUrl:await requestDisplayAngleScene(angle, result.imageUrl),
        })),
      );
      const generatedAngles: Partial<Record<DisplayViewAngle, string>> = {};
      const failedAngles: string[] = [];
      angleResults.forEach((outcome, index) => {
        if (outcome.status === "fulfilled") {
          generatedAngles[outcome.value.angle] = outcome.value.imageUrl;
        } else {
          failedAngles.push(getDisplayAngleLabel(supplementalAngles[index]));
        }
      });
      setSceneAngleOverrides(current => ({
        ...current,
        [primaryWork.id]:generatedAngles,
      }));
      if (failedAngles.length) {
        setSceneError(`正面已完成，${failedAngles.join("、")}生成失败；点击缺失角度可单独重试`);
      }
    } catch (error) {
      setSceneError(error instanceof Error ? error.message : "场景生成失败，请稍后重试");
    } finally {
      setSceneGenerating(false);
      setSceneGeneratingAngles([]);
    }
  };

  const handleSelectDisplayAngle = async (angle: DisplayViewAngle) => {
    if (!primaryWork || sceneGenerating) return;
    if (angle === "front") {
      setDisplayAngle("front");
      setSceneError("");
      return;
    }
    if (!hasGeneratedPreview) {
      setSceneError("请先完成正面试穿，再查看 360° 三视图");
      return;
    }
    const cachedImage = sceneAngleOverrides[primaryWork.id]?.[angle];
    if (cachedImage) {
      setDisplayAngle(angle);
      setSceneError("");
      return;
    }

    setSceneGenerating(true);
    setSceneGeneratingAngles([angle]);
    setSceneError("");
    try {
      const imageUrl = await requestDisplayAngleScene(angle, sceneOverrides[primaryWork.id]);
      setSceneAngleOverrides(current => ({
        ...current,
        [primaryWork.id]:{
          ...current[primaryWork.id],
          [angle]:imageUrl,
        },
      }));
      setDisplayAngle(angle);
    } catch (error) {
      setSceneError(error instanceof Error ? error.message : `${getDisplayAngleLabel(angle)}视图生成失败，请稍后重试`);
    } finally {
      setSceneGenerating(false);
      setSceneGeneratingAngles([]);
    }
  };

  const handleRotateDisplay = () => {
    void handleSelectDisplayAngle(getNextDisplayAngle(displayAngle));
  };

  return (
    <div className="premium-display relative flex h-full flex-col overflow-hidden bg-[#F7F8FB]">
      <input
        ref={modelUploadRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={event => {
          handleModelUpload(event.target.files?.[0]);
          event.currentTarget.value = "";
        }}
      />
      <input
        ref={sceneUploadRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={event => {
          handleSceneUpload(event.target.files?.[0]);
          event.currentTarget.value = "";
        }}
      />

      <div className="px-2 pb-1.5 pt-2">
        {primaryWork ? (
          <section data-testid="display-hero" className="relative h-[455px] overflow-hidden rounded-[24px] bg-white shadow-[0_14px_38px_rgba(15,23,42,0.1)]">
              <img
                src={previewImage}
                alt={`${previewWorks.map(work => work.title).join("、")}${displayModeLabel}预览`}
                className={`h-full w-full object-cover ${isVirtualTryOn ? "object-top" : ""}`}
                onError={event => { event.currentTarget.src = fallbackImageForType(primaryWork.type); }}
              />
              <div className="absolute inset-0 bg-gradient-to-t from-slate-950/50 via-transparent to-slate-950/12" />

              <button
                onClick={() => setPreviewPickerOpen(true)}
                className="compact-icon-action compact-icon-tooltip-down-right absolute left-3 top-3 z-20 flex h-9 w-9 items-center justify-center rounded-full bg-white/92 text-slate-800 shadow-sm backdrop-blur-xl"
                aria-label={`切换${subjectLabel}`}
                title={`切换${subjectLabel}`}
                data-tooltip={`切换${subjectLabel}`}
              >
                {isVirtualTryOn ? <User size={15} /> : <Images size={15} />}
              </button>

              <div className="absolute right-3 top-3 flex gap-1.5">
                <button
                  onClick={handleRotateDisplay}
                  disabled={sceneGenerating}
                  className="compact-icon-action compact-icon-tooltip-down-left flex h-9 w-9 items-center justify-center rounded-full bg-white/92 text-slate-800 shadow-sm backdrop-blur-xl disabled:cursor-wait disabled:opacity-65"
                  aria-label={`360度旋转查看，当前${displayAngleLabel}`}
                  title={`360° 旋转，当前${displayAngleLabel}`}
                  data-tooltip={`360° 旋转 · ${displayAngleLabel}`}
                >
                  <RotateCw size={15} className={sceneGeneratingAngles.some(angle => angle !== "front") ? "animate-spin" : ""} />
                </button>
                <button
                  onClick={() => void handleSharePreview()}
                  className="compact-icon-action compact-icon-tooltip-down-left flex h-9 w-9 items-center justify-center rounded-full bg-white/92 text-slate-800 shadow-sm backdrop-blur-xl"
                  aria-label="分享当前预览"
                  title="分享当前预览"
                  data-tooltip="分享当前预览"
                >
                  <Share2 size={15} />
                </button>
              </div>

              <div className="absolute bottom-3 left-3 z-20 flex items-center">
                <button
                  type="button"
                  onClick={() => setMatchedProductsOpen(true)}
                  data-testid="display-generation-status"
                  className="compact-icon-action compact-icon-tooltip-up-right flex h-9 w-9 items-center justify-center rounded-full bg-slate-950/78 text-white shadow-sm backdrop-blur-xl"
                  aria-label={`查看当前搭配商品，${displayModeLabel}，${previewWorks.length} 件作品，已关联 ${previewContextLabel}`}
                  title={`查看当前搭配商品 · ${previewWorks.length} 件`}
                  data-tooltip={`查看搭配商品 · ${previewWorks.length} 件 · ${sceneError ? "生成异常" : sceneGenerating ? "正在生成" : hasGeneratedPreview ? `已生成${displayAngleLabel}` : "等待生成"}`}
                >
                  <img src={previewWorks[0]?.img} alt="" className="h-7 w-7 rounded-full object-cover ring-1 ring-white/55" />
                  <span
                    className={`absolute -bottom-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[8px] font-extrabold text-white ring-2 ring-white ${sceneError ? "bg-rose-500" : sceneGenerating ? "bg-cyan-500" : hasGeneratedPreview ? "bg-emerald-500" : "bg-slate-950"}`}
                    aria-label={`${previewWorks.length} 件搭配商品`}
                  >
                    {sceneError ? <X size={9} strokeWidth={3} /> : sceneGenerating ? <RefreshCw size={9} className="animate-spin" strokeWidth={3} /> : previewWorks.length}
                  </span>
                </button>
              </div>

              <div className="absolute bottom-3 right-3 z-20 flex items-center">
                <button
                  onClick={handleGenerateScene}
                  disabled={sceneGenerating}
                  className="compact-icon-action compact-icon-tooltip-up-left flex h-9 w-9 items-center justify-center rounded-full bg-slate-950 text-white shadow-[0_8px_24px_rgba(15,23,42,0.28)] disabled:cursor-wait disabled:opacity-70"
                  aria-label={`生成${displayModeLabel}`}
                  title={sceneGenerating ? "生成中" : hasGeneratedPreview ? "重新生成" : isVirtualTryOn ? "开始试穿" : "生成效果"}
                  data-tooltip={sceneGenerating ? "生成中" : hasGeneratedPreview ? "重新生成" : isVirtualTryOn ? "开始试穿" : "生成效果"}
                >
                  {sceneGenerating ? <RefreshCw size={15} className="animate-spin" /> : <Sparkles size={15} />}
                </button>
              </div>

              {hasGeneratedPreview && (
                <div className="absolute left-4 top-16 flex items-center gap-1 rounded-full bg-slate-950/72 p-1 text-white shadow-sm backdrop-blur-xl">
                  {DISPLAY_VIEW_ANGLES.map(angle => (
                    <button
                      key={angle.id}
                      onClick={() => void handleSelectDisplayAngle(angle.id)}
                      disabled={sceneGenerating}
                      className={`flex h-7 min-w-11 items-center justify-center gap-1 rounded-full px-2 text-[9px] font-extrabold transition-colors ${displayAngle === angle.id ? "bg-white text-slate-950" : "text-white/72"}`}
                      aria-label={`查看${angle.label}视图`}
                      aria-pressed={displayAngle === angle.id}
                    >
                      {sceneGeneratingAngles.includes(angle.id) ? <RefreshCw size={10} className="animate-spin" /> : null}
                      {angle.label}
                    </button>
                  ))}
                </div>
              )}

              {sceneGenerating && (
                <div className="absolute bottom-16 right-4 flex items-center justify-center gap-2 rounded-full bg-slate-950/76 px-4 py-2.5 text-[11px] font-extrabold text-white backdrop-blur-xl">
                  <RefreshCw size={14} className="animate-spin" />
                  {sceneGeneratingAngles.length > 1
                    ? "AI 正在生成侧面与背面视图"
                    : sceneGeneratingAngles[0] && sceneGeneratingAngles[0] !== "front"
                      ? `AI 正在生成${getDisplayAngleLabel(sceneGeneratingAngles[0])}视图`
                    : isVirtualTryOn ? "AI 正在完成虚拟试衣" : `AI 正在生成${displayModeLabel}`}
                </div>
              )}
              {sceneError && (
                <button
                  onClick={() => setSceneError("")}
                  aria-live="polite"
                  className="absolute inset-x-4 bottom-20 rounded-full bg-rose-600/90 px-4 py-2.5 text-[11px] font-extrabold text-white backdrop-blur-xl"
                >
                  {sceneError}
                </button>
              )}
              {shareStatus && (
                <div
                  role="status"
                  aria-live="polite"
                  className="absolute left-1/2 top-16 -translate-x-1/2 whitespace-nowrap rounded-full bg-slate-950/82 px-4 py-2 text-[10px] font-extrabold text-white shadow-lg backdrop-blur-xl"
                >
                  {shareStatus}
                </div>
              )}
          </section>
        ) : (
          <section className="flex h-[455px] flex-col items-center justify-center rounded-[24px] bg-white px-8 text-center shadow-[0_14px_38px_rgba(15,23,42,0.1)]">
            <div className="flex h-16 w-16 items-center justify-center rounded-[22px] bg-slate-100 text-slate-400 shadow-inner">
              <ShoppingCart size={25} />
            </div>
            <h2 className="mt-4 text-[18px] font-extrabold text-slate-900">还没有可预览的作品</h2>
            <p className="mt-1.5 max-w-[250px] text-[12px] leading-5 text-slate-500">先创建作品或把商品加入购物车，再回来生成穿搭与场景预览。</p>
            <button onClick={() => onNavigate("market")} className="mt-5 h-10 rounded-full px-6 text-[12px] font-extrabold text-white" style={{background:AG}}>
              去市场挑选
            </button>
          </section>
        )}
      </div>

      <div data-testid="display-content" className="flex min-h-0 flex-1 flex-col px-2 pb-2">
        <div className="grid flex-shrink-0 grid-cols-3 rounded-[16px] bg-white p-1 shadow-sm" style={{border:SOFT_BORDER}}>
          {[
            {id:"created", label:"我的创作", count:createdWorks.length},
            {id:"saved", label:"我的收藏", count:savedWorks.length},
            {id:"cart", label:"购物车", count:cartWorks.length},
          ].map(({id, label, count}) => (
            <button
              key={id}
              onClick={() => {
                setTab(id as DisplayTab);
                selectHero(0);
                setSelectedWorkIds([]);
                setSceneError("");
              }}
              className={`flex h-9 items-center justify-center gap-1 rounded-[12px] text-[11px] font-extrabold transition-all ${tab === id ? "text-white shadow-sm" : "text-slate-500"}`}
              style={tab === id ? {background:AG} : undefined}
            >
              {id === "cart" && <ShoppingCart size={13} />}
              {label}
              <span className={`text-[9px] ${tab === id ? "text-white/70" : "text-slate-400"}`}>{count}</span>
            </button>
          ))}
        </div>

        <div className="mt-1.5 min-h-0 flex-1 overflow-y-auto scrollbar-hide">
          <div className="grid grid-cols-2 gap-2 pb-3">
            {activeList.map(work => {
              const selected = selectedWorkIds.includes(work.id) || (selectedWorkIds.length === 0 && primaryWork?.id === work.id);
              return (
                <button
                  key={work.id}
                  onClick={() => toggleWorkSelection(work)}
                  className={`overflow-hidden rounded-[18px] bg-white text-left shadow-sm transition-all ${selected ? "ring-2 ring-slate-900 ring-offset-1" : ""}`}
                  style={{border:SOFT_BORDER}}
                  aria-pressed={selected}
                >
                  <div className="relative h-[128px] overflow-hidden bg-slate-100">
                    <img
                      src={work.img}
                      alt={work.title}
                      className="h-full w-full object-cover"
                      onError={event => { event.currentTarget.src = fallbackImageForType(work.type); }}
                    />
                    <span className="absolute left-2.5 top-2.5 rounded-full bg-white/90 px-2.5 py-1 text-[9px] font-extrabold text-slate-800 backdrop-blur-xl">
                      {work.type}
                    </span>
                    <span className={`absolute right-2.5 top-2.5 flex h-7 w-7 items-center justify-center rounded-full shadow-sm backdrop-blur-xl ${selected ? "bg-slate-950 text-white" : "bg-white/90 text-slate-800"}`}>
                      {selected ? <Check size={14} /> : <Plus size={14} />}
                    </span>
                  </div>
                  <div className="p-2.5">
                    <p className="truncate text-[13px] font-extrabold text-slate-900">{work.title}</p>
                    <div className="mt-1.5 flex items-center justify-between gap-2">
                      <span className="truncate text-[10px] text-slate-500">{work.tag}</span>
                      <span className="flex-shrink-0 text-[10px] font-extrabold text-slate-900">
                        {selected ? (isVirtualTryOn ? "已加入试穿" : "已加入搭配") : (getDisplaySubjectKind(work.type) === "person" ? "加入试穿" : "加入搭配")}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {matchedProductsOpen && primaryWork && (
        <div
          className="absolute inset-0 z-[70] flex items-end bg-slate-950/35 backdrop-blur-[2px]"
          role="button"
          tabIndex={0}
          aria-label="关闭当前展示商品"
          onClick={event => {
            if (event.target === event.currentTarget) setMatchedProductsOpen(false);
          }}
          onKeyDown={event => {
            if (event.key === "Escape" || (event.target === event.currentTarget && (event.key === "Enter" || event.key === " "))) {
              setMatchedProductsOpen(false);
            }
          }}
        >
          <div
            className="w-full rounded-t-[28px] bg-white px-5 pb-6 pt-3 shadow-[0_-18px_50px_rgba(15,23,42,0.18)]"
          >
            <div className="mx-auto h-1 w-10 rounded-full bg-slate-200" />
            <div className="mt-4 flex items-center justify-between">
              <div>
                <h2 className="text-[17px] font-extrabold text-slate-950">当前展示商品</h2>
                <p className="mt-1 text-[10px] text-slate-500">预览中的作品都可继续购买或加入购物车</p>
              </div>
              <button
                onClick={() => setMatchedProductsOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-700"
                aria-label="关闭当前展示商品"
              >
                <X size={17} />
              </button>
            </div>

            <div className="mt-4 max-h-[330px] space-y-2.5 overflow-y-auto pr-1 scrollbar-hide">
              {linkedProducts.map(({work, product}) => {
                const inCart = Boolean(product && cartIds.includes(product.id));
                return (
                  <div key={work.id} className="flex items-center gap-3 rounded-[18px] bg-slate-50 p-2.5" style={{border:SOFT_BORDER}}>
                    <img
                      src={work.img}
                      alt={work.title}
                      className="h-16 w-16 flex-shrink-0 rounded-[14px] object-cover"
                      onError={event => { event.currentTarget.src = fallbackImageForType(work.type); }}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12px] font-extrabold text-slate-950">{work.title}</p>
                      <p className="mt-1 text-[10px] text-slate-500">{work.type}{product ? ` · ${product.material}` : ""}</p>
                      <p className="mt-1 text-[12px] font-extrabold text-slate-950">{product?.price ?? "前往市场查看"}</p>
                    </div>
                    <div className="flex flex-shrink-0 flex-col gap-1.5">
                      {product ? (
                        <>
                          <button
                            onClick={() => onBuy([product])}
                            className="h-8 rounded-full bg-slate-950 px-3 text-[10px] font-extrabold text-white"
                          >
                            购买
                          </button>
                          <button
                            onClick={() => onAddToCart(product)}
                            disabled={inCart}
                            className="h-8 rounded-full bg-white px-3 text-[10px] font-extrabold text-slate-700 disabled:text-slate-400"
                            style={{border:SOFT_BORDER}}
                          >
                            {inCart ? "已加购" : "加购物车"}
                          </button>
                        </>
                      ) : (
                        <button
                          onClick={() => onNavigate("market")}
                          className="h-8 rounded-full bg-slate-950 px-3 text-[10px] font-extrabold text-white"
                        >
                          去市场
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {previewPickerOpen && primaryWork && (
        <div
          className="absolute inset-0 z-[60] flex items-end bg-slate-950/35 backdrop-blur-[2px]"
          role="button"
          tabIndex={0}
          aria-label={`关闭${subjectLabel}选择`}
          onClick={event => {
            if (event.target === event.currentTarget) setPreviewPickerOpen(false);
          }}
          onKeyDown={event => {
            if (event.key === "Escape" || (event.target === event.currentTarget && (event.key === "Enter" || event.key === " "))) {
              setPreviewPickerOpen(false);
            }
          }}
        >
          <div
            className="max-h-[68%] w-full overflow-y-auto rounded-t-[28px] bg-white px-5 pb-6 pt-3 shadow-[0_-18px_50px_rgba(15,23,42,0.18)]"
          >
            <div className="mx-auto h-1 w-10 rounded-full bg-slate-200" />
            <div className="mt-4 flex items-start justify-between gap-4">
              <div>
                <h2 className="text-[18px] font-extrabold text-slate-950">选择{subjectLabel}</h2>
                <p className="mt-1 text-[11px] leading-4 text-slate-500">
                  {isVirtualTryOn
                    ? "数字人只关联服装、鞋包和饰品；也可上传本人全身照片完成试穿"
                    : `${subjectLabel}只接收适配品类，当前将用于${displayModeLabel}`}
                </p>
              </div>
              <button onClick={() => setPreviewPickerOpen(false)} className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-700" aria-label="关闭">
                <X size={17} />
              </button>
            </div>

            {isVirtualTryOn && (
              <>
                <div className="mt-4 grid grid-cols-2 rounded-[16px] bg-slate-100 p-1">
                  {[
                    {id:"system", label:"系统模特"},
                    {id:"self", label:"本人照片"},
                  ].map(source => (
                    <button
                      key={source.id}
                      onClick={() => {
                        setDisplaySource(source.id as DisplaySource);
                        clearPrimarySceneOverride();
                      }}
                      className={`h-9 rounded-[13px] text-[11px] font-extrabold ${displaySource === source.id ? "bg-white text-slate-950 shadow-sm" : "text-slate-500"}`}
                    >
                      {source.label}
                    </button>
                  ))}
                </div>

                {displaySource === "system" ? (
                  <div className="mt-3 grid grid-cols-2 gap-2.5">
                    {systemModels.map(model => (
                      <button
                        key={model.id}
                        onClick={() => {
                          setSelectedSubjectIds(current => ({...current, person:model.id}));
                          setDisplaySource("system");
                          clearPrimarySceneOverride();
                        }}
                        className={`overflow-hidden rounded-[16px] bg-slate-50 text-left ${selectedSubjectIds.person === model.id ? "ring-2 ring-slate-950" : ""}`}
                      >
                        <img src={model.img} alt={model.name} className="h-36 w-full object-cover object-top" />
                        <div className="p-2">
                          <p className="truncate text-[10px] font-extrabold text-slate-900">{model.name}</p>
                          <p className="mt-0.5 truncate text-[8px] text-slate-500">{model.meta}</p>
                        </div>
                      </button>
                    ))}
                  </div>
                ) : (
                  <button
                    onClick={() => modelUploadRef.current?.click()}
                    className="mt-3 flex w-full items-center gap-3 rounded-[18px] border border-dashed border-slate-300 bg-slate-50 p-3 text-left"
                  >
                    {uploadedModel ? (
                      <img src={uploadedModel} alt="本人照片预览" className="h-16 w-14 rounded-[12px] object-cover object-top" />
                    ) : (
                      <span className="flex h-14 w-14 items-center justify-center rounded-[14px] bg-white text-slate-700 shadow-sm"><Upload size={19} /></span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block text-[12px] font-extrabold text-slate-900">{uploadedModel ? "更换本人照片" : "上传本人全身照片"}</span>
                      <span className="mt-1 block text-[10px] leading-4 text-slate-500">建议正面站立、光线均匀、完整露出全身</span>
                    </span>
                    <ChevronRight size={17} className="text-slate-400" />
                  </button>
                )}
              </>
            )}

            {!isVirtualTryOn && (
              <div className="mt-4 grid grid-cols-2 gap-2.5">
                {subjectOptions.map(subject => (
                  <button
                    key={subject.id}
                    onClick={() => {
                      setSelectedSubjectIds(current => ({...current, [subjectKind]:subject.id}));
                      setUploadedSubjectImages(current => {
                        if (!current[subjectKind]) return current;
                        const next = {...current};
                        delete next[subjectKind];
                        return next;
                      });
                      clearPrimarySceneOverride();
                    }}
                    className={`overflow-hidden rounded-[16px] bg-slate-50 text-left ${!uploadedSubjectImages[subjectKind] && selectedSubject.id === subject.id ? "ring-2 ring-slate-950" : ""}`}
                  >
                    <img src={subject.img} alt={subject.name} className="h-28 w-full object-cover" />
                    <div className="p-2.5">
                      <p className="truncate text-[10px] font-extrabold text-slate-900">{subject.name}</p>
                      <p className="mt-0.5 truncate text-[8px] text-slate-500">{subject.meta}</p>
                    </div>
                  </button>
                ))}
              </div>
            )}

            <div className="mt-4">
              <p className="text-[12px] font-extrabold text-slate-900">展示环境</p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {availableScenes.map(scene => (
                  <button
                    key={scene}
                    onClick={() => setScenePreset(scene)}
                    className={`flex h-10 items-center justify-between rounded-[14px] px-3 text-[11px] font-extrabold ${effectiveScenePreset === scene ? "bg-slate-950 text-white" : "bg-slate-100 text-slate-600"}`}
                  >
                    {scene}
                    {effectiveScenePreset === scene && <Check size={14} />}
                  </button>
                ))}
              </div>
            </div>

            {!isVirtualTryOn && (
              <button
                onClick={() => sceneUploadRef.current?.click()}
                className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-[15px] border border-dashed border-slate-300 text-[11px] font-extrabold text-slate-700"
              >
                <Upload size={16} />
                上传自定义{subjectLabel}
              </button>
            )}

            <button
              onClick={() => setPreviewPickerOpen(false)}
              className="mt-4 h-11 w-full rounded-full bg-slate-950 text-[12px] font-extrabold text-white"
            >
              应用并返回预览
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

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

function getMarketMeta(product: ProductItem): MarketCatalogMeta {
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

function apiProductToItem(product: MarketApiProduct): ProductItem {
  const sourceType: MarketStoreType = product.metadata?.source_type === "brand" ? "品牌" : product.metadata?.source_type === "creator" ? "创作者" : "商家";
  const resource: Exclude<MarketResourceType, "全部"> = product.customizable === false ? "直接购买" : "支持定制";
  const category = normalizeMarketCategory(product.category);
  const legacyId = Number(product.metadata?.legacy_id);
  return {
    id: Number.isFinite(legacyId) && legacyId > 0 ? legacyId : stableCatalogId(product.id),
    remoteId: product.id,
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

function AsyncPageFallback({ label = "正在载入页面" }: { label?: string }) {
  return (
    <div className="flex h-full items-center justify-center bg-[#F7F8FB]">
      <div className="flex items-center gap-2 rounded-full bg-white px-4 py-2.5 text-[12px] font-extrabold text-slate-500 shadow-sm ring-1 ring-slate-100">
        <RefreshCw size={14} className="animate-spin text-teal-500" /> {label}
      </div>
    </div>
  );
}

function ResourceMarketplacePage({ products, catalogLoading, merchantStore, canReviewStores, onStoreChanged, onRefreshCatalog, onDetail, onNavigate, onCustomize, onCheckout, savedIds, onToggleSave, cartIds, cartItems, onAddToCart, onRemoveFromCart, onQuantityChange }: { products: ProductItem[]; catalogLoading: boolean; merchantStore: MerchantStore | null; canReviewStores: boolean; onStoreChanged: () => Promise<void>; onRefreshCatalog: () => Promise<void>; onDetail: (item: ProductItem) => void; onNavigate: (t: MainTab) => void; onCustomize: (item: ProductItem) => void; onCheckout: (items: ProductItem[]) => void; savedIds: Set<number>; onToggleSave: (id: number) => void; cartIds: number[]; cartItems: ProductItem[]; onAddToCart: (item: ProductItem) => void; onRemoveFromCart: (item: ProductItem) => void; onQuantityChange: (item: ProductItem, quantity: number) => void }) {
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
            <h1 className="text-[22px] font-extrabold leading-tight tracking-[-0.02em] text-slate-950">市场</h1>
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
