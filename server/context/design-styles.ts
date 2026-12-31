/**
 * The platform's design style library (v1, 2026-10-20): curated recipes that turn a vague request
 * ("酷一点", "高级感") into a designed motif. The designer picks a style by name only when the user did
 * not ask for one; code, never the model, expands the name into the tested recipe for the artwork prompt.
 * A user's own explicit style is never replaced (see DESIGNER_GUIDE_INSTRUCTIONS). Recipes describe a
 * look, never a living artist or a protected work. Only for store-measured area zones (surface graphics);
 * other products keep the whole-image path unchanged.
 */
import type { ManufacturingConstraints } from "./manufacturing-constraint-types.ts";
import { canonicalDesignZoneProcess } from "./manufacturing-process-canonical.ts";

const PRINT = ["数码直喷", "热转印", "UV 打印", "热升华"] as const;
const SPOT = ["丝网印刷"] as const;
const MONO = ["烫金", "激光雕刻图案"] as const;
const EMBROIDERY = ["电脑刺绣", "贴片刺绣"] as const;
const FILM = ["反光贴膜"] as const;

export interface DesignStyle {
  readonly name: string;
  /** What the designer reads when choosing: when this style suits a request. */
  readonly summary: string;
  /** The tested look, appended to the artwork prompt after "风格：". */
  readonly recipe: string;
  /** How many colours the look usually has; absent when it needs free colour (watercolour, realism). The designer reads
   * it to avoid a few-colour style for a many-colour request. Never a cap on the prompt: the user's own colours always
   * win (2026-10-20: a 4-colour cap dropped blue and yellow from a requested rainbow and the review failed twice). */
  readonly maxColors?: number;
  /** Extra negative words this look must avoid. */
  readonly avoid?: string;
  readonly processes: readonly string[];
}

export const DESIGN_STYLES: readonly DesignStyle[] = Object.freeze([
  { name: "极简线描", summary: "高级克制、日常百搭；适合想要简洁、有质感、不张扬的设计",
    recipe: "极简单线描插画：用粗细一致、转角圆润的连贯线条勾勒主体轮廓，造型高度概括但一眼可辨，不填色或只用一处小色块点缀，线条之间留有呼吸感，像高端品牌的线描标识。",
    maxColors: 2, avoid: "阴影，渐变，细碎纹理，写实细节", processes: [...PRINT, ...EMBROIDERY, ...FILM, ...SPOT, ...MONO] },
  { name: "复古徽章", summary: "有故事感和归属感；适合团队、社团、户外、纪念主题",
    recipe: "复古徽章设计：主体居中，外围是圆形或盾形的徽章轮廓，可带一条简短的装饰飘带，粗描边、平涂色块、对称稳重，像经典的复古刺绣臂章。",
    maxColors: 4, avoid: "照片质感，细小文字，复杂渐变", processes: [...PRINT, ...EMBROIDERY, ...SPOT] },
  { name: "几何拼色", summary: "现代、利落、有设计感；适合抽象主题和想要“高级”“潮”但没具体想法的",
    recipe: "几何拼色设计：把主体概括成圆、三角、弧线等简洁几何块面拼合而成，色块边缘锐利、比例讲究、有一处对比色做视觉焦点，带包豪斯式的秩序感。",
    maxColors: 4, avoid: "写实细节，手绘笔触，杂乱线条", processes: [...PRINT, ...EMBROIDERY, ...FILM, ...SPOT] },
  { name: "扁平插画", summary: "亲和、明快、易读；适合宠物、萌物、生活场景、亲子主题",
    recipe: "现代扁平插画：造型圆润饱满、比例略夸张，平涂色块配少量同色系深浅变化，轮廓干净，表情或姿态生动，像精致的品牌吉祥物插画。",
    maxColors: 5, avoid: "照片质感，复杂纹理，廉价卡通贴纸感", processes: [...PRINT, ...EMBROIDERY, ...SPOT] },
  { name: "新中式", summary: "东方意境、雅致；适合传统元素、节日、山水、瑞兽、诗词意象",
    recipe: "新中式设计：取传统纹样与意象（祥云、山水、瑞兽、窗棂等）做现代化简，线条流畅有韵律，大量留白，配色取朱砂、黛蓝、石青、米金等传统色，雅致不繁复。",
    maxColors: 4, avoid: "廉价中国风堆砌，繁复花边，塑料金色", processes: [...PRINT, ...EMBROIDERY, ...SPOT] },
  { name: "浮世绘木刻", summary: "张力强、辨识度高；适合海浪、猛兽、武士、神话等有气势的主题",
    recipe: "日式浮世绘木刻风格：有力的黑色轮廓线，平涂色块配细密的平行刻线表现明暗，浪花、云纹等装饰元素有节奏地排布，构图饱满而有动势。",
    maxColors: 5, avoid: "照片质感，柔和渐变，三维渲染", processes: [...PRINT, ...SPOT] },
  { name: "单色版画", summary: "硬朗、有态度、艺术感；适合摇滚、机车、动物肖像、黑白主题",
    recipe: "单色木刻版画风格：只用一种颜色，以粗犷的刀刻线条和大块黑白对比塑造主体，边缘带一点手工刻痕，画面强烈、有力量感。",
    maxColors: 1, avoid: "彩色，渐变，柔和光影", processes: [...PRINT, ...SPOT, ...MONO] },
  { name: "复古丝印", summary: "美式复古、做旧、松弛；适合旅行、公路、乐队、运动、年代感主题",
    recipe: "美式复古丝网印刷风格：少量套色、色块之间略有错位，带细腻的网点和轻微的做旧磨损肌理，构图像老式旅行海报或球队纪念 T 恤。",
    maxColors: 3, avoid: "鲜艳荧光，三维渲染，现代光泽", processes: [...PRINT, ...SPOT] },
  { name: "街头涂鸦", summary: "张扬、年轻、潮流；适合滑板、嘻哈、电竞、运动等街头主题",
    recipe: "街头涂鸦风格：喷漆质感的饱和色块与粗描边，带少量滴落和喷溅细节，主体姿态夸张有冲击力，像潮牌的涂鸦艺术图案。",
    maxColors: 5, avoid: "整面墙壁背景，砖墙，杂乱字母堆砌", processes: [...PRINT] },
  { name: "水彩晕染", summary: "柔和、浪漫、自然；适合花卉、风景、植物、温柔的主题",
    recipe: "水彩晕染插画：通透的水彩色层自然晕开，颜色柔和和谐，主体边缘保留水痕与纸感留白，局部用细线勾勒点睛，清新雅致。",
    avoid: "浑浊脏色，荧光色，生硬描边", processes: [...PRINT] },
  { name: "精致写实", summary: "细节丰富、质感真实；适合用户想要逼真的人像、动物、物件",
    recipe: "精致写实插画：结构与比例准确，光影柔和统一，毛发、材质等细节细腻真实，色彩自然，像高水准的商业插画。",
    avoid: "照片噪点，过度锐化，塑料感", processes: [...PRINT] },
].map(style => Object.freeze(style)));

const BY_NAME = new Map(DESIGN_STYLES.map(style => [style.name, style]));

/** The style a brief's "风格：" line names, if it is in the library. */
export function designStyle(name: string | null | undefined): DesignStyle | null {
  return name ? BY_NAME.get(name.trim()) ?? null : null;
}

/** Processes an area zone of this product can actually use (zone processes the store still allows). */
function areaProcesses(value: ManufacturingConstraints): Set<string> {
  const allowed = new Set(value.allowedProcesses.map(process => canonicalDesignZoneProcess(process, "area"))), usable = new Set<string>();
  for (const zone of value.designZones ?? [])
    if (zone.kind === "area") for (const process of zone.processes) {
      const canonical = canonicalDesignZoneProcess(process, "area");
      if (allowed.has(canonical)) usable.add(canonical);
    }
  return usable;
}

export interface DesignStyleOption { readonly name: string; readonly summary: string; readonly processes: readonly string[]; readonly maxColors?: number }

/** Styles the designer may choose from: only for products with store-measured area zones, and only
 * styles at least one of those zones' processes can make (no watercolour for an embroidery-only zone). */
export function designStyleOptions(value: ManufacturingConstraints): readonly DesignStyleOption[] {
  const usable = areaProcesses(value);
  if (!usable.size) return Object.freeze([]);
  return Object.freeze(DESIGN_STYLES.filter(style => style.processes.some(process => usable.has(process)))
    .map(style => {
      const processes = style.processes.filter(process => usable.has(process));
      const maxColors = processes.every(process => (MONO as readonly string[]).includes(process)) ? 1 : style.maxColors;
      return Object.freeze({ name: style.name, summary: style.summary, processes: Object.freeze(processes),
        ...(maxColors ? { maxColors } : {}) });
    }));
}

/** The style's recipe for one process, or null when that process cannot make the look. */
export function styleRecipe(style: DesignStyle, process: string): DesignStyle | null {
  if (!style.processes.includes(process)) return null;
  if ((MONO as readonly string[]).includes(process) && style.name === "极简线描")
    return Object.freeze({ ...style, maxColors: 1, recipe: "极简单色线描插画：只用一种颜色，以粗细一致、转角圆润的连贯线条勾勒主体轮廓，造型高度概括、一眼可辨，保留充分留白，不添加第二种颜色或渐变。" });
  return style;
}

/** Design quality every artwork is asked for, after the user's own requirements. */
export const DESIGN_QUALITY_LINE = "在遵守工艺限制并满足以上要求的前提下，优先保留用户指定的复杂细节、多彩、重复元素和多焦点，" +
  "不因通用审美而删减或简化。仅在用户未指定之处安排视觉秩序、元素层次、配色关系和留白；线条与色块清晰，呈现专业设计师作品的完成度。";
export const DESIGN_QUALITY_NEGATIVE = "剪贴画，廉价素材感，元素杂乱堆砌，塑料质感高光，模糊，低分辨率";
