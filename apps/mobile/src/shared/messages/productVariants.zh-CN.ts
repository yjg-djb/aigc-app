export const productVariantCopy = {
  color: "颜色", size: "尺码", model: "型号", material: "材质", length: "长度", style: "款式",
  all: "全部", more: "更多", choose: "请选择完整规格", selected: "已选", unavailable: "暂时缺货",
  noImage: "暂无款式图", preview: (label: string) => `预览${label}`,
  allVariants: "查看全部规格", chooseValue: (label: string, value: string) => `选择${label}：${value}`,
  amount: (value: number, currency: string) => currency === "CNY" ? `¥${value.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}` : `${currency} ${value.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`,
  count: (count: number) => `共 ${count} 款`, selectedValue: (value: string) => `已选：${value}`,
  chooseRemaining: (value: string) => `请选择${value}`, standard: "标准规格",
} as const;
