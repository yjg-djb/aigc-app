import { formatMoney } from "../commerce/money.ts";
export const productVariantCopy = {
  color: "颜色", size: "尺码", model: "型号", material: "材质", length: "长度", style: "款式",
  all: "全部", more: "更多", choose: "请选择完整规格", selected: "已选", unavailable: "暂时缺货",
  noImage: "暂无款式图", preview: (label: string) => `预览${label}`,
  allVariants: "查看全部规格", chooseValue: (label: string, value: string) => `选择${label}：${value}`,
  amount: (value: number, currency: string) => formatMoney(value, currency),
  count: (count: number) => `共 ${count} 款`, selectedValue: (value: string) => `已选：${value}`,
  chooseRemaining: (value: string) => `请选择${value}`, standard: "标准规格",
  partial: (chosen: string, remaining: string) => `已选：${chosen} · 请选择${remaining}`, lowStock: (count: number) => `仅剩 ${count} 件`, stockCount: (count: number) => `库存 ${count} 件`, soldOut: "缺货",
} as const;
