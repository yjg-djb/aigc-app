export const checkoutCopy = {
  products: "商品信息", productUnavailable: "商品暂不可用", quantity: (count: number) => `数量 ${count}`,
  checking: "正在核对金额", recovering: "正在恢复订单", submitting: "正在提交", submit: "提交订单",
  submitHint: "提交当前商品和收货地址，下一步选择支付方式", total: "合计", subtotal: "商品金额", shipping: "运费",
  checkItems: "请检查商品或收货信息", unavailable: "商品信息已变化，请刷新后重试。", refresh: "刷新订单信息",
} as const;
