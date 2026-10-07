export const productDetailCopy = {
  back: "返回商品列表", share: "分享商品", store: "店铺", support: "客服", favorite: "收藏", saved: "已收藏", cart: "购物车",
  customize: "定制同款", buy: "立即购买", add: "加入购物车", addShort: "加购", added: "已加入购物车", continuePurchase: "确认",
  delivery: "交付", shipping: "配送", service: "服务", specifications: "规格", chooseSpecifications: "请选择尺码与颜色",
  freeShipping: "包邮", shippingFee: (amount: string) => `运费 ${amount}`, deliveryDays: (minimum: number, maximum: number) => minimum === maximum ? `预计 ${maximum} 天` : `预计 ${minimum}–${maximum} 天`,
  standardVariant: "标准规格",
  purchaseHint: "直接购买当前规格",
  customizationConflict: "该规格已有定制商品",
  customizationConflictHint: "购物车里已有这款商品的定制版本，当前暂不能同时添加原款。已有设计会保留。",
  unavailableTitle: "暂不可用", supportUnavailable: "店铺客服暂未开放。", favoriteUnavailable: "商品收藏暂未开放。",
  storeUnavailable: "该商品暂未提供店铺信息。", customizeUnavailable: "该商品目前未开放个性化定制。",
} as const;
