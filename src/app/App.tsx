import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import {
  addCartItem,
  addFavorite,
  createAddress,
  createOrder as createOrderRecord,
  generateDisplayScene,
  generateProductDesign,
  getMerchantStore,
  guideProductDesign,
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
  type AiGuideMessage,
  type AiGuideResponse,
  type AiDesignConcept,
  type MarketApiProduct,
  type MerchantStore,
  type ProductVariant,
} from "./services/api";
import { AiDesignConversation, type AiConversationItem } from "./components/AiDesignConversation";
import { AuthGate } from "./components/AuthGate";
import { CartQuantityControl } from "./components/CartQuantityControl";
import {
  FeaturedMarketTemplateCard,
  MarketTemplateCard,
  type MarketTemplateCardData,
} from "./components/MarketTemplateCard";
import { mergeCloudProductIds } from "./utils/catalogSync";
import { apiOrderToDisplayOrder, type DisplayOrder } from "./utils/commerce";
import {
  TRY_ON_CREATION_TEMPLATES,
  TRY_ON_MODEL_OPTIONS,
  TRY_ON_PRODUCT_CATALOG,
  TRY_ON_SHARE_STORIES,
  TRY_ON_STANDARD_WORK_IDS,
  TRY_ON_STANDARD_WORKS,
} from "./data/tryOnAssets";
import { HOME_VIDEO_STORIES } from "./data/homeVideoStories";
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
  ChevronRight, ChevronLeft, CheckCircle2, AlertTriangle,
  ChevronDown, ChevronUp,
  RotateCw, Settings, Download, Share2, X,
  Package, PackageCheck, Crown, ShieldCheck, Sliders,
  Star, MessageSquare, Clock, Upload,
  Zap, Layers, Award, TrendingUp, Truck, BarChart2, RefreshCw,
  Plus, Check, Image as ImageIcon,
  Gem, CircleCheckBig, Pause, Play, Video,
  Images, Eye, Music2, Store, Undo2, ClipboardList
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

type MainTab = "discover" | "create" | "studio" | "market" | "profile";
type SubView = null | "aiResults" | "productionCheck" | "productDetail" | "createdProduct" | "orderDetail" | "contentDetail" | "creatorDetail" | "checkout";
type SubEntry = { view: Exclude<SubView, null>; data: any };
type ProfileIdentity = {
  displayName: string;
  email?: string;
  avatarUrl: string;
  isDemo: boolean;
};
type CreatedProductPayload = {
  item: ProductItem;
  generationId?: string;
  aiMode?: "live" | "demo";
  attrs: {
    style?: string;
    material?: string;
    color?: string;
    accent?: string;
    size?: string;
    position?: string;
    engraving?: string;
    view?: string;
    prompt?: string;
    reference?: string;
  };
};
type DesignSelection = {
  id: number;
  label: string;
  style: string;
  material: string;
  price: string;
  score: number;
  desc: string;
  img: string;
};

const AG  = "linear-gradient(135deg,#090909 0%,#242424 100%)";
const AGS = "linear-gradient(135deg,#FFFFFF 0%,#F2F2F2 100%)";
const SOFT_BORDER = "1px solid rgba(10,10,10,0.09)";
const SOFT_SHADOW = "0 10px 28px rgba(0,0,0,0.07)";

function readStored<T>(key: string, fallback: T): T {
  try {
    const value = window.localStorage.getItem(key);
    return value ? JSON.parse(value) as T : fallback;
  } catch {
    return fallback;
  }
}

function hasReadableCreationText(value: unknown): boolean {
  const text = typeof value === "string" ? value.trim() : "";
  return text.length > 0 && !/^[?\uFFFD\s]+$/.test(text) && !text.includes("????");
}

function hasUsableImageSource(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const source = value.trim();
  return source.startsWith("/") || source.startsWith("https://") || source.startsWith("http://") || source.startsWith("data:image/");
}

function isValidCreationPayload(value: unknown): value is CreatedProductPayload {
  const item = (value as CreatedProductPayload | null)?.item;
  return Boolean(
    item
    && item.id !== undefined
    && hasReadableCreationText(item.title)
    && hasReadableCreationText(item.type)
    && hasUsableImageSource(item.img),
  );
}

const PRODUCT_ASSETS = {
  fashionAccessories: [
    "/product-assets/fashion-accessories/fashion-accessories-1.jpg",
    "/product-assets/fashion-accessories/fashion-accessories-2.jpg",
    "/product-assets/fashion-accessories/fashion-accessories-3.jpg",
    "/product-assets/fashion-accessories/fashion-accessories-4.jpg",
    "/product-assets/fashion-accessories/fashion-accessories-5.jpg",
  ],
  apparel: [
    "/product-assets/fashion-collection/tee-arc-white.png",
    "/product-assets/fashion-collection/longsleeve-lilac.png",
    "/product-assets/fashion-collection/pajamas-deep-sea.png",
    "/product-assets/fashion-collection/trousers-terracotta.png",
    "/product-assets/fashion-collection/skirt-star-sand.png",
  ],
  carAccessories: [
    "/product-assets/car-accessories/car-accessories-1.jpg",
    "/product-assets/car-accessories/car-accessories-2.jpg",
    "/product-assets/car-accessories/car-accessories-3.jpg",
    "/product-assets/car-accessories/car-accessories-4.jpg",
    "/product-assets/car-accessories/car-accessories-5.jpg",
  ],
  electronics: [
    "/product-assets/electronics/electronics-1.jpg",
    "/product-assets/electronics/electronics-2.jpg",
    "/product-assets/electronics/electronics-3.jpg",
    "/product-assets/electronics/electronics-4.jpg",
    "/product-assets/electronics/electronics-5.jpg",
  ],
  bags: [
    "/product-assets/bags/bags-1.jpg",
    "/product-assets/bags/bags-2.jpg",
    "/product-assets/bags/bags-3.jpg",
    "/product-assets/bags/bags-4.jpg",
    "/product-assets/bags/bags-5.jpg",
  ],
  ski: [
    "/product-assets/fashion-collection/ski-lava-ridge.png",
    "/product-assets/fashion-collection/ski-polar-glacier.png",
    "/product-assets/fashion-collection/hat-fold-beanie.png",
    "/product-assets/fashion-collection/shoes-night-boot.png",
    "/try-on/models/model-female-braids.png",
  ],
};

function fallbackImageForType(type: unknown): string {
  const label = typeof type === "string" ? type : "";
  if (label.includes("帽")) return "/product-assets/fashion-collection/hat-fold-beanie.png";
  if (label.includes("鞋")) return "/product-assets/fashion-collection/shoes-luminous-sneaker.png";
  if (label.includes("睡衣")) return "/product-assets/fashion-collection/pajamas-moon-grey.png";
  if (label.includes("裙")) return "/product-assets/fashion-collection/skirt-star-sand.png";
  if (label.includes("裤")) return "/product-assets/fashion-collection/trousers-terracotta.png";
  if (label.includes("T恤")) return "/product-assets/fashion-collection/tee-arc-white.png";
  if (label.includes("长袖")) return "/product-assets/fashion-collection/longsleeve-lilac.png";
  if (label.includes("滑雪服") || label.includes("滑雪")) return PRODUCT_ASSETS.ski[0];
  if (label.includes("服装")) return PRODUCT_ASSETS.apparel[0];
  if (label.includes("箱包") || label.includes("包")) return PRODUCT_ASSETS.bags[0];
  if (label.includes("汽车") || label.includes("车")) return PRODUCT_ASSETS.carAccessories[0];
  if (label.includes("电子") || label.includes("手机") || label.includes("耳机")) return PRODUCT_ASSETS.electronics[0];
  return PRODUCT_ASSETS.fashionAccessories[0];
}

// ── mock data ─────────────────────────────────────────────────────────────────
const LEGACY_PRODUCTS = [
  { id:1, title:"猫爪银戒", type:"戒指", creator:"Zhang Wei", lvl:"Lv.4", canProduce:true, custom:95, price:"¥680", remixes:234, rating:4.9, reviews:128, material:"925银", size:"12号", tag:"畅销", story:"源于对爱猫的思念，每一个猫爪都是一份珍贵的纪念。细腻的雕刻工艺将猫咪特有的圆润爪印完美呈现在戒面上。", img:"https://images.unsplash.com/photo-1605100804763-247f67b3557e?w=600&h=700&fit=crop&auto=format" },
  { id:2, title:"星月项链", type:"项链", creator:"Li Ming", lvl:"Lv.3", canProduce:true, custom:80, price:"¥1,280", remixes:89, rating:4.8, reviews:76, material:"18K金", size:"45cm", tag:"新品", story:"将夜空中最亮的两颗星凝固成永恒的饰品，陪伴每个深夜的思念。", img:"https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?w=600&h=700&fit=crop&auto=format" },
  { id:3, title:"流云手链", type:"手链", creator:"Wang Fang", lvl:"Lv.2", canProduce:false, custom:60, price:"¥420", remixes:45, rating:4.6, reviews:32, material:"925银", size:"17cm", tag:"", story:"如云彩般流动的线条，轻盈而优雅，适合日常佩戴。", img:"https://images.unsplash.com/photo-1611591437281-460bfbe1220a?w=600&h=700&fit=crop&auto=format" },
  { id:4, title:"极简耳饰套装", type:"耳饰", creator:"Chen Xiao", lvl:"Lv.5", canProduce:true, custom:100, price:"¥560", remixes:312, rating:4.9, reviews:201, material:"925银", size:"1.2cm", tag:"热门", story:"极致简约的几何造型，配合镜面工艺，让光影在耳畔流动。", img:"https://images.unsplash.com/photo-1535632066927-ab7c9ab60908?w=600&h=700&fit=crop&auto=format" },
  { id:5, title:"纯银吊坠", type:"吊坠", creator:"Liu Yang", lvl:"Lv.3", canProduce:true, custom:70, price:"¥380", remixes:67, rating:4.7, reviews:54, material:"925银", size:"2.5cm", tag:"", story:"简约的几何造型，配合镜面工艺，光影流动之间尽显精致。", img:"https://images.unsplash.com/photo-1506630448388-4e683c67ddb0?w=600&h=700&fit=crop&auto=format" },
  { id:6, title:"玫瑰金对戒", type:"对戒", creator:"Ma Lin", lvl:"Lv.4", canProduce:true, custom:90, price:"¥1,980", remixes:156, rating:5.0, reviews:89, material:"18K玫瑰金", size:"12/14号", tag:"精选", story:"为两个相爱的人定制的专属印记，内圈可刻下你们的纪念日。", img:"https://images.unsplash.com/photo-1515377905703-c4788e51af15?w=600&h=700&fit=crop&auto=format" },
  { id:10, title:"曜石丝巾扣", type:"服装配饰", creator:"Aurora Atelier", lvl:"Lv.4", canProduce:true, custom:86, price:"¥299", remixes:76, rating:4.7, reviews:28, material:"合金镀银", size:"通用", tag:"新品", story:"适合丝巾、包带和外套领口的轻量配饰，可定制姓名缩写和金属色。", img:PRODUCT_ASSETS.fashionAccessories[0] },
  { id:11, title:"珍珠链条腰饰", type:"服装配饰", creator:"Wang Fang", lvl:"Lv.3", canProduce:true, custom:82, price:"¥368", remixes:91, rating:4.8, reviews:35, material:"仿珍珠 / 合金", size:"可调节", tag:"热门", story:"用于连衣裙、衬衫和西装外套的可拆卸腰饰，适合做场景穿搭展示。", img:PRODUCT_ASSETS.fashionAccessories[1] },
  { id:12, title:"几何胸针套件", type:"服装配饰", creator:"Chen Xiao", lvl:"Lv.5", canProduce:true, custom:90, price:"¥259", remixes:118, rating:4.9, reviews:47, material:"珐琅 / 镜面金属", size:"3件套", tag:"精选", story:"适合通勤外套和礼物包装的几何胸针，可替换图案、颜色和刻字。", img:PRODUCT_ASSETS.fashionAccessories[2] },
  { id:13, title:"流苏挂饰扣", type:"服装配饰", creator:"Liu Yang", lvl:"Lv.3", canProduce:true, custom:78, price:"¥189", remixes:64, rating:4.6, reviews:21, material:"织带 / 金属扣", size:"12cm", tag:"", story:"可挂在包、钥匙和服装拉链上的小型定制元素，适合发布场景图。", img:PRODUCT_ASSETS.fashionAccessories[3] },
  { id:14, title:"织带个性肩带", type:"服装配饰", creator:"Aurora Atelier", lvl:"Lv.4", canProduce:true, custom:84, price:"¥329", remixes:83, rating:4.7, reviews:32, material:"尼龙织带", size:"可调节", tag:"商家模板", story:"可替换字母、徽章和配色的肩带模板，适合和箱包类产品联动。", img:PRODUCT_ASSETS.fashionAccessories[4] },
  { id:20, title:"星环车载香氛", type:"汽车配饰", creator:"Drift Auto Lab", lvl:"Lv.4", canProduce:true, custom:89, price:"¥199", remixes:112, rating:4.8, reviews:44, material:"铝合金 / 香氛芯", size:"通用", tag:"新品", story:"适合中控台或出风口的车载配饰，可定制图案、颜色和香型标签。", img:PRODUCT_ASSETS.carAccessories[0] },
  { id:21, title:"皮革钥匙扣", type:"汽车配饰", creator:"Drift Auto Lab", lvl:"Lv.3", canProduce:true, custom:84, price:"¥129", remixes:86, rating:4.7, reviews:31, material:"植鞣皮 / 金属扣", size:"9cm", tag:"礼物推荐", story:"适合车钥匙、包挂和礼物场景，可压印车牌缩写、名字或纪念日。", img:PRODUCT_ASSETS.carAccessories[1] },
  { id:22, title:"座椅徽章挂件", type:"汽车配饰", creator:"Ma Lin Studio", lvl:"Lv.4", canProduce:true, custom:81, price:"¥159", remixes:71, rating:4.6, reviews:22, material:"织带 / 合金", size:"可调节", tag:"商家模板", story:"用于座椅、后视镜或露营车内饰的挂件模板，适合做品牌和队伍标识。", img:PRODUCT_ASSETS.carAccessories[2] },
  { id:23, title:"中控收纳饰件", type:"汽车配饰", creator:"Drift Auto Lab", lvl:"Lv.4", canProduce:true, custom:79, price:"¥239", remixes:65, rating:4.5, reviews:19, material:"硅胶 / ABS", size:"车型适配", tag:"", story:"可根据车型生成尺寸建议，加入防滑纹理、颜色和名字标签。", img:PRODUCT_ASSETS.carAccessories[3] },
  { id:24, title:"方向盘装饰套", type:"汽车配饰", creator:"Aurora Atelier", lvl:"Lv.3", canProduce:true, custom:77, price:"¥269", remixes:54, rating:4.6, reviews:18, material:"皮革 / 缝线", size:"通用", tag:"热门", story:"适合汽车内饰风格统一，支持缝线色、徽章和手感纹理定制。", img:PRODUCT_ASSETS.carAccessories[4] },
  { id:25, title:"透明磁吸手机壳", type:"电子饰品", creator:"Circuit Case", lvl:"Lv.4", canProduce:true, custom:92, price:"¥169", remixes:184, rating:4.9, reviews:73, material:"TPU / 磁吸环", size:"多机型", tag:"热门", story:"支持照片、名字、渐变图案和磁吸环颜色定制，是电子饰品演示主模板。", img:PRODUCT_ASSETS.electronics[0] },
  { id:26, title:"星轨耳机保护套", type:"电子饰品", creator:"Circuit Case", lvl:"Lv.3", canProduce:true, custom:85, price:"¥139", remixes:98, rating:4.7, reviews:36, material:"硅胶 / 金属扣", size:"AirPods", tag:"新品", story:"适合做情侣款和礼物款，外壳图案、吊扣和名字标签均可配置。", img:PRODUCT_ASSETS.electronics[1] },
  { id:27, title:"极简手表表带", type:"电子饰品", creator:"Aurora Atelier", lvl:"Lv.4", canProduce:true, custom:83, price:"¥229", remixes:77, rating:4.7, reviews:29, material:"硅胶 / 皮革", size:"38-45mm", tag:"精选", story:"可根据穿搭场景定制表带色、孔位、纹理和内侧刻字。", img:PRODUCT_ASSETS.electronics[2] },
  { id:28, title:"金属数据线扣", type:"电子饰品", creator:"Liu Yang Studio", lvl:"Lv.3", canProduce:true, custom:74, price:"¥59", remixes:51, rating:4.5, reviews:17, material:"铝合金", size:"通用", tag:"", story:"适合作为桌面套装配件，也可单独购买并刻名字缩写。", img:PRODUCT_ASSETS.electronics[3] },
  { id:29, title:"桌面充电底座", type:"电子饰品", creator:"Circuit Case", lvl:"Lv.4", canProduce:true, custom:88, price:"¥299", remixes:121, rating:4.8, reviews:42, material:"ABS / 金属支架", size:"通用", tag:"商家模板", story:"可定制底座颜色、标识和桌面主题，用于展示智能配件组合。", img:PRODUCT_ASSETS.electronics[4] },
  { id:30, title:"云朵托特包", type:"箱包", creator:"Bag Atelier", lvl:"Lv.4", canProduce:true, custom:89, price:"¥399", remixes:146, rating:4.8, reviews:58, material:"帆布 / 皮革边", size:"中号", tag:"新品", story:"适合通勤和礼物场景，可定制刺绣文字、包牌和肩带图案。", img:PRODUCT_ASSETS.bags[0] },
  { id:31, title:"城市通勤斜挎包", type:"箱包", creator:"Bag Atelier", lvl:"Lv.4", canProduce:true, custom:86, price:"¥529", remixes:118, rating:4.7, reviews:46, material:"尼龙 / 皮革", size:"小号", tag:"热门", story:"可调整包身主色、拉链色、肩带图案和个性化挂饰。", img:PRODUCT_ASSETS.bags[1] },
  { id:32, title:"旅行收纳包", type:"箱包", creator:"Northline Lab", lvl:"Lv.3", canProduce:true, custom:80, price:"¥259", remixes:87, rating:4.6, reviews:24, material:"防泼水织物", size:"套装", tag:"商家模板", story:"适合旅行、露营和运动装备收纳，支持名字、编号和分区图标定制。", img:PRODUCT_ASSETS.bags[2] },
  { id:33, title:"机能腰包", type:"箱包", creator:"Northline Lab", lvl:"Lv.4", canProduce:true, custom:84, price:"¥329", remixes:93, rating:4.7, reviews:33, material:"耐磨尼龙", size:"可调节", tag:"户外", story:"适合滑雪、徒步和城市骑行场景，可与服装模板联动配色。", img:PRODUCT_ASSETS.bags[3] },
  { id:34, title:"礼物手提袋", type:"箱包", creator:"Aurora Atelier", lvl:"Lv.3", canProduce:true, custom:78, price:"¥129", remixes:69, rating:4.6, reviews:20, material:"纸革 / 织带", size:"多尺寸", tag:"礼物推荐", story:"用于礼盒展示和品牌包装，可生成节日插画、姓名和祝福语。", img:PRODUCT_ASSETS.bags[4] },
];

const PRODUCTS = [
  ...TRY_ON_PRODUCT_CATALOG,
  ...LEGACY_PRODUCTS,
];

function productById(id: number): ProductItem {
  return PRODUCTS.find(product => product.id === id) ?? PRODUCTS[0];
}

const ORDERS: DisplayOrder[] = [
  { id:"#2026-0342", title:"猫爪银戒 · 12号", status:"制作中", step:3, date:"2026-07-05", delivery:"预计 2026-07-19 到达", price:"¥680", material:"925银", size:"12号", tracking:"SF1234567890", itemIds:[1], img:"https://images.unsplash.com/photo-1605100804763-247f67b3557e?w=200&h=200&fit=crop&auto=format" },
  { id:"#2026-0287", title:"星月项链 · 45cm", status:"已发货", step:5, date:"2026-06-28", delivery:"预计 2026-07-13 到达", price:"¥1,280", material:"18K金", size:"45cm", tracking:"SF0987654321", itemIds:[2], img:"https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?w=200&h=200&fit=crop&auto=format" },
  { id:"#2026-0201", title:"极简耳饰套装", status:"已完成", step:6, date:"2026-06-16", delivery:"2026-06-29 已签收", price:"¥560", material:"925银", size:"1.2cm", tracking:"SF1122334455", itemIds:[4], img:"https://images.unsplash.com/photo-1535632066927-ab7c9ab60908?w=200&h=200&fit=crop&auto=format" },
];

function readInitialOrders() {
  const stored = readStored<typeof ORDERS>("atelier.orders", []);
  const demoIds = new Set([
    "#2024-0342", "#2024-0287", "#2024-0201",
    ...ORDERS.map(order => order.id),
  ]);
  const userOrders = stored.filter(order => !demoIds.has(order.id));
  return [...userOrders, ...ORDERS];
}

const PROD_CHECKS = [
  { label:"结构稳定性", score:96, ok:true, note:"主体壁厚 1.8mm，结构强度优秀" },
  { label:"材料适配度", score:99, ok:true, note:"925银完全适合该造型工艺" },
  { label:"尺寸合理性", score:88, ok:true, note:"戒圈周长标准，舒适度良好" },
  { label:"3D 打印可行性", score:95, ok:true, note:"支持蜡模精铸工艺" },
  { label:"佩戴舒适度", score:92, ok:true, note:"内圈圆滑处理，无尖锐边缘" },
  { label:"连接处强度", score:61, ok:false, note:"猫耳连接处宽 0.7mm，建议加粗至 1.2mm" },
];

function ScoreBar({ score, ok }: { score: number; ok: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <div className="flex-1 h-1.5 bg-muted rounded-full overflow-hidden">
        <div className={`h-full rounded-full transition-all ${ok ? "" : "bg-amber-400"}`}
          style={{ width: `${score}%`, ...(ok ? { background: AG } : {}) }} />
      </div>
      <span className={`text-[11px] font-bold w-7 text-right ${ok ? "text-blue-600" : "text-amber-600"}`}>{score}</span>
    </div>
  );
}

const CREATORS = [
  { id:1, name:"Zhang Wei",  lvl:"Lv.4", works:34, fans:"2.1k", initials:"ZW", bg:"#DBEAFE" },
  { id:2, name:"Li Ming",    lvl:"Lv.3", works:21, fans:"1.4k", initials:"LM", bg:"#EDE9FE" },
  { id:3, name:"Wang Fang",  lvl:"Lv.5", works:58, fans:"4.8k", initials:"WF", bg:"#FCE7F3" },
  { id:4, name:"Chen Xiao",  lvl:"Lv.2", works:12, fans:"870",  initials:"CX", bg:"#D1FAE5" },
  { id:5, name:"Northline Lab", lvl:"Lv.5", works:72, fans:"6.2k", initials:"NL", bg:"#E0F2FE" },
  { id:6, name:"Snowline Gear", lvl:"Lv.4", works:39, fans:"3.4k", initials:"SG", bg:"#ECFDF5" },
];

type MarketCatalogMeta = {
  resource: Exclude<MarketResourceType, "全部">;
  category: Exclude<MarketCategory, "全部">;
  source: string;
  sourceType: MarketStoreType;
  label: string;
  customCount: number;
};
type ProductItem = (typeof PRODUCTS)[number] & {
  remoteId?: string;
  marketMeta?: MarketCatalogMeta;
  variants?: ProductVariant[];
  selectedVariant?: ProductVariant;
  cartLineId?: string;
  remoteCartId?: string;
  quantity?: number;
  cartIssue?: "variant_unavailable" | "stock_shortage";
};

type CartLineState = {
  key: string;
  productId: number;
  variantId?: string;
  quantity: number;
  remoteCartId?: string;
};

function cartLineKey(productId: number, variantId?: string | null) {
  return `${productId}:${variantId || "base"}`;
}

function initialCartLines(): CartLineState[] {
  const stored = readStored<CartLineState[]>("atelier.cartLines", []);
  const validStored = stored.filter(line => line && typeof line.productId === "number" && Number.isInteger(line.quantity) && line.quantity > 0);
  if (validStored.length) return validStored.map(line => ({ ...line, key:cartLineKey(line.productId, line.variantId), quantity:Math.min(line.quantity, 99) }));
  const legacyIds = readStored<number[]>("atelier.cart", [1, 8, 30, 20]);
  const legacyVariants = readStored<Record<number, string>>("atelier.cartVariants", {});
  return legacyIds.map(productId => ({
    key: cartLineKey(productId, legacyVariants[productId]),
    productId,
    variantId: legacyVariants[productId],
    quantity: 1,
  }));
}

function withSelectedVariant(item: ProductItem, variant: ProductVariant): ProductItem {
  const attributes = Object.values(variant.attributes || {}).filter(Boolean).join(" / ");
  return {
    ...item,
    selectedVariant: variant,
    price: `¥${Number(variant.price).toLocaleString("zh-CN")}`,
    size: attributes || variant.name,
  };
}
type DisplayWork = { id: number; title: string; type: string; tag: string; desc: string; img: string; product?: ProductItem };
type ShareKind = "product" | "scene" | "video";
type SheetState = "collapsed" | "half" | "full";
type ShareItem = {
  id: string;
  kind: ShareKind;
  product: ProductItem;
  title: string;
  desc: string;
  creator: string;
  creatorId: number;
  avatarImg: string;
  cover: string;
  tag: string;
  category: string;
  price: string;
  likes: number;
  comments: number;
  height: number;
  duration?: string;
  location?: string;
  videoUrl?: string;
  relatedProductIds?: readonly number[];
};

function getCreatorMeta(name: string) {
  const creator = CREATORS.find(c => c.name === name) ?? CREATORS[0];
  return {
    ...creator,
    avatarImg: CREATOR_IMGS[name] ?? CREATOR_IMGS["Zhang Wei"],
  };
}

function DiscoverPage({ products, onNavigate, onDetail, onCustomize, onCreatorDetail }: { products: ProductItem[]; onNavigate: (t: MainTab) => void; onDetail: (item: ProductItem) => void; onCustomize: (item: ProductItem) => void; onCreatorDetail: (item: ShareItem) => void }) {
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
    if (hasFlowOverlay) setGestureStart(null);
  }, [hasFlowOverlay]);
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
  const nextSheetState = (state: SheetState): SheetState => state === "collapsed" ? "half" : state === "half" ? "full" : "half";
  const previousSheetState = (state: SheetState): SheetState => state === "full" ? "half" : "collapsed";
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

  const RelatedProductSheet = ({ state, setState, products, variant = "compact" }: { state: SheetState; setState: (state: SheetState) => void; products: ProductItem[]; variant?: "hero" | "compact" }) => {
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
                  <button onClick={() => setQuickBuyItem(activeProduct)} className="min-h-9 rounded-full bg-slate-100 px-3 py-1.5 text-[11px] font-bold text-slate-700">购买</button>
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

              <RelatedProductSheet state={heroSheetState} setState={setHeroSheetState} products={currentProducts} variant="hero" />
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

// ── helpers ───────────────────────────────────────────────────────────────────
function getProductPaths(type: string) {
  switch (type) {
    case "necklace": return (
      <>
        <path d="M4 5 Q14 21 24 5" stroke="#8B5CF6" strokeWidth="2.4" strokeLinecap="round" fill="none"/>
        <line x1="14" y1="21" x2="14" y2="17" stroke="#8B5CF6" strokeWidth="2" strokeLinecap="round"/>
        <circle cx="14" cy="24" r="3.2" fill="#8B5CF6" opacity="0.85"/>
        <circle cx="14" cy="24" r="1.5" fill="#F5F3FF"/>
      </>
    );
    case "bracelet": return (
      <>
        <path d="M6 21 A10 10 0 1 1 22 21" stroke="#06B6D4" strokeWidth="2.6" strokeLinecap="round" fill="none"/>
        <circle cx="6" cy="21" r="2.2" fill="#06B6D4" opacity="0.7"/>
        <circle cx="22" cy="21" r="2.2" fill="#06B6D4" opacity="0.7"/>
        <circle cx="14" cy="4" r="1.4" fill="#06B6D4" opacity="0.4"/>
      </>
    );
    case "earring": return (
      <>
        <circle cx="14" cy="6" r="2.6" fill="#F97316" opacity="0.9"/>
        <line x1="14" y1="8.6" x2="14" y2="13" stroke="#F97316" strokeWidth="1.8" strokeLinecap="round"/>
        <path d="M8.5 13 L14 27 L19.5 13 Z" fill="#F97316" opacity="0.22"/>
        <path d="M8.5 13 L14 27 L19.5 13" stroke="#F97316" strokeWidth="2.2" strokeLinejoin="round" fill="none"/>
      </>
    );
    case "pendant": return (
      <>
        <line x1="14" y1="1" x2="14" y2="5" stroke="#10B981" strokeWidth="2" strokeLinecap="round"/>
        <path d="M14 5 L22 14 L14 26 L6 14 Z" stroke="#10B981" strokeWidth="2.2" strokeLinejoin="round" fill="#10B981" fillOpacity="0.12"/>
        <path d="M6 14 L14 5 L22 14 L14 17 Z" fill="#10B981" opacity="0.38"/>
      </>
    );
    case "figure": return (
      <>
        <path d="M7 21 L7 12 L14 7.5 L21 12 L21 21 L14 25.5 Z" stroke="#64748B" strokeWidth="2.1" strokeLinejoin="round" fill="#64748B" fillOpacity="0.08"/>
        <path d="M7 12 L14 16.5 L21 12" stroke="#64748B" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
        <line x1="14" y1="16.5" x2="14" y2="25.5" stroke="#64748B" strokeWidth="1.8" strokeLinecap="round"/>
      </>
    );
    case "jacket": return (
      <>
        <path d="M9 5 L14 8 L19 5 L23 10 L20 13 L20 25 L8 25 L8 13 L5 10 Z" stroke="#4A718A" strokeWidth="2.1" strokeLinejoin="round" fill="#4A718A" fillOpacity="0.12"/>
        <path d="M14 8 L14 25" stroke="#4A718A" strokeWidth="1.8" strokeLinecap="round"/>
        <path d="M9 5 Q11 10 14 10 Q17 10 19 5" stroke="#4A718A" strokeWidth="1.6" strokeLinecap="round" fill="none"/>
      </>
    );
    case "snowboard": return (
      <>
        <path d="M9 3 C15 2 21 5 23 11 C25 18 20 25 13 26 C8 27 4 25 5 21 C6 16 12 14 17 12 C20 11 21 8 18 6 C15 4 11 5 9 7 Z" stroke="#668D85" strokeWidth="2.1" strokeLinejoin="round" fill="#668D85" fillOpacity="0.12"/>
        <path d="M8 21 C12 19 15 17 19 14" stroke="#668D85" strokeWidth="1.7" strokeLinecap="round"/>
        <circle cx="14" cy="17" r="1.4" fill="#668D85" />
        <circle cx="18" cy="14" r="1.4" fill="#668D85" opacity="0.72"/>
      </>
    );
    default: return (
      <>
        <ellipse cx="14" cy="14" rx="10" ry="5.5" stroke="#4A718A" strokeWidth="2.6" strokeLinecap="round" fill="none"/>
        <path d="M4 14 L4 18 Q4 24 14 24 Q24 24 24 18 L24 14" stroke="#4A718A" strokeWidth="2.6" strokeLinecap="round" fill="none"/>
        <ellipse cx="14" cy="18" rx="10" ry="5.5" stroke="#4A718A" strokeWidth="2.6" strokeLinecap="round" fill="none" opacity="0.35"/>
      </>
    );
  }
}

// ── Product icon (scalable) ───────────────────────────────────────────────────
function ProductIcon({ type, size = 52 }: { type: string; size?: number }) {
  const ip = Math.round(size * 0.54);
  const r  = Math.round(size * 0.27);
  const bgs: Record<string, string> = {
    ring:"#EFF6FF", necklace:"#F5F3FF", bracelet:"#ECFEFF",
    earring:"#FFF7ED", pendant:"#ECFDF5", figure:"#F1F5F9",
    jacket:"#E0F2FE", snowboard:"#ECFDF5",
  };
  const bg = bgs[type] ?? "#EFF6FF";
  return (
    <div style={{ width:size, height:size, borderRadius:r, background:bg, display:"flex", alignItems:"center", justifyContent:"center" }}>
      <svg width={ip} height={ip} viewBox="0 0 28 28" fill="none">{getProductPaths(type)}</svg>
    </div>
  );
}

// ── Create (visual-driven) ────────────────────────────────────────────────────
const TYPE_TO_PROD: Record<string, string> = {
  "戒指":"ring","对戒":"ring","项链":"necklace","手链":"bracelet",
  "耳饰":"earring","吊坠":"pendant","摆件":"figure",
  "服装":"jacket","T恤":"jacket","长袖":"jacket","裤子":"jacket","半身裙":"jacket","睡衣":"jacket",
  "滑雪服":"jacket","滑雪裤":"jacket","帽子":"figure","鞋履":"figure","滑雪头盔":"figure","滑雪板":"snowboard",
  "服装配饰":"pendant","汽车配饰":"figure","电子饰品":"figure","箱包":"jacket",
};
const CLOTHING_PRODUCT_TYPES = new Set(["服装", "T恤", "长袖", "裤子", "半身裙", "睡衣", "滑雪服", "滑雪裤", "帽子", "鞋履", "箱包"]);

type CreativeTemplate = {
  id: string;
  category: "recommended" | "shop" | "creator" | "saved";
  kind: "jewelry" | "clothing" | "gear";
  icon: string;
  productType: string;
  title: string;
  source: string;
  sourceType: string;
  img: string;
  prompt: string;
  tags: string[];
  attrs: {
    materials?: string[];
    sizes?: string[];
    colors?: [string, string][];
    mainColors?: [string, string][];
    accentColors?: [string, string][];
    positions?: string[];
    engraveLabel?: string;
  };
};

type CreateDraft = {
  templateId?: string;
  designMode?: "custom" | "free";
  selectedTags?: string[];
  prompt?: string;
  referenceName?: string;
  material?: string;
  size?: string;
  tone?: string;
  accentTone?: string;
  position?: string;
  engraving?: string;
  updatedAt?: number;
  generatedDesign?: CreateDesignResult | null;
  aiConversation?: AiConversationItem[];
  appliedConversationId?: string;
  selectedConceptId?: string;
  designVersions?: CreateDesignVersion[];
};

type CreateDesignResult = {
  imageUrl: string;
  generationId: string;
  mode: "live" | "demo";
};

type CreateDesignVersion = CreateDesignResult & {
  id: string;
  createdAt: number;
  label: string;
};

function TemplateFirstCreatePage({ onComplete, template, products }: { onComplete: (payload: CreatedProductPayload) => void; template?: ProductItem | null; products: ProductItem[] }) {
  const incomingVariantAttributes = template?.selectedVariant?.attributes ?? {};
  const incomingAttributeValue = (pattern: RegExp) => Object.entries(incomingVariantAttributes)
    .find(([key]) => pattern.test(key))?.[1];
  const incomingMaterial = String(incomingAttributeValue(/材质|material/i) ?? template?.material ?? "");
  const incomingSize = String(incomingAttributeValue(/尺寸|尺码|size/i) ?? template?.size ?? template?.selectedVariant?.name ?? "");
  const uniqueTemplateValues = (values: Array<string | undefined>) => Array.from(new Set(values.filter((value): value is string => Boolean(value))));
  const incomingTemplate: CreativeTemplate | null = template ? {
    id: `incoming-${template.id}`,
    category: "saved",
    kind: ["滑雪板", "滑雪头盔", "汽车配饰", "电子饰品"].includes(template.type)
      ? "gear"
      : CLOTHING_PRODUCT_TYPES.has(template.type)
        ? "clothing"
        : "jewelry",
    icon: TYPE_TO_PROD[template.type] ?? "ring",
    productType: template.type,
    title: template.title,
    source: template.creator,
    sourceType: "已选模板",
    img: template.img,
    prompt: template.type === "滑雪板"
      ? "你想让这块滑雪板适合什么雪道和风格？"
      : template.type === "滑雪头盔"
        ? "你想让头盔和雪镜呈现什么配色与队伍标识？"
      : CLOTHING_PRODUCT_TYPES.has(template.type)
        ? "你想让这套服装适合什么场景或风格？"
        : template.type === "项链"
          ? "你想让这条项链表达什么故事？"
          : "你想把这件作品定制成什么主题？",
    tags: template.type === "滑雪板"
      ? ["自由式", "粉雪", "极光渐变", "名字编号", "上传参考图"]
      : template.type === "滑雪头盔"
        ? ["一体雪镜", "队伍标识", "镜片配色", "安全装备", "上传参考图"]
      : CLOTHING_PRODUCT_TYPES.has(template.type)
        ? ["日常穿搭", "户外运动", "滑雪场景", "街头风格", "上传参考图"]
        : ["宠物纪念", "名字刻字", "情侣礼物", "上传参考图"],
    attrs: template.type === "滑雪板" ? {
      materials: uniqueTemplateValues([incomingMaterial, "枫木芯", "碳纤加强", "玻纤复合"]),
      sizes: uniqueTemplateValues([incomingSize, "148cm", "152cm", "156cm", "160cm"]),
      mainColors: [["极光蓝", "#0EA5E9"], ["雪雾白", "#F8FAFC"], ["夜幕黑", "#111827"], ["冰川绿", "#14B8A6"]],
      accentColors: [["荧光绿", "#84CC16"], ["落日橙", "#F97316"], ["银灰", "#CBD5E1"], ["玫红", "#E11D48"]],
      positions: ["板头", "板尾", "板面中央", "固定器区"],
      engraveLabel: "名字 / 板号",
    } : template.type === "滑雪头盔" ? {
      materials: uniqueTemplateValues([incomingMaterial, "PC外壳", "EPS缓冲", "MIPS结构"]),
      sizes: uniqueTemplateValues([incomingSize, "M", "L", "可调节"]),
      mainColors: [["雪白", "#F8FAFC"], ["夜幕黑", "#111827"], ["冰蓝", "#BFE3F8"], ["信号红", "#DC2626"]],
      accentColors: [["镜片蓝", "#0EA5E9"], ["镜片金", "#D9B46E"], ["荧光绿", "#84CC16"], ["银灰", "#CBD5E1"]],
      positions: ["左侧", "右侧", "后脑", "雪镜边缘"],
      engraveLabel: "名字 / 队伍编号",
    } : CLOTHING_PRODUCT_TYPES.has(template.type) ? {
      materials: uniqueTemplateValues([incomingMaterial, "三层防水布", "再生尼龙", "抓绒内胆"]),
      sizes: uniqueTemplateValues([incomingSize, "S", "M", "L", "XL"]),
      mainColors: [["雪白", "#F8FAFC"], ["冰蓝", "#BFE3F8"], ["炭黑", "#111827"], ["雾灰", "#9CA3AF"]],
      accentColors: [["电光蓝", "#0EA5E9"], ["荧光绿", "#84CC16"], ["橙色", "#F97316"], ["银灰", "#CBD5E1"]],
      positions: ["胸前", "袖口", "后背", "下摆"],
      engraveLabel: "名字 / 编号",
    } : {
      materials: uniqueTemplateValues([incomingMaterial, "925银", "18K金"]),
      sizes: uniqueTemplateValues([incomingSize, "12号", "14号", "自定义"]),
      colors: [["银白", "#DDE3EA"], ["玫瑰金", "#E8B4A2"], ["暖金", "#D9B46E"], ["黑银", "#4B5563"]],
      engraveLabel: "刻字",
    },
  } : null;

  const baseTemplateCandidates: CreativeTemplate[] = [
    {
      id: "ring-star",
      category: "recommended",
      kind: "jewelry",
      icon: "ring",
      productType: "戒指",
      title: "星爪纪念戒",
      source: "Zhang Wei",
      sourceType: "创作者模板",
      img: "https://images.unsplash.com/photo-1605100804763-247f67b3557e?w=900&h=900&fit=crop&auto=format",
      prompt: "你想把这枚戒指定制成什么主题？",
      tags: ["宠物纪念", "名字刻字", "情侣礼物", "节日礼物", "上传参考图"],
      attrs: {
        materials: ["925银", "18K金", "铂金"],
        sizes: ["10号", "12号", "14号", "自定义"],
        colors: [["银白", "#DDE3EA"], ["玫瑰金", "#E8B4A2"], ["香槟金", "#D9B46E"], ["黑银", "#4B5563"]],
        engraveLabel: "刻字",
      },
    },
    ...TRY_ON_CREATION_TEMPLATES,
    {
      id: "necklace-moon",
      category: "shop",
      kind: "jewelry",
      icon: "necklace",
      productType: "项链",
      title: "星月故事项链",
      source: "Moon Studio",
      sourceType: "店铺模板",
      img: "https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?w=900&h=900&fit=crop&auto=format",
      prompt: "你想让这条项链表达什么故事？",
      tags: ["名字刻字", "情侣礼物", "节日礼物", "上传参考图"],
      attrs: {
        materials: ["925银镀金", "18K金", "珍珠母贝"],
        sizes: ["40cm", "45cm", "50cm", "可调节"],
        colors: [["月光银", "#E5E7EB"], ["暖金", "#D5A253"], ["贝母白", "#F7F3EA"], ["夜蓝", "#27364A"]],
        engraveLabel: "吊牌刻字",
      },
    },
    {
      id: "bracelet-cloud",
      category: "creator",
      kind: "jewelry",
      icon: "bracelet",
      productType: "手链",
      title: "流云轻叠手链",
      source: "Wang Fang",
      sourceType: "我的作品",
      img: "https://images.unsplash.com/photo-1611591437281-460bfbe1220a?w=900&h=900&fit=crop&auto=format",
      prompt: "你想让这条手链适合什么佩戴场景？",
      tags: ["日常佩戴", "名字刻字", "节日礼物", "上传参考图"],
      attrs: {
        materials: ["925银", "银镀金", "天然石"],
        sizes: ["15cm", "16cm", "17cm", "18cm"],
        colors: [["银白", "#DDE3EA"], ["雾蓝", "#A9C7D8"], ["浅金", "#DFC27B"], ["烟灰", "#6B7280"]],
        engraveLabel: "小牌刻字",
      },
    },
    {
      id: "jacket-snow",
      category: "recommended",
      kind: "clothing",
      icon: "jacket",
      productType: "滑雪服",
      title: "雪线定制滑雪服",
      source: "Northline Lab",
      sourceType: "店铺模板",
      img: PRODUCT_ASSETS.ski[0],
      prompt: "你想让这套服装适合什么场景或风格？",
      tags: ["日常穿搭", "户外运动", "滑雪场景", "街头风格", "上传参考图"],
      attrs: {
        sizes: ["S", "M", "L", "XL"],
        mainColors: [["雪白", "#F8FAFC"], ["冰蓝", "#BFE3F8"], ["炭黑", "#111827"], ["雾灰", "#9CA3AF"]],
        accentColors: [["电光蓝", "#0EA5E9"], ["荧光绿", "#84CC16"], ["橙色", "#F97316"], ["银灰", "#CBD5E1"]],
        positions: ["胸前", "袖口", "后背", "下摆"],
        engraveLabel: "名字 / 编号",
      },
    },
    {
      id: "pants-snow",
      category: "recommended",
      kind: "clothing",
      icon: "jacket",
      productType: "滑雪裤",
      title: "雪峰机能滑雪裤",
      source: "Northline Lab",
      sourceType: "店铺模板",
      img: PRODUCT_ASSETS.ski[1],
      prompt: "你想让这条滑雪裤适合什么雪况和穿搭风格？",
      tags: ["粉雪穿搭", "自由式", "队伍编号", "高对比配色", "上传参考图"],
      attrs: {
        materials: ["四向弹力防水面料", "三层防水布", "抓绒内胆"],
        sizes: ["S", "M", "L", "XL"],
        mainColors: [["雪白", "#F8FAFC"], ["亮粉", "#E11D48"], ["炭黑", "#111827"], ["雾灰", "#9CA3AF"]],
        accentColors: [["电光蓝", "#0EA5E9"], ["荧光绿", "#84CC16"], ["橙色", "#F97316"], ["银灰", "#CBD5E1"]],
        positions: ["左裤腿", "右裤腿", "膝部", "后腰"],
        engraveLabel: "名字 / 编号",
      },
    },
    {
      id: "helmet-snow",
      category: "recommended",
      kind: "gear",
      icon: "figure",
      productType: "滑雪头盔",
      title: "极镜一体滑雪头盔",
      source: "Snowline Gear",
      sourceType: "品牌模板",
      img: PRODUCT_ASSETS.ski[2],
      prompt: "你想让头盔和雪镜呈现什么配色与队伍标识？",
      tags: ["一体雪镜", "队伍标识", "镜片配色", "安全装备", "上传参考图"],
      attrs: {
        materials: ["PC外壳", "EPS缓冲", "MIPS结构"],
        sizes: ["M", "L", "可调节"],
        mainColors: [["雪白", "#F8FAFC"], ["夜幕黑", "#111827"], ["冰蓝", "#BFE3F8"], ["信号红", "#DC2626"]],
        accentColors: [["镜片蓝", "#0EA5E9"], ["镜片金", "#D9B46E"], ["荧光绿", "#84CC16"], ["银灰", "#CBD5E1"]],
        positions: ["左侧", "右侧", "后脑", "雪镜边缘"],
        engraveLabel: "名字 / 队伍编号",
      },
    },
    {
      id: "urban-shell",
      category: "shop",
      kind: "clothing",
      icon: "jacket",
      productType: "服装",
      title: "云境机能冲锋衣",
      source: "Northline Lab",
      sourceType: "商家模板",
      img: "https://images.unsplash.com/photo-1523398002811-999ca8dec234?w=900&h=900&fit=crop&auto=format",
      prompt: "你想让这件外套适合通勤、露营还是城市穿搭？",
      tags: ["日常穿搭", "露营通勤", "街头风格", "名字编号", "上传参考图"],
      attrs: {
        materials: ["防泼水尼龙", "轻量软壳", "再生聚酯", "抓绒内胆"],
        sizes: ["S", "M", "L", "XL"],
        mainColors: [["雾白", "#F8FAFC"], ["松石绿", "#0F766E"], ["岩灰", "#64748B"], ["炭黑", "#111827"]],
        accentColors: [["湖蓝", "#38BDF8"], ["柠檬黄", "#FACC15"], ["落日橙", "#F97316"], ["银灰", "#CBD5E1"]],
        positions: ["胸前", "袖口", "后背", "帽檐"],
        engraveLabel: "名字 / 编号",
      },
    },
    {
      id: "aurora-board",
      category: "recommended",
      kind: "gear",
      icon: "snowboard",
      productType: "滑雪板",
      title: "极光自由式滑雪板",
      source: "Snowline Gear",
      sourceType: "商家模板",
      img: PRODUCT_ASSETS.ski[3],
      prompt: "你想让这块滑雪板适合什么雪道和风格？",
      tags: ["自由式", "粉雪", "公园玩法", "极光渐变", "上传参考图"],
      attrs: {
        materials: ["枫木芯", "碳纤加强", "玻纤复合", "烧结板底"],
        sizes: ["148cm", "152cm", "156cm", "160cm"],
        mainColors: [["极光蓝", "#0EA5E9"], ["雪雾白", "#F8FAFC"], ["夜幕黑", "#111827"], ["冰川绿", "#14B8A6"]],
        accentColors: [["荧光绿", "#84CC16"], ["落日橙", "#F97316"], ["银灰", "#CBD5E1"], ["玫红", "#E11D48"]],
        positions: ["板头", "板尾", "板面中央", "固定器区"],
        engraveLabel: "名字 / 板号",
      },
    },
    {
      id: "scarf-ring",
      category: "shop",
      kind: "jewelry",
      icon: "pendant",
      productType: "服装配饰",
      title: "曜石丝巾扣",
      source: "Aurora Atelier",
      sourceType: "品牌模板",
      img: PRODUCT_ASSETS.fashionAccessories[0],
      prompt: "你想让这个服装配饰搭配什么穿搭或礼物场景？",
      tags: ["通勤穿搭", "礼物包装", "名字刻字", "包带搭配", "上传参考图"],
      attrs: {
        materials: ["合金镀银", "玫瑰金", "哑光黑", "珐琅"],
        sizes: ["小号", "中号", "大号", "可调节"],
        colors: [["银白", "#DDE3EA"], ["玫瑰金", "#E8B4A2"], ["雾黑", "#111827"], ["奶油白", "#F7F3EA"]],
        engraveLabel: "缩写 / 图案",
      },
    },
    {
      id: "car-fragrance",
      category: "recommended",
      kind: "gear",
      icon: "figure",
      productType: "汽车配饰",
      title: "星环车载香氛",
      source: "Drift Auto Lab",
      sourceType: "商家模板",
      img: PRODUCT_ASSETS.carAccessories[0],
      prompt: "你想让这个车载配饰呈现什么车内风格？",
      tags: ["车内氛围", "车牌缩写", "礼物推荐", "运动风", "上传参考图"],
      attrs: {
        materials: ["铝合金", "硅胶", "植鞣皮", "ABS"],
        sizes: ["出风口", "中控台", "后视镜", "通用"],
        colors: [["曜石黑", "#111827"], ["银灰", "#CBD5E1"], ["赛车红", "#DC2626"], ["森林绿", "#166534"]],
        engraveLabel: "车牌 / 名字",
      },
    },
    {
      id: "phone-case",
      category: "creator",
      kind: "gear",
      icon: "figure",
      productType: "电子饰品",
      title: "透明磁吸手机壳",
      source: "Circuit Case",
      sourceType: "我的作品",
      img: PRODUCT_ASSETS.electronics[0],
      prompt: "你想让这个电子饰品表达什么图案或故事？",
      tags: ["照片定制", "名字缩写", "情侣礼物", "桌面搭配", "上传参考图"],
      attrs: {
        materials: ["透明TPU", "磨砂PC", "磁吸环", "金属贴片"],
        sizes: ["iPhone", "Android", "小尺寸", "大尺寸"],
        colors: [["透明", "#F8FAFC"], ["冰蓝", "#BAE6FD"], ["烟灰", "#64748B"], ["荧光绿", "#84CC16"]],
        engraveLabel: "名字 / 图案",
      },
    },
    {
      id: "tote-bag",
      category: "shop",
      kind: "clothing",
      icon: "jacket",
      productType: "箱包",
      title: "云朵托特包",
      source: "Bag Atelier",
      sourceType: "创作者模板",
      img: PRODUCT_ASSETS.bags[0],
      prompt: "你想让这个箱包适合什么生活方式或送礼场景？",
      tags: ["通勤包", "旅行收纳", "礼物包装", "刺绣名字", "上传参考图"],
      attrs: {
        materials: ["帆布", "尼龙", "皮革边", "防泼水织物"],
        sizes: ["小号", "中号", "大号", "套装"],
        mainColors: [["奶油白", "#F7F3EA"], ["雾蓝", "#A9C7D8"], ["炭黑", "#111827"], ["卡其", "#B59B72"]],
        accentColors: [["湖蓝", "#38BDF8"], ["暖金", "#D5A253"], ["玫红", "#E11D48"], ["银灰", "#CBD5E1"]],
        positions: ["包身", "肩带", "包牌", "内衬"],
        engraveLabel: "刺绣 / 包牌",
      },
    },
  ];
  const retiredTemplateTitles = new Set(["雪线定制滑雪服", "极光自由式滑雪板", "雪峰机能滑雪裤", "极镜一体滑雪头盔", "云境机能冲锋衣"]);
  const baseTemplates = baseTemplateCandidates.filter(templateItem => !retiredTemplateTitles.has(templateItem.title));

  const templates = incomingTemplate ? [incomingTemplate, ...baseTemplates] : baseTemplates;
  const [savedDraft] = useState<CreateDraft | null>(() => incomingTemplate ? null : readStored<CreateDraft | null>("atelier.createDraft", null));
  const defaultTemplate = incomingTemplate ?? templates.find(item => item.id === savedDraft?.templateId) ?? baseTemplates[0];
  const draftMatchesTemplate = savedDraft?.templateId === defaultTemplate.id;
  const [designMode] = useState<"custom"|"free">(savedDraft?.designMode ?? "custom");
  const [selectedTemplate, setSelectedTemplate] = useState<CreativeTemplate | null>(defaultTemplate);
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const [templateTab, setTemplateTab] = useState<CreativeTemplate["category"]>("recommended");
  const [viewMode, setViewMode] = useState<"front"|"side"|"detail"|"tryon">("front");
  const [prompt, setPrompt] = useState(draftMatchesTemplate ? savedDraft?.prompt ?? "" : "");
  const [referenceName, setReferenceName] = useState(draftMatchesTemplate ? savedDraft?.referenceName ?? "" : "");
  const [referencePreview, setReferencePreview] = useState("");
  const [referenceError, setReferenceError] = useState("");
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const [attrsOpen, setAttrsOpen] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [generationError, setGenerationError] = useState("");
  const [generatedDesign, setGeneratedDesign] = useState<CreateDesignResult | null>(draftMatchesTemplate ? savedDraft?.generatedDesign ?? null : null);
  const [aiGuide, setAiGuide] = useState<AiGuideResponse | null>(null);
  const [aiHistory, setAiHistory] = useState<AiGuideMessage[]>([]);
  const [aiConversation, setAiConversation] = useState<AiConversationItem[]>(draftMatchesTemplate ? savedDraft?.aiConversation ?? [] : []);
  const [quotedAiItem, setQuotedAiItem] = useState<AiConversationItem | null>(null);
  const [appliedConversationId, setAppliedConversationId] = useState(draftMatchesTemplate ? savedDraft?.appliedConversationId ?? "" : "");
  const [selectedConceptId, setSelectedConceptId] = useState(draftMatchesTemplate ? savedDraft?.selectedConceptId ?? "" : "");
  const [designVersions, setDesignVersions] = useState<CreateDesignVersion[]>(draftMatchesTemplate ? savedDraft?.designVersions ?? [] : []);
  const [draftNotice, setDraftNotice] = useState(draftMatchesTemplate && savedDraft?.updatedAt ? "已恢复上次未完成的创作" : "");
  const [aiStage, setAiStage] = useState<"idle" | "understanding" | "generating">("idle");
  const [material, setMaterial] = useState(draftMatchesTemplate ? savedDraft?.material ?? defaultTemplate.attrs.materials?.[0] ?? "" : defaultTemplate.attrs.materials?.[0] ?? "");
  const [size, setSize] = useState(draftMatchesTemplate ? savedDraft?.size ?? defaultTemplate.attrs.sizes?.[0] ?? "" : defaultTemplate.attrs.sizes?.[0] ?? "");
  const [tone, setTone] = useState(draftMatchesTemplate ? savedDraft?.tone ?? defaultTemplate.attrs.colors?.[0]?.[0] ?? defaultTemplate.attrs.mainColors?.[0]?.[0] ?? "" : defaultTemplate.attrs.colors?.[0]?.[0] ?? defaultTemplate.attrs.mainColors?.[0]?.[0] ?? "");
  const [accentTone, setAccentTone] = useState(draftMatchesTemplate ? savedDraft?.accentTone ?? defaultTemplate.attrs.accentColors?.[0]?.[0] ?? "" : defaultTemplate.attrs.accentColors?.[0]?.[0] ?? "");
  const [position, setPosition] = useState(draftMatchesTemplate ? savedDraft?.position ?? defaultTemplate.attrs.positions?.[0] ?? "" : defaultTemplate.attrs.positions?.[0] ?? "");
  const [engraving, setEngraving] = useState(draftMatchesTemplate ? savedDraft?.engraving ?? "" : "");

  useEffect(() => {
    if (!selectedTemplate) return;
    const timer = window.setTimeout(() => {
      const draft: CreateDraft = {
        templateId: selectedTemplate.id,
        designMode,
        selectedTags: [],
        prompt,
        referenceName,
        material,
        size,
        tone,
        accentTone,
        position,
        engraving,
        updatedAt: Date.now(),
        generatedDesign,
        aiConversation,
        appliedConversationId,
        selectedConceptId,
        designVersions,
      };
      try {
        window.localStorage.setItem("atelier.createDraft", JSON.stringify(draft));
      } catch {
        setGenerationError("草稿自动保存失败，请检查浏览器存储权限");
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [selectedTemplate, designMode, prompt, referenceName, material, size, tone, accentTone, position, engraving, generatedDesign, aiConversation, appliedConversationId, selectedConceptId, designVersions]);

  useEffect(() => {
    if (!draftNotice) return;
    const timer = window.setTimeout(() => setDraftNotice(""), 3200);
    return () => window.clearTimeout(timer);
  }, [draftNotice]);

  useEffect(() => {
    const hasWork = Boolean(prompt.trim() || generatedDesign || aiConversation.length || engraving.trim() || referenceName);
    if (!hasWork) return;
    const preventAccidentalExit = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", preventAccidentalExit);
    return () => window.removeEventListener("beforeunload", preventAccidentalExit);
  }, [prompt, generatedDesign, aiConversation.length, engraving, referenceName]);

  const tabLabels: [CreativeTemplate["category"], string][] = [
    ["recommended", "推荐"],
    ["shop", "店铺"],
    ["creator", "我的作品"],
    ["saved", "我的收藏"],
  ];
  const viewLabels = [["front", "正面"], ["side", "侧面"], ["detail", "细节"], ["tryon", "佩戴"]] as const;
  const currentViewIndex = Math.max(0, viewLabels.findIndex(([id]) => id === viewMode));
  const currentViewLabel = viewLabels[currentViewIndex]?.[1] ?? "视角";
  const cycleViewMode = () => {
    const nextView = viewLabels[(currentViewIndex + 1) % viewLabels.length][0];
    setViewMode(nextView);
  };
  const shownTemplates = templates.filter(item => item.category === templateTab);
  const colorOptions = selectedTemplate?.attrs.colors ?? selectedTemplate?.attrs.mainColors ?? [];
  const materialOptions = selectedTemplate?.attrs.materials ?? [];
  const sizeOptions = selectedTemplate?.attrs.sizes ?? [];
  const positionOptions = selectedTemplate?.attrs.positions ?? [];
  const activeMaterial = materialOptions.includes(material) ? material : materialOptions[0];
  const activeSize = sizeOptions.includes(size) ? size : sizeOptions[0];
  const activeTone = colorOptions.find(([label]) => label === tone) ?? colorOptions[0];
  const activeAccent = selectedTemplate?.attrs.accentColors?.find(([label]) => label === accentTone) ?? selectedTemplate?.attrs.accentColors?.[0];
  const activePosition = positionOptions.includes(position) ? position : positionOptions[0];
  const aiQuestion = selectedTemplate?.prompt ?? (designMode === "free" ? "先描述想法，AI 会推荐可定制模板。" : "请选择一个产品模板后开始定制。");
  const isSkiPantsTemplate = Boolean(selectedTemplate && (selectedTemplate.productType.includes("滑雪裤") || selectedTemplate.title.includes("滑雪裤")));
  const aiDesignerRole = selectedTemplate
    ? /服装|T恤|长袖|裤子|半身裙|睡衣|滑雪服|滑雪裤|帽子|鞋履/.test(selectedTemplate.productType)
      ? "服装设计师"
      : /戒指|项链|手链|耳饰|珠宝/.test(selectedTemplate.productType)
        ? "珠宝设计师"
        : /箱包/.test(selectedTemplate.productType)
          ? "箱包设计师"
          : /汽车/.test(selectedTemplate.productType)
            ? "汽车配饰设计师"
            : /滑雪板|滑雪头盔|运动/.test(selectedTemplate.productType)
              ? "运动装备设计师"
              : "产品设计师"
    : "产品设计师";
  const placeholder = selectedTemplate
    ? selectedTemplate.kind === "gear"
      ? "像和设计师聊天一样说：为什么想做它、希望它给人什么感觉……"
      : selectedTemplate.kind === "clothing"
      ? isSkiPantsTemplate
        ? "告诉我这条滑雪裤属于怎样的人，或想记录怎样的一次滑行……"
        : "告诉我你想穿着它去哪里，以及希望自己看起来是什么感觉……"
      : "告诉我这件产品背后的故事、为谁而做，或希望它代表什么……"
    : designMode === "free"
      ? "先说一个故事、一种感觉或一个想留住的瞬间"
      : "选择模板后，我们一起把你的想法变成产品";
  const aiGuideStatus = aiGuide?.mode === "live" ? "正在与你共创" : aiGuide ? "演示共创" : "先理解你，再做设计";
  const aiGuideQuestion = aiGuide?.nextQuestion || aiGuide?.reply || (selectedTemplate
    ? `我会以${aiDesignerRole}的方式和你一起完成它。先告诉我：你为什么想做「${selectedTemplate.title}」，或者希望它让人感受到什么？`
    : aiQuestion);
  const aiGuideLines = selectedTemplate?.kind === "clothing"
    ? [
        "我想穿着它去一个特别的地方，希望照片里很有辨识度",
        "这是为我自己做的，希望日常耐看，但保留一点只属于我的细节",
        "我有一段经历想放进设计里，但还不知道该用什么图案表达",
      ]
    : selectedTemplate?.kind === "gear"
      ? [
          "我想让它代表一次难忘的旅行或运动经历",
          "我希望它看起来有速度感，但不要像普通运动装备",
          "我有喜欢的颜色和照片，想让它们变成产品上的视觉语言",
        ]
      : [
          "这是送给重要的人的礼物，我想把我们的故事留在上面",
          "我想纪念一个人或一段关系，但不希望设计太直白",
          "这是为我自己做的，希望日常能戴，又有只有我懂的细节",
        ];

  const guideChoicesFor = (guide: AiGuideResponse) => {
    if (guide.status !== "needs_clarification" || !selectedTemplate) return [];
    const missingContext = `${guide.missingFields.join(" ")} ${guide.nextQuestion}`;
    if (/use.?case|场景|为谁|送给|使用/.test(missingContext)) {
      return selectedTemplate.kind === "jewelry"
        ? ["送给重要的人", "纪念一段故事", "日常表达自己", "特别日子佩戴"]
        : ["日常使用", "旅行或运动", "送给重要的人", "拍照与展示"];
    }
    if (/color|颜色|配色/.test(missingContext)) return ["柔和低饱和", "黑白克制", "自然大地色", "高对比亮色"];
    if (/personal|名字|文字|符号|个性/.test(missingContext)) return ["藏入名字缩写", "变成抽象符号", "保留一个日期", "先不加文字"];
    if (/style|风格|感觉|气质/.test(missingContext)) return ["克制耐看", "温柔有故事", "大胆有力量", "轻松有趣"];
    return selectedTemplate.kind === "jewelry"
      ? ["温柔但不甜腻", "有纪念感但不直白", "日常耐看", "先给我三个方向"]
      : ["更像我一点", "简洁但有辨识度", "适合真实使用", "先给我三个方向"];
  };

  const selectTemplate = (item: CreativeTemplate) => {
    setSelectedTemplate(item);
    setMaterial(item.attrs.materials?.[0] ?? "");
    setSize(item.attrs.sizes?.[0] ?? "");
    setTone(item.attrs.colors?.[0]?.[0] ?? item.attrs.mainColors?.[0]?.[0] ?? "");
    setAccentTone(item.attrs.accentColors?.[0]?.[0] ?? "");
    setPosition(item.attrs.positions?.[0] ?? "");
    setViewMode("front");
    setGeneratedDesign(null);
    setAiGuide(null);
    setAiHistory([]);
    setAiConversation([]);
    setQuotedAiItem(null);
    setAppliedConversationId("");
    setSelectedConceptId("");
    setDesignVersions([]);
    setAiStage("idle");
    setPrompt("");
    setDraftNotice("已切换模板");
    setTemplatePickerOpen(false);
  };

  const handleVoiceInput = () => {
    const SpeechRecognitionCtor = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
    if (!SpeechRecognitionCtor) {
      setVoiceError("当前浏览器暂不支持语音识别，请使用文字输入");
      return;
    }

    const recognition = new SpeechRecognitionCtor();
    recognition.lang = "zh-CN";
    recognition.continuous = false;
    recognition.interimResults = false;
    setVoiceListening(true);
    setVoiceError("");
    recognition.onresult = (event: any) => {
      const transcript = event.results?.[0]?.[0]?.transcript?.trim() ?? "";
      if (transcript) {
        setPrompt(prev => `${prev}${prev ? " " : ""}${transcript}`.slice(0, 240));
      }
    };
    recognition.onerror = () => setVoiceError("没有识别到语音，请检查麦克风权限后重试");
    recognition.onend = () => setVoiceListening(false);
    recognition.start();
  };

  const handleReferenceUpload = (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setReferenceError("请选择图片文件");
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setReferenceError("图片需小于 8MB");
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      setReferenceName(file.name);
      setReferencePreview(String(reader.result ?? ""));
      setReferenceError("");
    };
    reader.onerror = () => setReferenceError("图片读取失败，请重新选择");
    reader.readAsDataURL(file);
  };

  const buildDesignAttributes = () => ({
    material: activeMaterial,
    color: activeTone?.[0],
    accent: activeAccent?.[0],
    size: activeSize,
    position: activePosition,
    engraving,
    view: currentViewLabel,
  });

  const handleGenerate = async (promptOverride?: string) => {
    const payload = buildCompletedPayload();
    if (!payload) {
      setTemplatePickerOpen(true);
      return;
    }
    const submittedPrompt = (promptOverride ?? prompt).trim();
    if (!submittedPrompt) {
      setGenerationError("先告诉 AI 你的设计想法");
      return;
    }
    const quoteContent = quotedAiItem?.content.trim() ?? "";
    const quoteImageUrl = quotedAiItem?.imageUrl;
    if (!quoteImageUrl) setSelectedConceptId("");
    const requestPrompt = quoteContent
      ? `基于你刚才的方案“${quoteContent}”，请按以下要求修改：${submittedPrompt}`
      : submittedPrompt;
    const userItem: AiConversationItem = {
      id: `user-${Date.now()}`,
      role: "user",
      content: submittedPrompt,
      quote: quoteContent || undefined,
    };
    setAiConversation(previous => [...previous, userItem].slice(-14));
    setPrompt("");
    setQuotedAiItem(null);
    setGenerating(true);
    setAiStage("understanding");
    setGenerationError("");
    try {
      const attributes = buildDesignAttributes();
      const guide = await guideProductDesign({
        templateId: selectedTemplate!.id,
        title: selectedTemplate!.title,
        productType: selectedTemplate!.productType,
        source: selectedTemplate!.source,
        sourceImageUrl: selectedTemplate!.img,
        referenceImage: quoteImageUrl || referencePreview || undefined,
        prompt: requestPrompt,
        attributes,
        history: aiHistory,
      });
      setAiGuide(guide);
      const assistantContent = [guide.reply, guide.nextQuestion].filter(Boolean).join(" ") || "我已经理解你的方向，可以继续细化或生成候选效果。";
      setAiHistory(previous => [
        ...previous,
        { role: "user", content: requestPrompt },
        { role: "assistant", content: assistantContent },
      ].slice(-10) as AiGuideMessage[]);
      setAiConversation(previous => [
        ...previous,
        {
          id: `assistant-${Date.now()}`,
          role: "assistant",
          content: assistantContent,
          choices: guideChoicesFor(guide),
          brief: guide.brief,
          concepts: guide.status === "ready_to_generate" && !quoteImageUrl ? guide.concepts : undefined,
        } satisfies AiConversationItem,
      ].slice(-14));

      if (guide.status === "needs_clarification") {
        setAiStage("idle");
        setGenerating(false);
        return;
      }

      if (!quoteImageUrl) {
        setAiStage("idle");
        setGenerating(false);
        return;
      }

      setAiStage("generating");
      const result = await generateProductDesign({
        templateId: selectedTemplate!.id,
        title: selectedTemplate!.title,
        productType: selectedTemplate!.productType,
        source: selectedTemplate!.source,
        sourceImageUrl: selectedTemplate!.img,
        referenceImage: quoteImageUrl || referencePreview || undefined,
        prompt: guide.generationPrompt || requestPrompt,
        attributes,
      });
      setAiConversation(previous => [
        ...previous,
        {
          id: `candidate-${Date.now()}`,
          role: "assistant",
          content: "我先把我们刚才确认的方向做成了一张视觉草案。它不是最终答案——你可以直接告诉我哪里像你、哪里还不够像你。",
          imageUrl: result.imageUrl,
          generationId: result.generationId,
          mode: result.mode,
          brief: guide.brief,
        } satisfies AiConversationItem,
      ].slice(-14));
      setAiStage("idle");
      setGenerating(false);
    } catch (error) {
      setGenerationError(error instanceof Error ? error.message : "AI 服务暂时不可用，请稍后重试");
      setAiStage("idle");
      setGenerating(false);
    }
  };

  const handleSelectConcept = async (concept: AiDesignConcept) => {
    if (!selectedTemplate || generating) return;
    setSelectedConceptId(concept.id);
    setGenerating(true);
    setAiStage("generating");
    setGenerationError("");
    setAiConversation(previous => [
      ...previous,
      {
        id:`concept-choice-${Date.now()}`,
        role:"user",
        content:`我选择「${concept.title}」方向，请先做一版视觉草案。`,
      } satisfies AiConversationItem,
    ].slice(-14));
    setAiHistory(previous => [
      ...previous,
      {role:"user", content:`选择设计方向：${concept.title}。${concept.summary}`},
    ].slice(-10) as AiGuideMessage[]);
    try {
      const result = await generateProductDesign({
        templateId:selectedTemplate.id,
        title:selectedTemplate.title,
        productType:selectedTemplate.productType,
        source:selectedTemplate.source,
        sourceImageUrl:selectedTemplate.img,
        referenceImage:referencePreview || undefined,
        prompt:concept.generationPrompt,
        attributes:buildDesignAttributes(),
      });
      const candidateBrief = aiGuide ? {...aiGuide.brief, designElements:concept.designMoves} : undefined;
      setAiConversation(previous => [
        ...previous,
        {
          id:`candidate-${Date.now()}`,
          role:"assistant",
          content:`这是「${concept.title}」方向的第一张视觉草案。我重点落实了${concept.designMoves.slice(0, 2).join("、")}；你可以继续告诉我哪里需要更像你。`,
          imageUrl:result.imageUrl,
          generationId:result.generationId,
          mode:result.mode,
          brief:candidateBrief,
        } satisfies AiConversationItem,
      ].slice(-14));
    } catch (error) {
      setGenerationError(error instanceof Error ? error.message : "视觉草案生成失败，请稍后重试");
      setSelectedConceptId("");
    } finally {
      setAiStage("idle");
      setGenerating(false);
    }
  };

  const handleApplyCandidate = (item: AiConversationItem) => {
    if (!selectedTemplate || !item.imageUrl || !item.generationId || !item.mode) return;

    const currentVersion: CreateDesignVersion = generatedDesign
      ? {
          ...generatedDesign,
          id: `version-${Date.now()}`,
          createdAt: Date.now(),
          label: "上一版设计",
        }
      : {
          imageUrl: selectedTemplate.img,
          generationId: `template:${selectedTemplate.id}`,
          mode: "demo",
          id: `version-${Date.now()}`,
          createdAt: Date.now(),
          label: "初始模板",
        };

    setDesignVersions((previous) => [...previous.slice(-7), currentVersion]);
    setGeneratedDesign({ imageUrl: item.imageUrl, generationId: item.generationId, mode: item.mode });
    setAppliedConversationId(item.id);
    setGenerationError("");
    setDraftNotice("方案已应用，可随时回退");
  };

  const handleUndoDesign = () => {
    const previous = designVersions[designVersions.length - 1];
    if (!previous) return;

    setDesignVersions((versions) => versions.slice(0, -1));
    setGeneratedDesign(
      previous.generationId.startsWith("template:")
        ? null
        : {
            imageUrl: previous.imageUrl,
            generationId: previous.generationId,
            mode: previous.mode,
          },
    );
    setAppliedConversationId("");
    setGenerationError("");
    setDraftNotice("已回到上一版");
  };

  const buildCompletedPayload = (): CreatedProductPayload | null => {
    if (!selectedTemplate) return null;
    const selectedConcept = aiConversation
      .flatMap(item => item.concepts ?? [])
      .find(concept => concept.id === selectedConceptId);
    const matchedProduct =
      (template && selectedTemplate.id === `incoming-${template.id}` ? template : null) ??
      products.find(product => product.title === selectedTemplate.title) ??
      products.find(product => product.type === selectedTemplate.productType && product.creator === selectedTemplate.source) ??
      products.find(product => product.type === selectedTemplate.productType) ??
      products[0] ??
      PRODUCTS[0];

    const fallbackPrice = selectedTemplate.kind === "gear" ? "¥1,680" : selectedTemplate.kind === "clothing" ? "¥899" : "¥680";
    const item = {
      ...matchedProduct,
      title: selectedTemplate.title,
      type: selectedTemplate.productType,
      creator: selectedTemplate.source,
      img: generatedDesign?.imageUrl || selectedTemplate.img,
      material: activeMaterial ?? matchedProduct.material,
      size: activeSize ?? matchedProduct.size,
      price: matchedProduct.price ?? fallbackPrice,
      tag: "AI定制",
      story: selectedConcept?.summary || aiGuide?.reply || prompt || matchedProduct.story,
    } as ProductItem;

    return {
      item,
      generationId: generatedDesign?.generationId,
      aiMode: generatedDesign?.mode,
      attrs: {
        material: activeMaterial,
        color: activeTone?.[0],
        accent: activeAccent?.[0],
        size: activeSize,
        position: activePosition,
        engraving,
        view: currentViewLabel,
        prompt: selectedConcept?.generationPrompt || aiGuide?.generationPrompt || prompt,
        reference: referenceName || undefined,
      },
    };
  };

  const handleCompleteCreate = () => {
    const payload = buildCompletedPayload();
    if (!payload) {
      setTemplatePickerOpen(true);
      return;
    }
    window.localStorage.removeItem("atelier.createDraft");
    onComplete(payload);
  };

  return (
    <div className="premium-create relative h-full overflow-hidden bg-[#F7F8FB]">
      {draftNotice && (
        <div
          role="status"
          className="pointer-events-none absolute left-1/2 top-2 z-[80] flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-slate-950/88 px-3 py-2 text-[11px] font-bold text-white shadow-lg backdrop-blur-md"
        >
          <Check size={13} />
          {draftNotice}
        </div>
      )}
      <div className="flex h-full flex-col px-4 pb-2 pt-3">
        <main className="flex min-h-0 flex-1 flex-col gap-1.5">
          <section data-testid="create-hero" className="flex h-[390px] flex-shrink-0 flex-col overflow-hidden rounded-[28px] bg-white shadow-[0_18px_48px_rgba(15,23,42,0.08)]">
            <div className="relative min-h-0 flex-1 overflow-hidden rounded-[28px] bg-gradient-to-br from-slate-50 to-cyan-50">
              {!selectedTemplate ? (
                <div className="flex h-full flex-col items-center justify-center px-8 text-center">
                  <button
                    onClick={() => setTemplatePickerOpen(true)}
                    className="mb-4 flex h-20 w-20 items-center justify-center rounded-[26px] text-white shadow-[0_18px_34px_rgba(14,165,233,0.24)]"
                    style={{background:AG}}
                    aria-label="选择产品模板"
                  >
                    <Plus size={34} />
                  </button>
                  <h3 className="text-[23px] font-extrabold text-slate-950">选择产品模板</h3>
                  <p className="mt-1.5 text-[13px] leading-5 text-slate-500">从店铺或创作者模板开始创作</p>
                  <button
                    onClick={() => setTemplatePickerOpen(true)}
                    className="mt-5 h-11 rounded-full px-8 text-[14px] font-extrabold text-white shadow-[0_12px_26px_rgba(20,184,166,0.22)]"
                    style={{background:AG}}
                  >
                    选择模板
                  </button>
                </div>
              ) : (
                <>
                  <img src={generatedDesign?.imageUrl || selectedTemplate.img} alt={selectedTemplate.title} className="absolute inset-0 h-full w-full object-cover transition-opacity duration-500" />
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-950/70 via-slate-950/12 to-transparent" />
                  {generating && (
                    <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-slate-950/48 text-center text-white backdrop-blur-[3px]">
                      <div className="relative mb-4 flex h-20 w-20 items-center justify-center">
                        <span className="absolute inset-0 animate-ping rounded-full border border-white/35" />
                        <span className="absolute inset-2 animate-spin rounded-full border-2 border-white/25 border-t-white" />
                        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/16 shadow-xl backdrop-blur-md">
                          <Sparkles size={22} className="animate-pulse" />
                        </span>
                      </div>
                      <p className="text-[15px] font-extrabold">
                        {aiStage === "understanding" ? "正在理解你真正想表达的内容" : "正在把想法变成视觉草案"}
                      </p>
                      <p className="mt-1 text-[11px] text-white/72">
                        {aiStage === "understanding" ? "先理解故事、感受和使用场景，再讨论设计语言" : "正在结合你的故事、偏好与产品结构形成第一版"}
                      </p>
                    </div>
                  )}
                  <button
                    onClick={() => setTemplatePickerOpen(true)}
                    className="compact-icon-action compact-icon-tooltip-down-right absolute left-3 top-3 z-20 flex h-8 w-8 items-center justify-center rounded-full bg-white/88 text-slate-700 shadow-sm backdrop-blur-md transition-transform active:scale-95"
                    aria-label="切换模板"
                    title="切换模板"
                    data-tooltip="切换模板"
                  >
                    <Layers size={14} />
                  </button>
                  <div className="absolute right-3 top-3 z-20 flex items-center">
                    <button
                      onClick={handleCompleteCreate}
                      className="compact-icon-action compact-icon-tooltip-down-left flex h-8 w-8 items-center justify-center rounded-full text-white shadow-[0_12px_24px_rgba(20,184,166,0.28)] ring-1 ring-white/35 backdrop-blur-md transition-transform active:scale-95"
                      style={{background:AG}}
                      aria-label="完成创作"
                      title="完成创作"
                      data-tooltip="完成创作"
                    >
                      <CircleCheckBig size={15} />
                    </button>
                  </div>
                  <button
                    onClick={cycleViewMode}
                    className="compact-icon-action compact-icon-tooltip-up-left absolute bottom-3 right-3 z-20 flex h-8 w-8 items-center justify-center rounded-full bg-white/90 text-slate-800 shadow-sm backdrop-blur-md transition-transform active:scale-95"
                    aria-label={`切换产品视角，当前${currentViewLabel}`}
                    title={`切换视角：${currentViewLabel}`}
                    data-tooltip={`切换视角：${currentViewLabel}`}
                  >
                    <Eye size={14} />
                  </button>
              <div className="absolute bottom-3 left-3 z-30 flex items-center gap-1.5">
                <button
                  onClick={() => setAttrsOpen(true)}
                  className="compact-icon-action compact-icon-tooltip-up-right flex h-8 w-8 items-center justify-center rounded-full bg-white/92 text-slate-800 shadow-sm backdrop-blur-md"
                  aria-label="产品属性"
                  title="产品属性"
                  data-tooltip="产品属性"
                >
                  <Sliders size={14} className="text-[#0891B2]" />
                </button>
                {designVersions.length > 0 && (
                  <button
                    type="button"
                    onClick={handleUndoDesign}
                    aria-label="回到上一版"
                    title="回到上一版"
                    className="compact-icon-action compact-icon-tooltip-up-right flex h-8 w-8 items-center justify-center rounded-full bg-white/92 text-slate-800 shadow-sm backdrop-blur-md transition-transform active:scale-95"
                    data-tooltip="回到上一版"
                  >
                    <Undo2 size={14} />
                  </button>
                )}
              </div>
                </>
              )}
            </div>
          </section>

          <AiDesignConversation
            items={aiConversation}
            designerRole={aiDesignerRole}
            guideStatus={aiGuideStatus}
            guideQuestion={aiGuideQuestion}
            guideLines={aiGuideLines}
            prompt={prompt}
            placeholder={placeholder}
            quotedItem={quotedAiItem}
            referenceName={referenceName}
            referencePreview={referencePreview}
            error={referenceError || voiceError || generationError}
            voiceListening={voiceListening}
            generating={generating}
            appliedItemId={appliedConversationId}
            selectedConceptId={selectedConceptId}
            onPromptChange={setPrompt}
            onSubmit={() => void handleGenerate()}
            onChoose={choice => void handleGenerate(choice)}
            onQuote={item => {
              setQuotedAiItem(item);
              setGenerationError("");
            }}
            onClearQuote={() => setQuotedAiItem(null)}
            onApply={handleApplyCandidate}
            onSelectConcept={concept => void handleSelectConcept(concept)}
            onReferenceUpload={handleReferenceUpload}
            onClearReference={() => {
              setReferenceName("");
              setReferencePreview("");
              setReferenceError("");
            }}
            onVoiceInput={handleVoiceInput}
          />
        </main>
      </div>

      {templatePickerOpen && (
        <div className="absolute inset-0 z-40 bg-[#F7F8FB]">
          <div className="flex h-full flex-col px-4 pb-4 pt-5">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h2 className="text-[25px] font-extrabold text-slate-950">选择其他模板</h2>
                <p className="mt-0.5 text-[12px] text-slate-500">当前已推荐默认商品模板，也可以切换其他来源</p>
              </div>
              <button onClick={() => setTemplatePickerOpen(false)} className="flex h-10 w-10 items-center justify-center rounded-full bg-white shadow-sm ring-1 ring-slate-200">
                <X size={18} />
              </button>
            </div>
            <div className="mb-3 grid grid-cols-4 rounded-full bg-white p-1 shadow-sm ring-1 ring-slate-200">
              {tabLabels.map(([id, label]) => (
                <button
                  key={id}
                  onClick={() => setTemplateTab(id)}
                  className={`h-9 rounded-full text-[12px] font-extrabold ${templateTab === id ? "text-white" : "text-slate-500"}`}
                  style={templateTab === id ? {background:AG} : undefined}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto pr-1">
              <div className="grid gap-3">
                {shownTemplates.length ? shownTemplates.map(item => (
                  <button
                    key={item.id}
                    onClick={() => selectTemplate(item)}
                    className="flex gap-3 rounded-[24px] bg-white p-2 text-left shadow-[0_12px_34px_rgba(15,23,42,0.08)] ring-1 ring-slate-100"
                  >
                    <img src={item.img} alt={item.title} className="h-[122px] w-[128px] flex-shrink-0 rounded-[20px] object-cover" />
                    <div className="flex min-w-0 flex-1 flex-col py-1 pr-1">
                      <div className="mb-2 flex items-center gap-2">
                        <ProductIcon type={item.icon} size={32} />
                        <span className="rounded-full bg-slate-100 px-2 py-1 text-[10px] font-extrabold text-slate-600">{item.sourceType}</span>
                      </div>
                      <h3 className="truncate text-[17px] font-extrabold text-slate-950">{item.title}</h3>
                      <p className="mt-1 text-[12px] font-medium text-slate-500">{item.productType} · {item.source}</p>
                      <div className="mt-auto flex items-center justify-between">
                        <span className="text-[11px] font-bold text-slate-400">可定制属性 {Object.keys(item.attrs).length} 组</span>
                        <span className="flex items-center gap-1 text-[12px] font-extrabold text-[#0891B2]">
                          选择
                          <ChevronRight size={15} />
                        </span>
                      </div>
                    </div>
                  </button>
                )) : (
                  <div className="flex h-56 flex-col items-center justify-center rounded-[24px] bg-white text-center shadow-sm">
                    <ImageIcon size={34} className="mb-3 text-slate-300" />
                    <p className="text-[15px] font-extrabold text-slate-800">这里还没有模板</p>
                    <p className="mt-1 text-[12px] text-slate-500">可以先从推荐模板开始</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {attrsOpen && selectedTemplate && (
        <div className="absolute inset-0 z-50 flex items-end bg-slate-950/24 backdrop-blur-[2px]">
          <button className="absolute inset-0 cursor-default" onClick={() => setAttrsOpen(false)} aria-label="关闭属性设置" />
          <div className="relative max-h-[78%] w-full overflow-y-auto rounded-t-[30px] bg-white px-4 pb-4 pt-3 shadow-[0_-18px_52px_rgba(15,23,42,0.18)] scrollbar-hide">
            <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-slate-200" />
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[18px] font-extrabold text-slate-950">属性设置</h3>
                <p className="mt-0.5 text-[11px] font-semibold text-slate-400">{selectedTemplate.title}</p>
                <p className="mt-1 text-[9px] font-bold text-cyan-700">
                  {[activeMaterial, activeTone?.[0], activeSize].filter(Boolean).join(" · ")}
                </p>
              </div>
              <button onClick={() => setAttrsOpen(false)} className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-500">
                <X size={15} />
              </button>
            </div>

            <div className="space-y-2.5">
              {materialOptions.length > 0 && (
                <div className="rounded-[18px] bg-slate-50/90 p-3 ring-1 ring-slate-200/80">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-[11px] font-extrabold text-slate-700">材质</p>
                    <span className="text-[9px] font-bold text-slate-400">{activeMaterial}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {materialOptions.map(item => (
                      <button
                        key={item}
                        onClick={() => setMaterial(item)}
                        aria-pressed={activeMaterial === item}
                        className={`flex h-8 items-center gap-1 rounded-full px-3 text-[11px] font-extrabold transition-all ${
                          activeMaterial === item
                            ? "bg-slate-950 text-white shadow-[0_6px_14px_rgba(15,23,42,0.18)] ring-2 ring-cyan-300/80"
                            : "bg-white text-slate-600 ring-1 ring-slate-200"
                        }`}
                      >
                        {activeMaterial === item && <Check size={11} strokeWidth={3} />}
                        {item}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {colorOptions.length > 0 && (
                <div className="rounded-[18px] bg-slate-50/90 p-3 ring-1 ring-slate-200/80">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-[11px] font-extrabold text-slate-700">{selectedTemplate.kind === "clothing" || selectedTemplate.kind === "gear" ? "主色" : "颜色"}</p>
                    <span className="text-[9px] font-bold text-slate-400">{activeTone?.[0]}</span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {colorOptions.map(([label, color]) => (
                      <button
                        key={label}
                        onClick={() => setTone(label)}
                        aria-pressed={activeTone?.[0] === label}
                        className={`relative min-w-0 rounded-[14px] p-2 text-left transition-all ${
                          activeTone?.[0] === label
                            ? "bg-white shadow-sm ring-2 ring-slate-950"
                            : "bg-white/75 ring-1 ring-slate-200"
                        }`}
                      >
                        <span className="mb-1.5 block h-6 w-6 rounded-full border-2 border-white shadow-[0_2px_7px_rgba(15,23,42,0.16)]" style={{background:color}} />
                        <span className="block truncate text-[10px] font-extrabold text-slate-700">{label}</span>
                        {activeTone?.[0] === label && (
                          <span className="absolute right-1.5 top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-slate-950 text-white">
                            <Check size={9} strokeWidth={3} />
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {selectedTemplate.attrs.accentColors && (
                <div className="rounded-[18px] bg-slate-50/90 p-3 ring-1 ring-slate-200/80">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-[11px] font-extrabold text-slate-700">辅色</p>
                    <span className="text-[9px] font-bold text-slate-400">{activeAccent?.[0]}</span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {selectedTemplate.attrs.accentColors.map(([label, color]) => (
                      <button
                        key={label}
                        onClick={() => setAccentTone(label)}
                        aria-pressed={activeAccent?.[0] === label}
                        className={`relative min-w-0 rounded-[14px] p-2 text-left transition-all ${
                          activeAccent?.[0] === label
                            ? "bg-white shadow-sm ring-2 ring-slate-950"
                            : "bg-white/75 ring-1 ring-slate-200"
                        }`}
                      >
                        <span className="mb-1.5 block h-6 w-6 rounded-full border-2 border-white shadow-[0_2px_7px_rgba(15,23,42,0.16)]" style={{background:color}} />
                        <span className="block truncate text-[10px] font-extrabold text-slate-700">{label}</span>
                        {activeAccent?.[0] === label && (
                          <span className="absolute right-1.5 top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-slate-950 text-white">
                            <Check size={9} strokeWidth={3} />
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-[1fr_1.08fr] gap-2.5">
                {sizeOptions.length > 0 && (
                  <div className="rounded-[18px] bg-slate-50/90 p-3 ring-1 ring-slate-200/80">
                    <div className="mb-2 flex items-center justify-between">
                      <p className="text-[11px] font-extrabold text-slate-700">{selectedTemplate.kind === "gear" ? "板长" : selectedTemplate.kind === "clothing" ? "尺码" : "尺寸"}</p>
                      <span className="text-[9px] font-bold text-slate-400">{activeSize}</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {sizeOptions.map(item => (
                        <button
                          key={item}
                          onClick={() => setSize(item)}
                          aria-pressed={activeSize === item}
                          className={`flex h-8 items-center gap-1 rounded-full px-2.5 text-[10px] font-extrabold transition-all ${
                            activeSize === item
                              ? "bg-slate-950 text-white shadow-sm ring-2 ring-cyan-300/80"
                              : "bg-white text-slate-600 ring-1 ring-slate-200"
                          }`}
                        >
                          {activeSize === item && <Check size={10} strokeWidth={3} />}
                          {item}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <div className="rounded-[18px] bg-slate-50/90 p-3 ring-1 ring-slate-200/80">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-[11px] font-extrabold text-slate-700">{selectedTemplate.attrs.engraveLabel ?? "刻字"}</p>
                    <span className="text-[9px] font-bold text-slate-400">{engraving.length}/16</span>
                  </div>
                  <div className="rounded-[13px] bg-white px-2.5 py-2 ring-1 ring-slate-200 focus-within:ring-2 focus-within:ring-cyan-200">
                    <input
                      value={engraving}
                      onChange={e => setEngraving(e.target.value.slice(0, 16))}
                      placeholder="名字 / 日期 / 暗号"
                      className="w-full bg-transparent text-[11px] outline-none placeholder:text-slate-400"
                    />
                  </div>
                </div>
              </div>

              {positionOptions.length > 0 && (
                <div className="rounded-[18px] bg-slate-50/90 p-3 ring-1 ring-slate-200/80">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-[11px] font-extrabold text-slate-700">{selectedTemplate.kind === "gear" ? "图案 / 贴纸位置" : "图案位置"}</p>
                    <span className="text-[9px] font-bold text-slate-400">{activePosition}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {positionOptions.map(item => (
                      <button
                        key={item}
                        onClick={() => setPosition(item)}
                        aria-pressed={activePosition === item}
                        className={`flex h-8 items-center gap-1 rounded-full px-3 text-[10px] font-extrabold transition-all ${
                          activePosition === item
                            ? "bg-slate-950 text-white shadow-sm ring-2 ring-cyan-300/80"
                            : "bg-white text-slate-600 ring-1 ring-slate-200"
                        }`}
                      >
                        {activePosition === item && <Check size={10} strokeWidth={3} />}
                        {item}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <button onClick={() => setAttrsOpen(false)} className="h-11 w-full rounded-[15px] text-[13px] font-extrabold text-white shadow-[0_9px_22px_rgba(15,23,42,0.18)]" style={{background:AG}}>
                应用属性
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── AI Results ────────────────────────────────────────────────────────────────
function AIResultsView({ payload, onBack, onSelect }: { payload: CreatedProductPayload; onBack: () => void; onSelect: (selection: DesignSelection) => void }) {
  const [chosen, setChosen] = useState<number|null>(null);
  const [tab, setTab] = useState<number|null>(null);
  const isOutdoor = ["服装", "滑雪服", "滑雪板"].includes(payload.item.type);
  const isJewelry = ["戒指", "项链", "手链", "耳饰", "吊坠"].includes(payload.item.type);
  const relatedImages = PRODUCTS
    .filter(product => product.id !== payload.item.id && (
      isOutdoor
        ? ["服装", "滑雪服", "滑雪板"].includes(product.type)
        : isJewelry
          ? ["戒指", "项链", "手链", "耳饰", "吊坠"].includes(product.type)
          : product.type === payload.item.type
    ))
    .map(product => product.img);
  const styles = isOutdoor
    ? ["雪场主视觉", "高对比拼色", "极简机能"]
    : isJewelry
      ? ["极简纪念", "立体细节", "几何抽象"]
      : ["品牌极简", "个性图案", "礼物版本"];
  const descriptions = isOutdoor
    ? [
        "保留现有版型和运动性能，用清晰主色建立雪场识别度，适合动态拍摄。",
        "使用更醒目的拼色与编号系统，强化团队感和远距离辨识度。",
        "减少装饰元素，以材质、结构线和小面积标识呈现机能感。",
      ]
    : isJewelry
      ? [
          "保留当前轮廓，用轻量线条和专属符号表达纪念意义，适合日常佩戴。",
          "强化主石或主题元素的立体层次，让细节在近距离更有辨识度。",
          "将主题转化成几何语言，整体更现代，也方便继续加入名字或日期。",
        ]
      : [
          "保留产品结构，用更克制的配色和标识建立专属版本。",
          "增加主题图案与名字信息，让作品更具个人辨识度。",
          "围绕送礼场景调整配色与文字，兼顾展示效果和使用体验。",
        ];
  const options: DesignSelection[] = styles.map((style, index) => ({
    id: index + 1,
    label: `方案 ${String.fromCharCode(65 + index)}`,
    style,
    material: payload.attrs.material || payload.item.material,
    price: payload.item.price,
    score: [96, 92, 88][index],
    desc: descriptions[index],
    img: index === 0 ? payload.item.img : (relatedImages[index - 1] ?? payload.item.img),
  }));
  const chosenOption = options.find(d => d.id === chosen);
  const decisionStats = [
    ["3", "可选方案"],
    ["96%", "最高匹配"],
    ["7-14天", "制作周期"],
  ];
  const compactDetails = (option: DesignSelection) => isOutdoor
    ? [["材质", option.material], ["风格", option.style], ["可调整", "配色 / 图案"]]
    : isJewelry
      ? [["材质", option.material], ["预算", option.price], ["刻字", "支持"]]
      : [["材质", option.material], ["风格", option.style], ["文字", "支持"]];
  const expandedDetails = (option: DesignSelection) => isOutdoor
    ? [["基础模板", payload.item.title], ["建议风格", option.style], ["可调整内容", "配色 / 图案 / 标识"], ["预计价格", option.price], ["预计周期", "10–18 个工作日"]]
    : [["基础模板", payload.item.title], ["建议风格", option.style], ["材质", option.material], ["预计价格", option.price], ["预计周期", "7–14 个工作日"]];

  return (
    <div className="h-full flex flex-col overflow-hidden bg-background">
      <div className="px-5 pt-12 pb-3 border-b border-border flex-shrink-0 bg-[#F6F7FB]/92 backdrop-blur-2xl">
        <button onClick={onBack} className="flex items-center gap-1 text-[13px] text-muted-foreground font-medium mb-2">
          <ChevronLeft size={15} /> 重新生成
        </button>
        <h1 className="text-[22px] font-extrabold" style={{fontFamily:"'Plus Jakarta Sans',sans-serif"}}>AI 设计方案</h1>
        <p className="text-[12px] text-muted-foreground mt-0.5">已为你生成 3 个专属设计方案，选择最满意的继续</p>
      </div>

      <div className="flex-1 overflow-y-auto scrollbar-hide px-5 pt-4 pb-24">
        <div className="grid grid-cols-3 gap-2 mb-4">
          {decisionStats.map(([value, label]) => (
            <div key={label} className="rounded-[12px] bg-card px-3 py-2 text-center shadow-sm" style={{border:SOFT_BORDER}}>
              <p className="text-[15px] font-extrabold leading-none" style={{background:AG,WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent"}}>{value}</p>
              <p className="text-[9px] text-muted-foreground mt-1">{label}</p>
            </div>
          ))}
        </div>
        <div className="rounded-[14px] px-4 py-3 mb-4" style={{background:AGS,border:"1px solid rgba(20,184,166,0.18)"}}>
          <div className="flex items-start gap-2">
            <Sparkles size={14} className="text-teal-600 flex-shrink-0 mt-0.5" />
            <div>
              <p className="text-[12px] font-bold text-foreground">推荐先看方案 A</p>
              <p className="text-[11px] text-muted-foreground leading-relaxed mt-0.5">它与当前模板和你的创作方向最匹配，也保留了继续调整的空间。</p>
            </div>
          </div>
        </div>
        <div className="space-y-4">
          {options.map(d => (
            <div key={d.id} onClick={() => setChosen(d.id)} role="button" tabIndex={0} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") setChosen(d.id); }}
              className={`w-full text-left rounded-[14px] border-2 overflow-hidden transition-all cursor-pointer ${chosen===d.id?"border-teal-500 shadow-lg":"border-border shadow-sm"} bg-card`}
              style={chosen===d.id ? {boxShadow:SOFT_SHADOW} : undefined}>
              <div className="relative h-52 bg-gray-100">
                <img src={d.img} alt={d.label} className="w-full h-full object-cover" />
                <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent" />
                <div className="absolute top-3 left-3 flex gap-2">
                  <span className="text-[12px] font-bold text-white bg-black/40 backdrop-blur-sm px-3 py-1 rounded-full">{d.label}</span>
                  <span className="text-[12px] font-bold text-white bg-black/40 backdrop-blur-sm px-3 py-1 rounded-full">{d.style}</span>
                </div>
                <div className="absolute bottom-3 left-3 right-3">
                  <div className="flex items-end justify-between">
                    <div>
                      <p className="text-[11px] text-white/70 font-medium">{d.material}</p>
                      <p className="text-[18px] font-extrabold text-white leading-tight">{d.price}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-[10px] text-white/70">方案匹配</p>
                      <p className={`text-[22px] font-extrabold leading-tight ${d.score>=95?"text-emerald-400":d.score>=85?"text-blue-300":"text-amber-400"}`}>{d.score}
                        <span className="text-[12px]">%</span>
                      </p>
                    </div>
                  </div>
                </div>
                {chosen===d.id && (
                  <div className="absolute top-3 right-3 w-7 h-7 rounded-full flex items-center justify-center" style={{background:AG}}>
                    <Check size={13} className="text-white" />
                  </div>
                )}
              </div>
              <div className="p-4">
                <p className="text-[13px] text-muted-foreground leading-relaxed">{d.desc}</p>
                <div className="grid grid-cols-3 gap-2 mt-3">
                  {compactDetails(d).map(([k,v]) => (
                    <div key={k} className="rounded-[10px] bg-muted/50 px-2 py-1.5">
                      <p className="text-[9px] text-muted-foreground">{k}</p>
                      <p className="text-[10px] font-bold text-foreground truncate">{v}</p>
                    </div>
                  ))}
                </div>
                <div className="flex gap-2 mt-3">
                  <button onClick={e => {e.stopPropagation(); setTab(tab===d.id?null:d.id);}}
                    className="text-[11px] font-semibold text-teal-700 border border-teal-200 px-3 py-1.5 rounded-xl flex items-center gap-1">
                    查看详情 {tab===d.id ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                  </button>
                </div>
                {tab===d.id && (
                  <div className="mt-3 pt-3 border-t border-border space-y-1.5">
                    {expandedDetails(d).map(([k,v]) => (
                      <div key={k} className="flex justify-between text-[12px]">
                        <span className="text-muted-foreground">{k}</span>
                        <span className="font-semibold">{v}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* sticky bottom CTA */}
      <div className="flex-shrink-0 px-5 pb-6 pt-3 bg-card border-t border-border">
        <button disabled={!chosenOption} onClick={() => chosenOption && onSelect(chosenOption)}
          className={`w-full py-4 rounded-[18px] text-white font-bold text-[14px] flex items-center justify-center gap-2 transition-all ${!chosen?"opacity-40 cursor-not-allowed":"active:scale-[0.99]"}`}
          style={{background:AG}}>
          <Sparkles size={15} /> 使用{chosenOption?.label ?? "方案"}生成作品
        </button>
        <p className="text-center text-[11px] text-muted-foreground mt-2">确认后可查看作品信息、购买或加入购物车</p>
      </div>
    </div>
  );
}

// ── Production Check ──────────────────────────────────────────────────────────
function ProductionCheckView({ onBack, onContinue }: { onBack: () => void; onContinue: () => void }) {
  const [optimized, setOptimized] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);

  const checks = optimized
    ? PROD_CHECKS.map(c => c.ok ? c : { ...c, score:95, ok:true, note:"已自动优化：连接处加厚至 1.2mm，结构稳定性提升" })
    : PROD_CHECKS;

  const overall = Math.round(checks.reduce((a,c) => a+c.score, 0) / checks.length);

  const handleOptimize = () => {
    setOptimizing(true);
    setTimeout(() => { setOptimizing(false); setOptimized(true); setManualOpen(false); }, 1500);
  };

  return (
    <div className="h-full flex flex-col overflow-hidden bg-background">
      <div className="px-5 pt-12 pb-3 border-b border-border flex-shrink-0 bg-[#F6F7FB]/92 backdrop-blur-2xl">
        <button onClick={onBack} className="flex items-center gap-1 text-[13px] text-muted-foreground font-medium mb-2">
          <ChevronLeft size={15} /> 返回方案选择
        </button>
        <h1 className="text-[22px] font-extrabold" style={{fontFamily:"'Plus Jakarta Sans',sans-serif"}}>AI 品质检测</h1>
        <p className="text-[12px] text-muted-foreground mt-0.5">猫爪银戒 · 方案 A · 极简线条</p>
      </div>

      <div className="flex-1 overflow-y-auto scrollbar-hide px-5 pt-4 pb-24">
        {/* overall score */}
        <div className="rounded-2xl p-5 text-white text-center mb-4" style={{background:AG}}>
          <p className="text-[13px] font-semibold opacity-80 mb-1">AI 品质综合评分</p>
          <p className="text-[52px] font-extrabold leading-none mb-1">{overall}<span className="text-[22px]"> 分</span></p>
          <p className="text-[12px] opacity-75">{overall>=90?"设计优秀，可直接定制":overall>=75?"设计良好，建议优化后定制":"存在建议，可一键优化"}</p>
        </div>

        {/* dimension checks */}
        <div className="bg-card rounded-2xl border border-border p-4 mb-4">
          <h3 className="font-bold text-[14px] mb-4 flex items-center gap-2"><BarChart2 size={15} className="text-blue-500" />设计品质检测</h3>
          <div className="space-y-4">
            {checks.map((c,i) => (
              <div key={i}>
                <div className="flex items-center justify-between mb-1.5">
                  <div className="flex items-center gap-1.5">
                    {c.ok ? <CheckCircle2 size={13} className="text-emerald-500" /> : <AlertTriangle size={13} className="text-amber-500" />}
                    <span className="text-[13px] font-semibold">{c.label}</span>
                  </div>
                  <span className={`text-[11px] font-bold ${c.ok?"text-emerald-600":"text-amber-600"}`}>{c.score} 分</span>
                </div>
                <ScoreBar score={c.score} ok={c.ok} />
                <p className="text-[11px] text-muted-foreground mt-1">{c.note}</p>
              </div>
            ))}
          </div>
        </div>

        {/* warnings */}
        {!optimized && (
          <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 mb-4">
            <div className="flex items-start gap-2 mb-3">
              <AlertTriangle size={15} className="text-amber-500 flex-shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-[13px] text-amber-800">发现 1 个品质建议</p>
                <p className="text-[12px] text-amber-700 mt-0.5 leading-relaxed">猫耳连接处细节可进一步优化，建议将连接处加粗至 1.2mm，提升整体精致感与耐用性。</p>
              </div>
            </div>
            <div className="flex gap-2">
              <button onClick={handleOptimize} disabled={optimizing}
                className={`flex-1 py-2.5 rounded-xl text-white font-bold text-[13px] flex items-center justify-center gap-1.5 ${optimizing?"opacity-70":""}`}
                style={{background:AG}}>
                {optimizing ? <><div className="w-3.5 h-3.5 border-2 border-white/40 border-t-white rounded-full animate-spin" />优化中…</> : <><Zap size={13} />一键优化</>}
              </button>
              <button onClick={() => setManualOpen(v => !v)}
                className="flex-1 py-2.5 rounded-xl border border-amber-300 text-amber-700 font-bold text-[13px]">
                {manualOpen ? "收起调整" : "手动调整"}
              </button>
            </div>
          </div>
        )}

        {manualOpen && !optimized && (
          <div className="bg-card border border-border rounded-2xl p-4 mb-4 shadow-sm">
            <div className="flex items-center gap-2 mb-3">
              <Sliders size={14} className="text-teal-600" />
              <p className="font-bold text-[13px]">细节调整</p>
            </div>
            <div className="space-y-3">
              {[
                ["连接处厚度", "0.7mm", "1.2mm"],
                ["浮雕深度", "0.35mm", "0.45mm"],
                ["边缘圆角", "轻微", "更圆润"],
              ].map(([label, before, after]) => (
                <div key={label} className="rounded-[12px] bg-muted/40 px-3 py-2.5">
                  <div className="flex justify-between text-[11px] mb-1.5">
                    <span className="font-semibold">{label}</span>
                    <span className="text-emerald-600 font-bold">{before} → {after}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white overflow-hidden">
                    <div className="h-full rounded-full" style={{width:"76%",background:AG}} />
                  </div>
                </div>
              ))}
            </div>
            <button onClick={handleOptimize}
              className="w-full mt-3 py-2.5 rounded-xl text-white font-bold text-[13px] flex items-center justify-center gap-1.5"
              style={{background:AG}}>
              <CheckCircle2 size={13} /> 应用这些调整
            </button>
          </div>
        )}

        {optimized && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 mb-4">
            <div className="flex items-center gap-2">
              <CheckCircle2 size={15} className="text-emerald-500" />
              <p className="font-bold text-[13px] text-emerald-800">已完成优化，方案已就绪</p>
            </div>
          </div>
        )}

        {/* cost & timeline */}
        <div className="bg-card rounded-2xl border border-border p-4 mb-4">
          <h3 className="font-bold text-[14px] mb-3 flex items-center gap-2"><Clock size={14} className="text-blue-500" />制作费用与周期</h3>
          <div className="space-y-2">
            {[["材料费（925银 4g）","¥ 120"],["工艺费（蜡模精铸）","¥ 280"],["表面处理","¥ 80"],["包装 + 快递","¥ 35"]].map(([l,v]) => (
              <div key={l} className="flex justify-between text-[13px]">
                <span className="text-muted-foreground">{l}</span>
                <span className="font-semibold">{v}</span>
              </div>
            ))}
            <div className="flex justify-between text-[14px] font-bold pt-2.5 border-t border-border">
              <span>预计总成本</span>
              <span style={{background:AG,WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent"}}>¥ 515</span>
            </div>
            <div className="flex justify-between text-[13px]">
              <span className="text-muted-foreground">预计制作周期</span>
              <span className="font-semibold text-blue-600">7–14 个工作日</span>
            </div>
          </div>
        </div>
      </div>

      <div className="flex-shrink-0 px-5 pb-6 pt-3 bg-card border-t border-border">
        <button onClick={onContinue}
          className="w-full py-4 rounded-2xl text-white font-bold text-[14px] flex items-center justify-center gap-2"
          style={{background:AG}}>
          <Box size={15} /> 进入 AI 展示台
        </button>
        <p className="text-center text-[11px] text-muted-foreground mt-2">可在工作室进一步调整尺寸、材质和细节</p>
      </div>
    </div>
  );
}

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

  useEffect(() => {
    setDisplayAngle("front");
  }, [primaryWork?.id]);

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
      if (nextHeroIndex >= 0) setHero(nextHeroIndex);
      setSceneError("");
      return;
    }

    const referenceWork = currentWorks[0];
    if (referenceWork && !areDisplayProductsCompatible(referenceWork.type, work.type)) {
      clearGeneratedPreviews([...currentIds, work.id]);
      setSelectedWorkIds([work.id]);
      if (nextIndex >= 0) setHero(nextIndex);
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
    if (nextIndex >= 0) setHero(nextIndex);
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
                setHero(0);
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
          onClick={() => setMatchedProductsOpen(false)}
        >
          <div
            className="w-full rounded-t-[28px] bg-white px-5 pb-6 pt-3 shadow-[0_-18px_50px_rgba(15,23,42,0.18)]"
            onClick={event => event.stopPropagation()}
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
          onClick={() => setPreviewPickerOpen(false)}
        >
          <div
            className="max-h-[68%] w-full overflow-y-auto rounded-t-[28px] bg-white px-5 pb-6 pt-3 shadow-[0_-18px_50px_rgba(15,23,42,0.18)]"
            onClick={event => event.stopPropagation()}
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

// ── Product Detail ────────────────────────────────────────────────────────────
const CREATOR_IMGS: Record<string, string> = {
  "Zhang Wei": "https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=80&h=80&fit=crop&auto=format",
  "Li Ming":   "https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?w=80&h=80&fit=crop&auto=format",
  "Wang Fang": "https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=80&h=80&fit=crop&auto=format",
  "Chen Xiao": "https://images.unsplash.com/photo-1599566150163-29194dcaad36?w=80&h=80&fit=crop&auto=format",
  "Liu Yang":  "https://images.unsplash.com/photo-1527980965255-d3b416303d12?w=80&h=80&fit=crop&auto=format",
  "Ma Lin":    "https://images.unsplash.com/photo-1607746882042-944635dfe10e?w=80&h=80&fit=crop&auto=format",
  "Northline Lab": "https://images.unsplash.com/photo-1551524559-8af4e6624178?w=80&h=80&fit=crop&auto=format",
  "Snowline Gear": "https://images.unsplash.com/photo-1551698618-1dfe5d97d256?w=80&h=80&fit=crop&auto=format",
};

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

function initialCatalog(): ProductItem[] {
  const cached = readStored<ProductItem[]>("atelier.marketCatalog", []);
  const cachedRemoteProducts = cached.filter(product => Boolean(product.remoteId));
  return cachedRemoteProducts.length ? cachedRemoteProducts : ([...PRODUCTS] as ProductItem[]);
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
  const [subView, setSubView] = useState<SubView>(null);
  const [subData, setSubData] = useState<any>(null);
  const [, setSubHistory] = useState<SubEntry[]>([]);
  const [createTemplate, setCreateTemplate] = useState<ProductItem | null>(productById(53));
  const [profileInitialSection, setProfileInitialSection] = useState(0);
  const [savedIds, setSavedIds] = useState<Set<number>>(() => new Set(readStored<number[]>("atelier.saved", [1, 4, 6])));
  const [cartLines, setCartLines] = useState<CartLineState[]>(initialCartLines);
  const [createdProducts, setCreatedProducts] = useState<CreatedProductPayload[]>(() =>
    readStored<CreatedProductPayload[]>("atelier.creations", []).filter(isValidCreationPayload),
  );
  const [orders, setOrders] = useState<DisplayOrder[]>(() => readInitialOrders());
  const [addresses, setAddresses] = useState<ApiAddress[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [authSession, setAuthSession] = useState<AuthSession | null>(null);
  const [authReady, setAuthReady] = useState(presentationDemo || !cloudModeEnabled);
  const [merchantStore, setMerchantStore] = useState<MerchantStore | null>(null);
  const [catalogProducts, setCatalogProducts] = useState<ProductItem[]>(initialCatalog);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasCloudIdentity = Boolean(authSession) || presentationDemo;
  const cartIds = [...new Set(cartLines.map(line => line.productId))];

  const showNotice = useCallback((message: string) => {
    setNotice(message);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 1800);
  }, []);

  useEffect(() => { window.localStorage.setItem("atelier.saved", JSON.stringify([...savedIds])); }, [savedIds]);
  useEffect(() => {
    window.localStorage.setItem("atelier.cartLines", JSON.stringify(cartLines));
    window.localStorage.setItem("atelier.cart", JSON.stringify([...new Set(cartLines.map(line => line.productId))]));
  }, [cartLines]);
  useEffect(() => { window.localStorage.setItem("atelier.creations", JSON.stringify(createdProducts)); }, [createdProducts]);
  useEffect(() => { window.localStorage.setItem("atelier.orders", JSON.stringify(orders)); }, [orders]);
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
  }, []);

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
  }, [authReady, authSession?.user.id]);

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
  }, [authReady, authSession?.user.id]);

  useEffect(() => { void refreshMerchantStore(); }, [refreshMerchantStore]);

  const loadCatalog = useCallback(async () => {
    setCatalogLoading(true);
    try {
      const remoteProducts = (await listProducts()).map(apiProductToItem);
      setCatalogProducts(remoteProducts);
      window.localStorage.setItem("atelier.marketCatalog", JSON.stringify(remoteProducts));
    } catch {
      setCatalogProducts(current => current.length ? current : ([...PRODUCTS] as ProductItem[]));
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authReady || (cloudModeEnabled && !hasCloudIdentity)) return;
    void loadCatalog();
  }, [authReady, authSession?.user.id, loadCatalog]);

  useEffect(() => {
    setCreateTemplate(current => current
      ? catalogProducts.find(product => product.id === current.id) ?? current
      : current);
  }, [catalogProducts]);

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
  }, [authReady, authSession?.user.id, catalogLoading, catalogProducts, showNotice]);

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
  }, [authReady, authSession?.user.id, catalogLoading, catalogProducts, showNotice]);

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
    setSubView(null);
    setSubData(null);
    setSubHistory([]);
    if (t !== "create") setCreateTemplate(null);
  };
  const goProfileOrders = () => {
    setProfileInitialSection(1);
    setTab("profile");
    setSubView(null);
    setSubData(null);
    setSubHistory([]);
  };
  const push = (v: Exclude<SubView,null>, data?: any) => {
    if (subView) setSubHistory(history => [...history, { view:subView, data:subData }]);
    setSubView(v);
    setSubData(data ?? null);
  };
  const replaceSub = (v: Exclude<SubView,null>, data?: any) => {
    setSubView(v);
    setSubData(data ?? null);
  };
  const pop = () => {
    setSubHistory(history => {
      const previous = history[history.length - 1];
      if (previous) {
        setSubView(previous.view);
        setSubData(previous.data);
        return history.slice(0, -1);
      }
      setSubView(null);
      setSubData(null);
      return [];
    });
  };
  const goCustomize = (item: ProductItem) => {
    setCreateTemplate(item);
    setTab("create");
    setSubView(null);
    setSubData(null);
    setSubHistory([]);
  };
  const goCheckout = (items: ProductItem[], source?: string) => push("checkout", { items, source });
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
      push("productDetail", item);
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
    push("createdProduct", payload);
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
        replaceSub("orderDetail", syncedOrder);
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
    replaceSub("orderDetail", order);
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
        {subView === "aiResults" && subData && (
          <AIResultsView
            payload={subData}
            onBack={pop}
            onSelect={selection => completeCreation({
              item: {
                ...subData.item,
                material: selection.material,
                price: selection.price,
                story: selection.desc,
                tag: "AI定制",
              },
              attrs: {
                ...subData.attrs,
                style: `${selection.label} · ${selection.style}`,
              },
            })}
          />
        )}
        {subView === "productionCheck" && (
          <ProductionCheckView onBack={pop} onContinue={() => goTab("studio")} />
        )}
        {subView === "productDetail" && subData && (
          <Suspense fallback={<AsyncPageFallback label="正在载入商品详情" />}>
            <ProductDetailPage
              item={subData}
              customizable={getMarketMeta(subData).resource === "支持定制"}
              creationCount={Math.max(getMarketMeta(subData).customCount, subData.remixes)}
              source={getMarketMeta(subData).source}
              creatorImage={CREATOR_IMGS[subData.creator] ?? CREATOR_IMGS["Zhang Wei"]}
              onBack={pop}
              onCustomize={item => goCustomize(item as ProductItem)}
              onAddToCart={item => addToCart(item as ProductItem)}
              onCheckout={items => goCheckout(items as ProductItem[], "product")}
              savedIds={savedIds}
              onToggleSave={toggleSave}
            />
          </Suspense>
        )}
        {subView === "createdProduct" && subData && (
          <CreatedProductView
            payload={subData}
            onBack={() => goTab("create")}
            onBuy={item => goCheckout([item], "created")}
            onStudio={() => goTab("studio")}
            onAddToCart={addToCart}
            inCart={cartIds.includes(subData.item.id)}
          />
        )}
        {subView === "contentDetail" && subData && (
          <ContentDetailView
            item={subData}
            onBack={pop}
            onProduct={item => push("productDetail", item)}
            onCustomize={goCustomize}
            onBuy={item => goCheckout([item], "content")}
          />
        )}
        {subView === "creatorDetail" && subData && (
          <CreatorDetailView
            item={subData}
            onBack={pop}
            onProduct={item => push("productDetail", item)}
            onContent={item => push("contentDetail", item)}
            onCustomize={goCustomize}
          />
        )}
        {subView === "orderDetail" && subData && (
          <Suspense fallback={<AsyncPageFallback label="正在载入订单详情" />}>
            <OrderDetailPage
              order={subData}
              onBack={goProfileOrders}
              onSupport={() => showNotice("在线客服已接入，请描述你的问题")}
              onShare={() => showNotice("订单分享链接已准备")}
              onBuyAgain={() => {
                const currentOrder = subData as DisplayOrder;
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
        {subView === "checkout" && subData && (
          <Suspense fallback={<AsyncPageFallback label="正在载入结算页面" />}>
            <CheckoutPage
              payload={subData}
              fallbackItem={PRODUCTS[0]}
              addresses={addresses}
              onBack={pop}
              onDone={(order, addressId, paymentMethod) => completeCheckout(order, subData.items ?? [], addressId, paymentMethod)}
              onCustomize={item => goCustomize(item as ProductItem)}
              onCreateAddress={createCheckoutAddress}
            />
          </Suspense>
        )}

        {/* Keep the current tab mounted behind detail views so return restores its exact state. */}
        <div className={`${subView === null ? "flex" : "hidden"} min-h-0 flex-1 flex-col`}>
            <div className="flex-1 overflow-hidden relative">
              {tab === "discover" && (
                <DiscoverPage
                  products={catalogProducts}
                  onNavigate={goTab}
                  onDetail={item => push("productDetail", item)}
                  onCustomize={goCustomize}
                  onCreatorDetail={item => push("creatorDetail", item)}
                />
              )}
              {tab === "create" && (
                <TemplateFirstCreatePage onComplete={completeCreation} template={createTemplate} products={catalogProducts} />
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
                  onDetail={item => push("productDetail", item)}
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
                  onOrder={order => push("orderDetail", order)}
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
