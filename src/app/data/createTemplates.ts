import { TRY_ON_CREATION_TEMPLATES } from "./tryOnAssets";
import { PRODUCT_ASSETS, type ProductItem } from "../domain/catalog";
import {
  deriveTemplateIntelligence,
  type ProductTemplateIntelligence,
} from "../domain/productDesign";

export type CreativeTemplate = {
  id: string;
  category: "recommended" | "shop" | "creator" | "saved";
  kind: "jewelry" | "clothing" | "gear";
  icon: string;
  productType: string;
  title: string;
  source: string;
  sourceType: string;
  img: string;
  productId?: string;
  storeId?: string;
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

const TYPE_TO_ICON: Record<string, string> = {
  "戒指":"ring","对戒":"ring","项链":"necklace","手链":"bracelet",
  "耳饰":"earring","吊坠":"pendant","摆件":"figure",
  "服装":"jacket","T恤":"jacket","长袖":"jacket","裤子":"jacket","半身裙":"jacket","睡衣":"jacket",
  "滑雪服":"jacket","滑雪裤":"jacket","帽子":"figure","鞋履":"figure","滑雪头盔":"figure","滑雪板":"snowboard",
  "服装配饰":"pendant","汽车配饰":"figure","电子饰品":"figure","箱包":"jacket",
};

const CLOTHING_PRODUCT_TYPES = new Set([
  "服装",
  "T恤",
  "长袖",
  "裤子",
  "半身裙",
  "睡衣",
  "滑雪服",
  "滑雪裤",
  "帽子",
  "鞋履",
  "箱包",
]);

const RETIRED_TEMPLATE_TITLES = new Set([
  "雪线定制滑雪服",
  "极光自由式滑雪板",
  "雪峰机能滑雪裤",
  "极镜一体滑雪头盔",
  "云境机能冲锋衣",
]);

const BASE_TEMPLATE_CANDIDATES: CreativeTemplate[] = [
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

const BASE_TEMPLATES = BASE_TEMPLATE_CANDIDATES.filter(
  template => !RETIRED_TEMPLATE_TITLES.has(template.title),
);

function uniqueTemplateValues(
  values: Array<string | undefined>,
): string[] {
  return Array.from(new Set(values.filter((value): value is string => Boolean(value))));
}

const APPAREL_SIZE_ORDER = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "3XL", "4XL"];

function expandSizeExpression(value: string): string[] {
  const normalized = value.trim();
  if (!normalized) return [];

  const apparelRange = normalized.match(/^([A-Z0-9]{1,3})\s*-\s*([A-Z0-9]{1,3})$/i);
  if (apparelRange) {
    const start = APPAREL_SIZE_ORDER.indexOf(apparelRange[1].toUpperCase());
    const end = APPAREL_SIZE_ORDER.indexOf(apparelRange[2].toUpperCase());
    if (start >= 0 && end >= start) return APPAREL_SIZE_ORDER.slice(start, end + 1);
  }

  const numericRange = normalized.match(/^(\d{2})\s*-\s*(\d{2})$/);
  if (numericRange) {
    const start = Number(numericRange[1]);
    const end = Number(numericRange[2]);
    if (end >= start && end - start <= 16) {
      return Array.from({ length:end - start + 1 }, (_, index) => String(start + index));
    }
  }

  const grouped = normalized.split(/[、，,]/).map(item => item.trim()).filter(Boolean);
  return grouped.length > 1 ? grouped : [normalized];
}

function variantAttributeValues(template: ProductItem, pattern: RegExp) {
  return (template.variants ?? []).flatMap(variant => (
    Object.entries(variant.attributes ?? {})
      .filter(([key]) => pattern.test(key))
      .map(([, value]) => String(value).trim())
  ));
}

function incomingMaterialOptions(template: ProductItem, incomingMaterial: string) {
  return uniqueTemplateValues([
    incomingMaterial,
    ...variantAttributeValues(template, /材质|material/i),
  ]);
}

function incomingSizeOptions(template: ProductItem, incomingSize: string) {
  const variantSizes = variantAttributeValues(template, /尺寸|尺码|size/i);
  const variantNames = variantSizes.length > 0
    ? []
    : (template.variants ?? []).map(variant => variant.name);
  return Array.from(new Set(
    [incomingSize, ...variantSizes, ...variantNames]
      .flatMap(value => expandSizeExpression(String(value ?? "")))
      .filter(Boolean),
  ));
}

function clothingPositions(productType: string) {
  if (/裤/.test(productType)) return ["左裤腿", "右裤腿", "膝部", "后腰"];
  if (/裙/.test(productType)) return ["前片", "侧片", "后腰", "下摆"];
  if (/鞋/.test(productType)) return ["鞋面外侧", "鞋舌", "后跟", "鞋底边"];
  if (/帽/.test(productType)) return ["帽身正面", "侧面", "后侧", "帽檐"];
  if (/箱包|包/.test(productType)) return ["包身正面", "侧袋", "肩带", "内牌"];
  if (/睡衣/.test(productType)) return ["胸前", "袖口", "后背", "裤腿"];
  return ["胸前", "袖口", "后背", "下摆"];
}

function buildIncomingTemplate(
  template?: ProductItem | null,
): CreativeTemplate | null {
  if (!template) return null;

  const incomingVariantAttributes = template.selectedVariant?.attributes ?? {};
  const incomingAttributeValue = (pattern: RegExp) => Object.entries(incomingVariantAttributes)
    .find(([key]) => pattern.test(key))?.[1];
  const incomingMaterial = String(incomingAttributeValue(/材质|material/i) ?? template.material ?? "");
  const incomingSize = String(incomingAttributeValue(/尺寸|尺码|size/i) ?? template.size ?? template.selectedVariant?.name ?? "");
  const materialOptions = incomingMaterialOptions(template, incomingMaterial);
  const sizeOptions = incomingSizeOptions(template, incomingSize);

  return {
    id: `incoming-${template.id}`,
    category: "saved",
    kind: ["滑雪板", "滑雪头盔", "汽车配饰", "电子饰品"].includes(template.type)
      ? "gear"
      : CLOTHING_PRODUCT_TYPES.has(template.type)
        ? "clothing"
        : "jewelry",
    icon: TYPE_TO_ICON[template.type] ?? "ring",
    productType: template.type,
    title: template.title,
    source: template.creator,
    sourceType: "已选模板",
    img: template.img,
    productId: template.remoteId,
    storeId: template.remoteStoreId,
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
      materials: materialOptions,
      sizes: sizeOptions,
      mainColors: [["极光蓝", "#0EA5E9"], ["雪雾白", "#F8FAFC"], ["夜幕黑", "#111827"], ["冰川绿", "#14B8A6"]],
      accentColors: [["荧光绿", "#84CC16"], ["落日橙", "#F97316"], ["银灰", "#CBD5E1"], ["玫红", "#E11D48"]],
      positions: ["板头", "板尾", "板面中央", "固定器区"],
      engraveLabel: "名字 / 板号",
    } : template.type === "滑雪头盔" ? {
      materials: materialOptions,
      sizes: sizeOptions,
      mainColors: [["雪白", "#F8FAFC"], ["夜幕黑", "#111827"], ["冰蓝", "#BFE3F8"], ["信号红", "#DC2626"]],
      accentColors: [["镜片蓝", "#0EA5E9"], ["镜片金", "#D9B46E"], ["荧光绿", "#84CC16"], ["银灰", "#CBD5E1"]],
      positions: ["左侧", "右侧", "后脑", "雪镜边缘"],
      engraveLabel: "名字 / 队伍编号",
    } : CLOTHING_PRODUCT_TYPES.has(template.type) ? {
      materials: materialOptions,
      sizes: sizeOptions,
      mainColors: [["雪白", "#F8FAFC"], ["冰蓝", "#BFE3F8"], ["炭黑", "#111827"], ["雾灰", "#9CA3AF"]],
      accentColors: [["电光蓝", "#0EA5E9"], ["荧光绿", "#84CC16"], ["橙色", "#F97316"], ["银灰", "#CBD5E1"]],
      positions: clothingPositions(template.type),
      engraveLabel: "名字 / 编号",
    } : {
      materials: materialOptions,
      sizes: sizeOptions,
      colors: [["银白", "#DDE3EA"], ["玫瑰金", "#E8B4A2"], ["暖金", "#D9B46E"], ["黑银", "#4B5563"]],
      engraveLabel: "刻字",
    },
  };
}

export function buildCreativeTemplateCatalog(
  product?: ProductItem | null,
): {
  incomingTemplate: CreativeTemplate | null;
  baseTemplates: CreativeTemplate[];
  templates: CreativeTemplate[];
} {
  const incomingTemplate = buildIncomingTemplate(product);
  const baseTemplates = BASE_TEMPLATES;
  return {
    incomingTemplate,
    baseTemplates,
    templates: incomingTemplate ? [incomingTemplate, ...baseTemplates] : baseTemplates,
  };
}

export function findProductForDraftTemplate(
  products: ProductItem[],
  templateId?: string,
): ProductItem | null {
  if (!templateId?.startsWith("incoming-")) return null;
  return products.find(product => `incoming-${product.id}` === templateId) ?? null;
}

export function previewTemplateIntelligence(
  template: CreativeTemplate,
): ProductTemplateIntelligence {
  return deriveTemplateIntelligence({
    templateKey: template.id,
    title: template.title,
    productType: template.productType,
    materials: template.attrs.materials,
    sizes: template.attrs.sizes,
    colors: [
      ...(template.attrs.colors ?? []).map(([label]) => label),
      ...(template.attrs.mainColors ?? []).map(([label]) => label),
      ...(template.attrs.accentColors ?? []).map(([label]) => label),
    ],
    positions: template.attrs.positions,
    source: "catalog",
  });
}
