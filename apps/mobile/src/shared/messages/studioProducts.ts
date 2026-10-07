export const studioProductCopy = {
  view: (title: string) => `查看${title}详情`, select: (title: string) => `选择展示：${title}`,
  remove: "移除", removeItem: (title: string) => `从展示移除${title}`, title: "展示商品",
  loadingProduct: "正在读取商品…", pricePending: "价格待确认", retryProduct: "重新读取价格",
  swipeHint: "左滑移除", reveal: "显示移除按钮", close: "收起移除按钮",
} as const;
