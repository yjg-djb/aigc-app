export const checkoutCopy = {
  back: "返回", title: "确认订单", cashier: "收银台", backProduct: "返回商品", backCart: "返回购物车", orderAmount: "订单金额", orderDetails: "查看订单",
  addAddress: "添加收货地址", loading: "正在加载", signIn: "登录并继续", paymentMethod: "支付方式", selectionChanged: "商品或收货信息已变化", reselect: "重新选择",
  products: "商品信息", productUnavailable: "商品暂不可用", quantity: (count: number) => `数量 ${count}`,
  checking: "正在核对金额", recovering: "正在恢复订单", submitting: "正在提交", submit: "去支付",
  submitHint: "提交当前商品和收货地址，下一步选择支付方式", total: "合计", subtotal: "商品金额", shipping: "运费",
  checkItems: "请检查商品或收货信息", unavailable: "商品信息已变化，请刷新后重试。", refresh: "刷新订单信息",
} as const;
