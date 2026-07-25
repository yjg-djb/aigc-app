import { useEffect, useState } from "react";
import {
  Check,
  ChevronRight,
  CircleCheckBig,
  Eye,
  Image as ImageIcon,
  Info,
  Layers,
  Plus,
  Sliders,
  Sparkles,
  Undo2,
  X,
} from "lucide-react";
import {
  analyzeProductDesignIntent,
  applyProductDesignCandidate,
  ApiRequestError,
  cancelConstrainedProductDesign,
  createProductDesignSession,
  generateConstrainedProductDesign,
  generateProductDesignStrategies,
  getProductDesignContext,
  retryConstrainedProductDesign,
  type AiDesignConcept,
  type AiGuideMessage,
  type AiGuideResponse,
  type CompletedConstrainedDesignResult,
  type ManufacturingProfile,
  type ManufacturingValidation,
  type ProductTemplateIntelligence,
  type TemplateMatchResult,
} from "../services/api";
import { AiDesignConversation, type AiConversationItem } from "../components/AiDesignConversation";
import { TRY_ON_CREATION_TEMPLATES } from "../data/tryOnAssets";
import { PRODUCT_ASSETS, PRODUCTS, type ProductItem } from "../domain/catalog";
import type { CreatedProductPayload } from "../domain/creation";
import {
  DESIGN_PIPELINE_STAGES,
  deriveManufacturingProfile,
  deriveTemplateIntelligence,
  matchIntentToTemplate,
  updatePipelineStage,
  type DesignPipelineStage,
} from "../domain/productDesign";
import {
  readScopedStored,
  removeScopedStored,
  STORAGE_KEYS,
  writeScopedStored,
  type StorageScope,
} from "../persistence/localStorage";
import { useDesignSessionRecovery } from "../hooks/useDesignSessionRecovery";
import { createClientId } from "../utils/clientId";
import { ACTION_GRADIENT as AG } from "../styles/tokens";

type SpeechRecognitionResultEvent = {
  results?: {
    [index: number]: {
      [index: number]: {
        transcript?: string;
      };
    };
  };
};

type BrowserSpeechRecognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionResultEvent) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
};

type SpeechRecognitionWindow = Window & {
  SpeechRecognition?: new () => BrowserSpeechRecognition;
  webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
};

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

function previewTemplateIntelligence(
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
  designSessionId?: string;
  failedGenerationId?: string;
  failedStrategyId?: string;
  activeGenerationId?: string;
  manufacturingValidation?: ManufacturingValidation | null;
  pipelineStages?: DesignPipelineStage[];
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

export function CreatePage({
  onComplete,
  template,
  products,
  storageScope,
}: {
  onComplete: (payload: CreatedProductPayload) => void | Promise<void>;
  template?: ProductItem | null;
  products: ProductItem[];
  storageScope: StorageScope;
}) {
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
  const [savedDraft] = useState<CreateDraft | null>(() => (
    incomingTemplate
      ? null
      : readScopedStored<CreateDraft | null>(
          STORAGE_KEYS.createDraft,
          storageScope,
          null,
          { allowLegacyFallback: storageScope === "demo" || storageScope === "local" },
        )
  ));
  const defaultTemplate = incomingTemplate ?? templates.find(item => item.id === savedDraft?.templateId) ?? baseTemplates[0];
  const defaultTemplateIntelligence = previewTemplateIntelligence(defaultTemplate);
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
  const [designSessionId, setDesignSessionId] = useState(draftMatchesTemplate ? savedDraft?.designSessionId ?? "" : "");
  const [failedGenerationId, setFailedGenerationId] = useState(
    draftMatchesTemplate ? savedDraft?.failedGenerationId ?? "" : "",
  );
  const [failedStrategyId, setFailedStrategyId] = useState(
    draftMatchesTemplate ? savedDraft?.failedStrategyId ?? "" : "",
  );
  const [activeGenerationId, setActiveGenerationId] = useState(
    draftMatchesTemplate ? savedDraft?.activeGenerationId ?? "" : "",
  );
  const [templateIntelligence, setTemplateIntelligence] = useState<ProductTemplateIntelligence>(defaultTemplateIntelligence);
  const [manufacturingProfile, setManufacturingProfile] = useState<ManufacturingProfile>(() => deriveManufacturingProfile(defaultTemplateIntelligence));
  const [templateMatch, setTemplateMatch] = useState<TemplateMatchResult | null>(null);
  const [manufacturingValidation, setManufacturingValidation] = useState<ManufacturingValidation | null>(
    draftMatchesTemplate ? savedDraft?.manufacturingValidation ?? null : null,
  );
  const [pipelineStages, setPipelineStages] = useState<DesignPipelineStage[]>(
    () => draftMatchesTemplate && savedDraft?.pipelineStages?.length === DESIGN_PIPELINE_STAGES.length
      ? savedDraft.pipelineStages
      : DESIGN_PIPELINE_STAGES.map(stage => ({...stage})),
  );
  const [templateInfoOpen, setTemplateInfoOpen] = useState(false);
  const [templateContextLoading, setTemplateContextLoading] = useState(true);
  const [templateContextError, setTemplateContextError] = useState("");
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

  useDesignSessionRecovery({
    designSessionId,
    watchGenerationId: activeGenerationId,
    setTemplateIntelligence,
    setManufacturingProfile,
    setTemplateMatch,
    setAiConversation,
    setGenerating,
    setAiStage,
    setPipelineStages,
    setFailedGenerationId,
    setFailedStrategyId,
    setActiveGenerationId,
    setGenerationError,
    setManufacturingValidation,
    setGeneratedDesign,
  });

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
        designSessionId,
        failedGenerationId,
        failedStrategyId,
        activeGenerationId,
        manufacturingValidation,
        pipelineStages,
      };
      if (!writeScopedStored(STORAGE_KEYS.createDraft, storageScope, draft)) {
        setGenerationError("草稿自动保存失败，请检查浏览器存储权限");
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [selectedTemplate, designMode, prompt, referenceName, material, size, tone, accentTone, position, engraving, generatedDesign, aiConversation, appliedConversationId, selectedConceptId, designVersions, designSessionId, failedGenerationId, failedStrategyId, activeGenerationId, manufacturingValidation, pipelineStages, storageScope]);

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
  const availableManufacturingProcesses = manufacturingProfile.source === "merchant"
    ? manufacturingProfile.process.filter(process => templateIntelligence.manufacturingRules.allowedProcesses.includes(process))
    : manufacturingProfile.process;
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
      ? "描述目标风格、使用场景或想保留的个人标识……"
      : selectedTemplate.kind === "clothing"
      ? isSkiPantsTemplate
        ? "描述滑行场景、风格、配色或个人编号……"
        : "描述穿着场景、目标风格、配色与个性元素……"
      : "描述产品风格、情绪、用途与希望加入的细节……"
    : designMode === "free"
      ? "先说一个故事、一种感觉或一个想留住的瞬间"
      : "选择模板后，我们一起把你的想法变成产品";
  const aiGuideStatus = manufacturingValidation?.producible
    ? "制造复核通过"
    : aiGuide?.mode === "live"
      ? "模板与店铺能力已匹配"
      : aiGuide
        ? "约束演示模式"
        : "模板与制造能力已连接";
  const activePipelineStage = pipelineStages.find(stage => stage.status === "active");
  const aiGuideQuestion = aiGuide?.nextQuestion || aiGuide?.reply || (selectedTemplate
    ? `已读取「${selectedTemplate.title}」的产品边界。告诉我你想要的风格或感受，我会先分析模板和制造能力，再给出三个可生产方向。`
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
    const intelligence = previewTemplateIntelligence(item);
    setSelectedTemplate(item);
    setMaterial(item.attrs.materials?.[0] ?? "");
    setSize(item.attrs.sizes?.[0] ?? "");
    setTone(item.attrs.colors?.[0]?.[0] ?? item.attrs.mainColors?.[0]?.[0] ?? "");
    setAccentTone(item.attrs.accentColors?.[0]?.[0] ?? "");
    setPosition(item.attrs.positions?.[0] ?? "");
    setViewMode("front");
    setGeneratedDesign(null);
    setAiGuide(null);
    setDesignSessionId("");
    setTemplateIntelligence(intelligence);
    setManufacturingProfile(deriveManufacturingProfile(intelligence));
    setTemplateContextLoading(true);
    setTemplateContextError("");
    setTemplateMatch(null);
    setManufacturingValidation(null);
    setPipelineStages(DESIGN_PIPELINE_STAGES.map(stage => ({...stage})));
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
    const speechWindow = window as SpeechRecognitionWindow;
    const SpeechRecognitionCtor = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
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
    recognition.onresult = event => {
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

  const buildDesignRequest = (requestPrompt: string) => ({
    templateId: selectedTemplate!.id,
    title: selectedTemplate!.title,
    productType: selectedTemplate!.productType,
    source: selectedTemplate!.source,
    sourceImageUrl: selectedTemplate!.img,
    referenceImage: referencePreview || undefined,
    prompt: requestPrompt,
    attributes: buildDesignAttributes(),
    productId: selectedTemplate!.productId,
    storeId: selectedTemplate!.storeId,
  });

  useEffect(() => {
    if (!selectedTemplate) return;
    let current = true;
    void getProductDesignContext({
      templateId: selectedTemplate.id,
      title: selectedTemplate.title,
      productType: selectedTemplate.productType,
      source: selectedTemplate.source,
      sourceImageUrl: selectedTemplate.img,
      prompt: "",
      attributes: {
        material: selectedTemplate.attrs.materials?.[0],
        color: selectedTemplate.attrs.colors?.[0]?.[0] ?? selectedTemplate.attrs.mainColors?.[0]?.[0],
        accent: selectedTemplate.attrs.accentColors?.[0]?.[0],
        size: selectedTemplate.attrs.sizes?.[0],
        position: selectedTemplate.attrs.positions?.[0],
      },
      productId: selectedTemplate.productId,
      storeId: selectedTemplate.storeId,
    }).then(context => {
      if (!current) return;
      setTemplateIntelligence(context.template);
      setManufacturingProfile(context.manufacturingProfile);
    }).catch(() => {
      if (!current) return;
      setTemplateContextError("实时制造档案读取失败，当前仅展示模板预览");
    }).finally(() => {
      if (current) setTemplateContextLoading(false);
    });
    return () => {
      current = false;
    };
  }, [selectedTemplate]);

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
    if (quotedAiItem?.imageUrl) {
      setGenerationError("请先描述修改目标，AI 会重新给出三个满足生产约束的方向");
    }
    setSelectedConceptId("");
    const requestPrompt = quoteContent
      ? `基于你刚才的方案“${quoteContent}”，请按以下要求修改：${submittedPrompt}`
      : submittedPrompt;
    const userItem: AiConversationItem = {
      id: createClientId("user"),
      role: "user",
      content: submittedPrompt,
      quote: quoteContent || undefined,
    };
    setAiConversation(previous => [...previous, userItem].slice(-14));
    setPrompt("");
    setQuotedAiItem(null);
    setGenerating(true);
    setAiStage("understanding");
    setPipelineStages(current => updatePipelineStage(current, "template_analysis", "正在读取固定结构与可编辑范围"));
    setGenerationError("");
    try {
      const attributes = buildDesignAttributes();
      let activeSessionId = designSessionId;
      if (!activeSessionId) {
        const session = await createProductDesignSession(buildDesignRequest(requestPrompt));
        activeSessionId = session.sessionId;
        setDesignSessionId(session.sessionId);
        setTemplateIntelligence(session.template);
        setManufacturingProfile(session.manufacturingProfile);
      }

      setPipelineStages(current => updatePipelineStage(current, "intent_analysis", "正在提取风格、情绪、配色和使用场景"));
      const intentResponse = await analyzeProductDesignIntent(activeSessionId, {
        prompt: requestPrompt,
        attributes,
        history: aiHistory,
      });
      const clientMatch = matchIntentToTemplate(
        intentResponse.intent,
        intentResponse.template,
      );
      setTemplateMatch(clientMatch);
      setPipelineStages(current => updatePipelineStage(current, "template_matching", "已读取模板边界，正在核对店铺材料与工艺"));
      setPipelineStages(current => updatePipelineStage(current, "strategy_generation", "正在形成三个彼此不同的可制造方案"));
      const strategyResponse = await generateProductDesignStrategies(activeSessionId);
      setTemplateIntelligence(strategyResponse.template);
      setManufacturingProfile(strategyResponse.manufacturingProfile);
      setTemplateMatch(strategyResponse.templateMatch);
      const guide: AiGuideResponse = {
        mode: strategyResponse.mode,
        status: "ready_to_generate",
        reply: strategyResponse.templateMatch.unsupported.length
          ? `可实现：${strategyResponse.templateMatch.supported.join("、")}。不可直接实现：${strategyResponse.templateMatch.unsupported.join("、")}，已转换为模板范围内的替代方向。`
          : `已完成模板与制造能力匹配，下面三个方向都保留产品固定结构，并使用当前可用工艺。`,
        nextQuestion: "",
        missingFields: [],
        brief: {
          theme: intentResponse.intent.summary,
          style: intentResponse.intent.style,
          colors: intentResponse.intent.colors,
          personalization: intentResponse.intent.requestedChanges,
          useCase: intentResponse.intent.usage,
          constraints: strategyResponse.templateMatch.appliedConstraints,
          designElements: strategyResponse.strategies[0]?.designMoves,
        },
        concepts: strategyResponse.strategies,
        generationPrompt: "",
      };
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
          id: createClientId("assistant"),
          role: "assistant",
          content: assistantContent,
          choices: guideChoicesFor(guide),
          brief: guide.brief,
          concepts: guide.concepts,
          templateMatch: strategyResponse.templateMatch,
        } satisfies AiConversationItem,
      ].slice(-14));
      setPipelineStages(current => current.map(stage => (
        stage.id === "strategy_generation"
          ? {...stage, status:"completed", detail:"三个方案均已完成规则预检"}
          : stage
      )));
      setAiStage("idle");
      setGenerating(false);
    } catch (error) {
      setGenerationError(error instanceof Error ? error.message : "AI 服务暂时不可用，请稍后重试");
      setAiStage("idle");
      setGenerating(false);
    }
  };

  const presentGeneratedCandidate = (
    concept: AiDesignConcept,
    result: CompletedConstrainedDesignResult,
  ) => {
    setPipelineStages(current => updatePipelineStage(current, "manufacturing_validation", "正在复核材料、工艺与固定结构"));
    setManufacturingValidation(result.manufacturingValidation);
    const candidateBrief = aiGuide
      ? {...aiGuide.brief, designElements:concept.designMoves}
      : undefined;
    setAiConversation(previous => {
      if (previous.some(item => item.generationId === result.generationId)) {
        return previous.map(item => (
          item.generationId === result.generationId
            ? {
                ...item,
                imageUrl: result.imageUrl,
                manufacturingValidation: result.manufacturingValidation,
              }
            : item
        ));
      }
      return [
        ...previous,
        {
          id:createClientId("candidate"),
          role:"assistant",
          content:result.manufacturingValidation.producible
            ? `这是「${concept.title}」方向的商品效果。已完成制造规则复核，重点落实了${concept.designMoves.slice(0, 2).join("、")}。`
            : `这是「${concept.title}」方向的视觉草案，但制造复核仍发现风险，暂不建议直接进入生产。`,
          imageUrl:result.imageUrl,
          generationId:result.generationId,
          mode:result.mode,
          brief:candidateBrief,
          manufacturingValidation:result.manufacturingValidation,
        } satisfies AiConversationItem,
      ].slice(-14);
    });
    setPipelineStages(current => current.map(stage => (
      stage.id === "manufacturing_validation"
        ? {
            ...stage,
            status:result.manufacturingValidation.producible ? "completed" : "blocked",
            detail:result.manufacturingValidation.producible ? "已通过制造规则复核" : "存在待处理的生产风险",
          }
        : stage
    )));
    setFailedGenerationId("");
    setFailedStrategyId("");
    setActiveGenerationId("");
  };

  const handleSelectConcept = async (concept: AiDesignConcept) => {
    if (!selectedTemplate || generating) return;
    if (!designSessionId) {
      setGenerationError("设计会话已失效，请重新生成方案");
      return;
    }
    setSelectedConceptId(concept.id);
    setGenerating(true);
    setAiStage("generating");
    setPipelineStages(current => updatePipelineStage(current, "visual_generation", `正在生成「${concept.title}」商品效果`));
    setGenerationError("");
    setFailedGenerationId("");
    setFailedStrategyId("");
    setActiveGenerationId("");
    setAiConversation(previous => [
      ...previous,
      {
        id:createClientId("concept-choice"),
        role:"user",
        content:`我选择「${concept.title}」方向，请先做一版视觉草案。`,
      } satisfies AiConversationItem,
    ].slice(-14));
    setAiHistory(previous => [
      ...previous,
      {role:"user", content:`选择设计方向：${concept.title}。${concept.summary}`},
    ].slice(-10) as AiGuideMessage[]);
    let queued = false;
    try {
      const result = await generateConstrainedProductDesign(
        designSessionId,
        concept.id,
        referencePreview || undefined,
      );
      if (result.status === "completed") {
        presentGeneratedCandidate(concept, result);
      } else {
        queued = true;
        setActiveGenerationId(result.generationId);
        setPipelineStages(current => updatePipelineStage(
          current,
          "visual_generation",
          `「${concept.title}」已进入设计队列，可安全离开后返回`,
        ));
      }
    } catch (error) {
      setGenerationError(error instanceof Error ? error.message : "视觉草案生成失败，请稍后重试");
      if (error instanceof ApiRequestError && error.retryable && error.generationId) {
        setFailedGenerationId(error.generationId);
        setFailedStrategyId(concept.id);
      } else {
        setSelectedConceptId("");
      }
      setPipelineStages(current => current.map(stage => (
        stage.status === "active"
          ? {...stage, status:"blocked", detail:"效果图生成失败，已保留方案，可重试生成"}
          : stage
      )));
    } finally {
      if (!queued) {
        setAiStage("idle");
        setGenerating(false);
      }
    }
  };

  const handleRetryGeneration = async () => {
    if (!designSessionId || !failedGenerationId || generating) return;
    const concept = aiConversation
      .flatMap(item => item.concepts ?? [])
      .find(item => item.id === failedStrategyId);
    if (!concept) {
      setGenerationError("原设计方案已失效，请重新生成三个设计方向");
      return;
    }

    setGenerating(true);
    setAiStage("generating");
    setGenerationError("");
    setPipelineStages(current => updatePipelineStage(
      current,
      "visual_generation",
      `正在安全重试「${concept.title}」商品效果`,
    ));
    let queued = false;
    try {
      const result = await retryConstrainedProductDesign(
        designSessionId,
        failedGenerationId,
      );
      if (result.status === "completed") {
        presentGeneratedCandidate(concept, result);
      } else {
        queued = true;
        setActiveGenerationId(result.generationId);
        setFailedGenerationId("");
        setFailedStrategyId("");
        setPipelineStages(current => updatePipelineStage(
          current,
          "visual_generation",
          `「${concept.title}」已重新排队，正在等待设计 Worker`,
        ));
      }
    } catch (error) {
      setGenerationError(error instanceof Error ? error.message : "生成任务重试失败，请稍后再试");
      if (error instanceof ApiRequestError && error.generationId) {
        setFailedGenerationId(error.generationId);
      }
      setPipelineStages(current => current.map(stage => (
        stage.id === "visual_generation"
          ? {...stage, status:"blocked", detail:"重试未完成，任务记录已保留"}
          : stage
      )));
    } finally {
      if (!queued) {
        setAiStage("idle");
        setGenerating(false);
      }
    }
  };

  const handleCancelGeneration = async () => {
    if (!designSessionId || !activeGenerationId) return;
    setGenerationError("");
    setPipelineStages(current => updatePipelineStage(
      current,
      "visual_generation",
      "正在安全取消当前生成任务",
    ));
    try {
      const result = await cancelConstrainedProductDesign(designSessionId);
      if (result.generationJob.status === "cancelled") {
        setActiveGenerationId("");
        setGenerating(false);
        setAiStage("idle");
        setSelectedConceptId("");
        setGenerationError("已取消本次效果图生成，设计方案仍然保留");
        setPipelineStages(current => current.map(stage => (
          stage.id === "visual_generation"
            ? {...stage, status:"pending", detail:"已取消，可重新选择方案生成"}
            : stage
        )));
      } else {
        setPipelineStages(current => updatePipelineStage(
          current,
          "visual_generation",
          "已发送取消请求，当前模型调用结束后将停止保存结果",
        ));
      }
    } catch (error) {
      setGenerationError(error instanceof Error ? error.message : "取消生成失败，请稍后重试");
    }
  };

  const handleApplyCandidate = async (item: AiConversationItem) => {
    if (!selectedTemplate || !item.imageUrl || !item.generationId || !item.mode) return;
    if (!designSessionId) {
      setGenerationError("设计会话已失效，请重新生成方案");
      return;
    }

    setGenerationError("");
    try {
      const applied = await applyProductDesignCandidate(designSessionId, item.generationId);
      const currentVersion: CreateDesignVersion = generatedDesign
        ? {
            ...generatedDesign,
            id: createClientId("version"),
            createdAt: Date.now(),
            label: "上一版设计",
          }
        : {
            imageUrl: selectedTemplate.img,
            generationId: `template:${selectedTemplate.id}`,
            mode: "demo",
            id: createClientId("version"),
            createdAt: Date.now(),
            label: "初始模板",
          };

      setDesignVersions((previous) => [...previous.slice(-7), currentVersion]);
      setGeneratedDesign({
        imageUrl: applied.finalDesign.imageUrl,
        generationId: applied.finalDesign.generationId,
        mode: applied.finalDesign.mode,
      });
      setManufacturingValidation(applied.manufacturingValidation);
      setAppliedConversationId(item.id);
      setDraftNotice("方案已应用并保存，可随时回退");
    } catch (error) {
      setGenerationError(error instanceof Error ? error.message : "应用设计版本失败，请稍后重试");
    }
  };

  const handleUndoDesign = async () => {
    const previous = designVersions[designVersions.length - 1];
    if (!previous) return;

    setGenerationError("");
    if (!previous.generationId.startsWith("template:")) {
      if (!designSessionId) {
        setGenerationError("设计会话已失效，无法同步回退版本");
        return;
      }

      try {
        const applied = await applyProductDesignCandidate(designSessionId, previous.generationId);
        const previousConversation = aiConversation.find(
          item => item.generationId === applied.finalDesign.generationId,
        );

        setDesignVersions((versions) => versions.slice(0, -1));
        setGeneratedDesign({
          imageUrl: applied.finalDesign.imageUrl,
          generationId: applied.finalDesign.generationId,
          mode: applied.finalDesign.mode,
        });
        setManufacturingValidation(applied.manufacturingValidation);
        setAppliedConversationId(previousConversation?.id ?? "");
        setDraftNotice("已回到上一版，服务端应用版本已同步");
      } catch (error) {
        setGenerationError(error instanceof Error ? error.message : "回退设计版本失败，请稍后重试");
      }
      return;
    }

    setDesignVersions((versions) => versions.slice(0, -1));
    setGeneratedDesign(null);
    setAppliedConversationId("");
    setDraftNotice("已回到初始模板");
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
      designSessionId: designSessionId || undefined,
      strategyId: selectedConcept?.id,
      manufacturingValidation: manufacturingValidation ?? undefined,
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

  const handleCompleteCreate = async () => {
    if (!generatedDesign) {
      setGenerationError("请先选择一个可制造方案并生成商品效果");
      return;
    }
    if (!manufacturingValidation?.producible) {
      setGenerationError("当前设计尚未通过制造复核，暂不能进入展示和生产流程");
      return;
    }
    const payload = buildCompletedPayload();
    if (!payload) {
      setTemplatePickerOpen(true);
      return;
    }
    try {
      await onComplete(payload);
      removeScopedStored(STORAGE_KEYS.createDraft, storageScope);
    } catch (error) {
      setGenerationError(error instanceof Error ? error.message : "作品保存失败，请稍后重试");
    }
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
                        {activePipelineStage?.label || (aiStage === "understanding" ? "正在理解设计需求" : "正在生成商品效果")}
                      </p>
                      <p className="mt-1 text-[11px] text-white/72">
                        {activePipelineStage?.detail || (aiStage === "understanding" ? "正在建立模板与制造约束" : "正在把已选方案转换为真实产品视觉")}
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
                  <button
                    onClick={() => setTemplateInfoOpen(true)}
                    className="compact-icon-action compact-icon-tooltip-down-right absolute left-12 top-3 z-20 flex h-8 items-center justify-center gap-1 rounded-full bg-white/88 px-2.5 text-[9px] font-extrabold text-slate-700 shadow-sm backdrop-blur-md transition-transform active:scale-95"
                    aria-label="查看产品模板边界与生产能力"
                    title="模板边界"
                    data-tooltip="模板边界"
                  >
                    <Info size={13} className="text-cyan-700" />
                    模板
                  </button>
                  <div className="absolute right-3 top-3 z-20 flex items-center">
                    <button
                      onClick={() => void handleCompleteCreate()}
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
                    onClick={() => void handleUndoDesign()}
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
            storageScope={storageScope}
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
            canRetryGeneration={Boolean(failedGenerationId)}
            canCancelGeneration={Boolean(activeGenerationId)}
            appliedItemId={appliedConversationId}
            selectedConceptId={selectedConceptId}
            pipelineStages={pipelineStages}
            onPromptChange={setPrompt}
            onSubmit={() => void handleGenerate()}
            onChoose={choice => void handleGenerate(choice)}
            onQuote={item => {
              setQuotedAiItem(item);
              setGenerationError("");
            }}
            onClearQuote={() => setQuotedAiItem(null)}
            onApply={item => void handleApplyCandidate(item)}
            onSelectConcept={concept => void handleSelectConcept(concept)}
            onRetryGeneration={() => void handleRetryGeneration()}
            onCancelGeneration={() => void handleCancelGeneration()}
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

      {templateInfoOpen && selectedTemplate && (
        <div className="absolute inset-0 z-50 flex items-end bg-slate-950/24 backdrop-blur-[2px]">
          <button
            className="absolute inset-0 cursor-default"
            onClick={() => setTemplateInfoOpen(false)}
            aria-label="关闭模板信息"
          />
          <div className="relative max-h-[72%] w-full overflow-y-auto rounded-t-[30px] bg-white px-4 pb-5 pt-3 shadow-[0_-18px_52px_rgba(15,23,42,0.18)] scrollbar-hide">
            <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-slate-200" />
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[9px] font-extrabold uppercase tracking-[0.18em] text-cyan-700">Product Template</p>
                <h3 className="mt-1 text-[18px] font-extrabold text-slate-950">{templateIntelligence.title}</h3>
                <p className="mt-1 text-[10px] font-semibold text-slate-400">
                  {templateIntelligence.baseModel} · {templateContextLoading
                    ? "正在读取店铺制造档案"
                    : manufacturingProfile.source === "merchant"
                    ? "商家制造档案"
                    : manufacturingProfile.source === "missing"
                      ? "店铺制造档案待启用"
                      : "平台默认工艺档案"}
                </p>
              </div>
              <button
                onClick={() => setTemplateInfoOpen(false)}
                className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-500"
                aria-label="关闭"
              >
                <X size={15} />
              </button>
            </div>

            <div className="mt-4 grid gap-2.5">
              <div className="rounded-[18px] bg-slate-950 p-3 text-white">
                <p className="text-[10px] font-extrabold text-cyan-200">固定结构 · AI 不可修改</p>
                <div className="mt-2 grid grid-cols-2 gap-1.5">
                  {templateIntelligence.fixedAttributes.map(attribute => (
                    <div key={attribute.key} className="rounded-[11px] bg-white/8 px-2.5 py-2">
                      <p className="text-[9px] font-extrabold text-white">{attribute.label}</p>
                      {attribute.value && <p className="mt-0.5 text-[8px] leading-3 text-white/60">{attribute.value}</p>}
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-[18px] bg-cyan-50/70 p-3 ring-1 ring-cyan-100">
                <p className="text-[10px] font-extrabold text-slate-900">支持定制</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {templateIntelligence.editableAttributes.map(attribute => (
                    <span key={attribute.key} className="rounded-full bg-white px-2.5 py-1.5 text-[9px] font-extrabold text-slate-700 ring-1 ring-cyan-100">
                      {attribute.label}
                    </span>
                  ))}
                </div>
              </div>

              <div className="rounded-[18px] bg-slate-50 p-3 ring-1 ring-slate-200">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[10px] font-extrabold text-slate-900">当前可用生产能力</p>
                  <span className="text-[8px] font-bold text-slate-400">
                    {templateContextLoading
                      ? "读取中"
                      : manufacturingProfile.source === "merchant"
                      ? "已读取店铺"
                      : manufacturingProfile.source === "missing"
                        ? "不可进入生图"
                        : "待店铺最终确认"}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {!templateContextLoading && availableManufacturingProcesses.map(process => (
                    <span key={process} className="flex items-center gap-1 rounded-full bg-white px-2.5 py-1.5 text-[9px] font-extrabold text-emerald-700 ring-1 ring-emerald-100">
                      <Check size={10} />
                      {process}
                    </span>
                  ))}
                </div>
                {manufacturingProfile.limitations.length > 0 && (
                  <p className="mt-2 text-[8px] font-semibold leading-4 text-slate-500">
                    不支持：{manufacturingProfile.limitations.slice(0, 4).join("、")}
                  </p>
                )}
                {manufacturingProfile.source === "missing" && (
                  <p className="mt-2 rounded-[10px] bg-amber-50 px-2.5 py-2 text-[8px] font-bold leading-4 text-amber-700 ring-1 ring-amber-100">
                    店铺需先确认并启用真实设备、材料、工艺和生产限制，方案才可进入效果图生成。
                  </p>
                )}
                {templateContextError && (
                  <p className="mt-2 rounded-[10px] bg-amber-50 px-2.5 py-2 text-[8px] font-bold leading-4 text-amber-700 ring-1 ring-amber-100">
                    {templateContextError}
                  </p>
                )}
              </div>

              {templateMatch && (
                <div className={`rounded-[18px] p-3 ring-1 ${templateMatch.unsupported.length ? "bg-amber-50 ring-amber-200" : "bg-emerald-50 ring-emerald-200"}`}>
                  <p className="text-[10px] font-extrabold text-slate-900">本轮需求匹配</p>
                  <p className="mt-1.5 text-[9px] font-semibold leading-4 text-slate-600">
                    可实现：{templateMatch.supported.join("、")}
                  </p>
                  {templateMatch.unsupported.length > 0 && (
                    <p className="mt-1 text-[9px] font-semibold leading-4 text-amber-700">
                      不可直接实现：{templateMatch.unsupported.join("、")}
                    </p>
                  )}
                </div>
              )}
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
