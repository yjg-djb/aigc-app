export const confirmedProductCopy = {
  priceUnavailable: "价格暂不可用", chooseVariant: "选择商品规格", confirmPurchase: "确认购买", pieces: (quantity: number) => `${quantity} 件`,
  templateUnavailable: "原款信息暂时无法读取，重新定制前请重试。", retryTemplate: "重新读取原款", backToProduct: "返回商品",
  ordinaryCart: "普通商品", cartRejected: "本次加购未完成，请刷新价格后重试或到购物车核对。", standard: "标准规格",
  title: "商品详情", saved: "已保存到我的创作作品", loading: "正在读取作品与商品信息…", failure: "暂时无法读取这件作品，请重新加载。", retry: "重新加载",
  priceLoading: "正在获取最新价格…", quoteFailed: "报价暂不可用，请重试或选择其他规格。", refresh: "刷新价格", variant: "商品规格", quantity: "数量", less: "减少数量", more: "增加数量",
  unit: "定制单价", shipping: "运费", total: "合计", fee: "已含定制费", delivery: "制作与配送", days: "个工作日", noDays: "制作周期以商家确认为准",
  buy: "立即购买", add: "加入购物车", adding: "正在加入…", added: "已加入购物车", addFailed: "加购未确认，请重试原请求或到购物车核对。", cart: "购物车", back: "返回", checkout: "确认订单", address: "管理收货地址", order: "查看订单并支付",
  cartTitle: "定制作品", cartEmpty: "还没有加入购物车的定制作品", cartLoad: "正在读取定制购物车…", cartError: "定制购物车暂时无法读取", cartQuote: "查看最新报价并购买", remove: "移除", removeConfirm: "确认移除", cancel: "取消", cartLimit: "同一作品规格已在购物车中，请在购物车核对或移除后重新选择数量。",
  worksLoading: "正在读取已保存的创作…", worksEmpty: "还没有确认的创作作品", worksBody: "在创作页确认后会自动保存到这里。", worksError: "创作作品读取失败，请重新加载。", moreWorks: "加载更多作品", create: "去创作", workTitle: "我的定制作品", openWork: "查看商品详情与最新报价", shared: "查看分享作品", imageError: "作品图片暂不可用", retryImage: "重新读取图片",
} as const;
