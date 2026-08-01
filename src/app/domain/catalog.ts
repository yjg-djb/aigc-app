import { TRY_ON_PRODUCT_CATALOG } from "../data/tryOnAssets";
import type { ProductVariant } from "../services/api";

export type MarketCatalogMeta = {
  resource: "支持定制" | "直接购买";
  category: string;
  source: string;
  sourceType: "品牌" | "创作者" | "商家";
  label: string;
  customCount: number;
};

export type ProductItem = {
  id: number;
  title: string;
  type: string;
  creator: string;
  lvl: string;
  canProduce: boolean;
  custom: number;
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
  remoteStoreId?: string;
  priceVersion?: string;
  marketMeta?: MarketCatalogMeta;
  variants?: ProductVariant[];
  selectedVariant?: ProductVariant;
  cartLineId?: string;
  remoteCartId?: string;
  quantity?: number;
  cartIssue?: "variant_unavailable" | "stock_shortage";
};

export const PRODUCT_ASSETS = {
  fashionAccessories: [
    "/product-assets/fashion-accessories/fashion-accessories-1.jpg",
    "/product-assets/fashion-accessories/fashion-accessories-2.jpg",
    "/product-assets/fashion-accessories/fashion-accessories-3.jpg",
    "/product-assets/fashion-accessories/fashion-accessories-4.jpg",
    "/product-assets/fashion-accessories/fashion-accessories-5.jpg",
  ],
  apparel: [
    "/product-assets/fashion-collection/tee-arc-white.webp",
    "/product-assets/fashion-collection/longsleeve-lilac.webp",
    "/product-assets/fashion-collection/pajamas-deep-sea.webp",
    "/product-assets/fashion-collection/trousers-terracotta.webp",
    "/product-assets/fashion-collection/skirt-star-sand.webp",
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
    "/product-assets/fashion-collection/ski-lava-ridge.webp",
    "/product-assets/fashion-collection/ski-polar-glacier.webp",
    "/product-assets/fashion-collection/hat-fold-beanie.webp",
    "/product-assets/fashion-collection/shoes-night-boot.webp",
    "/try-on/models/model-female-braids.webp",
  ],
};

export function fallbackImageForType(type: unknown): string {
  const label = typeof type === "string" ? type : "";
  if (label.includes("帽")) return "/product-assets/fashion-collection/hat-fold-beanie.webp";
  if (label.includes("鞋")) return "/product-assets/fashion-collection/shoes-luminous-sneaker.webp";
  if (label.includes("睡衣")) return "/product-assets/fashion-collection/pajamas-moon-grey.webp";
  if (label.includes("裙")) return "/product-assets/fashion-collection/skirt-star-sand.webp";
  if (label.includes("裤")) return "/product-assets/fashion-collection/trousers-terracotta.webp";
  if (label.includes("T恤")) return "/product-assets/fashion-collection/tee-arc-white.webp";
  if (label.includes("长袖")) return "/product-assets/fashion-collection/longsleeve-lilac.webp";
  if (label.includes("滑雪服") || label.includes("滑雪")) return PRODUCT_ASSETS.ski[0];
  if (label.includes("服装")) return PRODUCT_ASSETS.apparel[0];
  if (label.includes("箱包") || label.includes("包")) return PRODUCT_ASSETS.bags[0];
  if (label.includes("汽车") || label.includes("车")) return PRODUCT_ASSETS.carAccessories[0];
  if (label.includes("电子") || label.includes("手机") || label.includes("耳机")) return PRODUCT_ASSETS.electronics[0];
  return PRODUCT_ASSETS.fashionAccessories[0];
}

const LEGACY_PRODUCTS: ProductItem[] = [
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

export const PRODUCTS: ProductItem[] = [
  ...TRY_ON_PRODUCT_CATALOG,
  ...LEGACY_PRODUCTS,
];

export function productById(id: number): ProductItem {
  return PRODUCTS.find(product => product.id === id) ?? PRODUCTS[0];
}

export function withSelectedVariant(item: ProductItem, variant: ProductVariant): ProductItem {
  const attributes = Object.values(variant.attributes || {}).filter(Boolean).join(" / ");
  return {
    ...item,
    selectedVariant: variant,
    price: `¥${Number(variant.price).toLocaleString("zh-CN")}`,
    size: attributes || variant.name,
  };
}
