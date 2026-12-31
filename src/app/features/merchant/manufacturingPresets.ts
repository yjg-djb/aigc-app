import { findDuplicateCraft } from "./appInputLimits";

export interface CraftPresetGroup {
  readonly group: string;
  readonly hint: string;
  readonly items: readonly string[];
}

export const CRAFT_PRESET_GROUPS: readonly CraftPresetGroup[] = [
  { group: "表面彩印与烫箔", hint: "支持表面安全区", items: ["UV彩印", "数码直喷", "热转印", "热升华", "丝网印刷", "烫金"] },
  { group: "刺绣工艺", hint: "支持表面安全区", items: ["刺绣", "贴片刺绣", "手工刺绣"] },
  { group: "雕刻与刻字", hint: "支持雕刻/刻字安全区", items: ["激光雕刻", "手工雕刻", "表面微雕", "激光刻字", "手工刻字"] },
  { group: "立体塑形与表面处理", hint: "整图创作约束", items: ["3D打印", "手工拉丝"] },
];

/** Common starting points for store manufacturing data. Suggestions only: the store decides what it can actually make. */
export const MANUFACTURING_PRESETS = {
  equipment: ["数码直喷机", "热转印机", "丝网印刷台", "电脑刺绣机", "激光雕刻机", "UV 打印机", "烫金机", "缝纫机"],
  materials: ["纯棉", "棉涤混纺", "涤纶", "羊毛", "真丝", "尼龙", "牛仔布", "皮革", "925 银", "黄铜", "不锈钢", "钛钢", "陶瓷", "亚克力", "木材"],
  process: ["UV彩印", "数码直喷", "热转印", "热升华", "丝网印刷", "烫金", "刺绣", "贴片刺绣", "手工刺绣", "激光雕刻", "手工雕刻", "表面微雕", "激光刻字", "手工刻字", "3D打印", "手工拉丝"],
  limitations: ["刺绣最多 6 色", "印花区域不超过 30×40 厘米", "刻字最多 12 个字符", "最小线宽 0.3 毫米", "不支持渐变刺绣", "不支持荧光色"],
  quality_checks: ["色牢度", "尺寸复核", "刺绣密度", "刻字清晰度", "外观瑕疵", "牢固度"],
  forbidden_changes: ["版型", "面料", "领口", "袖长", "拉链与五金位置", "结构与尺寸", "主体颜色"],
  fixed_labels: ["版型", "面料", "结构", "尺寸范围", "五金"],
  editable_labels: ["图案", "刻字", "配色", "图标"],
} as const;

export type ManufacturingListKey = "equipment" | "materials" | "process" | "limitations" | "quality_checks";

/** Server bounds (merchant-catalog uniqueList): at most 30 items of 80 characters. */
export const LIST_LIMIT = 30, ITEM_LIMIT = 80;

export function addItem(
  list: readonly string[],
  value: string,
  options?: { readonly maxItems?: number; readonly craftSynonymDedup?: boolean },
): readonly string[] {
  const item = value.trim();
  const limit = options?.maxItems ?? LIST_LIMIT;
  if (!item || item.length > ITEM_LIMIT || list.includes(item) || list.length >= limit) return list;
  if (options?.craftSynonymDedup && findDuplicateCraft(list, item)) return list;
  return [...list, item];
}
