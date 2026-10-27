export const cartCopy = {
  referencePrice: "参考价", priceUnavailable: "价格暂不可用", productUnavailable: "商品信息暂不可用",
  standard: "标准规格", selected: "已选规格", refresh: "刷新购物车", designs: "定制作品", separatePurchase: "单独结算",
  remove: "移除", removing: "正在移出购物车", reveal: "显示移除操作", hide: "收起移除操作",
  swipeHint: "左滑或长按显示移除操作", removeItem: (name: string) => `确认移除${name}`,
  less: (name: string) => `减少${name}的数量`, more: (name: string) => `增加${name}的数量`,
  quantity: (value: number) => `数量 ${value}`, count: (value: number) => `${value} 件商品`,
  total: (amount: string) => `合计 ${amount}`, totalNote: (value: number) => `${value} 件 · 参考价，结算时确认`,
} as const;
