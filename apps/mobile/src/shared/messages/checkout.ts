export const checkoutCopy = {
  back: "返回", title: "确认订单", cashier: "收银台", backProduct: "返回商品", backCart: "返回购物车", orderAmount: "订单金额", orderDetails: "查看订单",
  addAddress: "添加收货地址", loading: "正在加载", signIn: "登录并继续", paymentMethod: "支付方式", selectionChanged: "商品或收货信息已变化", reselect: "重新选择",
  products: "商品信息", productUnavailable: "商品暂不可用", quantity: (count: number) => `数量 ${count}`,
  checking: "正在核对金额", recovering: "正在恢复订单", submitting: "正在提交", submit: "去支付",
  submitHint: "提交当前商品和收货地址，下一步选择支付方式", total: "合计", subtotal: "商品金额", shipping: "运费",
  quoteFailed: "金额核对失败", quoteUnavailable: "金额暂不可用", quoteRetry: "暂时无法核对订单金额，请重试。",
  serviceUnavailable: "暂时无法结算", serviceRetry: "结算服务暂不可用，请稍后重新核对。",
  submissionFailed: "订单未能提交", submissionUnconfirmed: "正在确认订单结果",
  submissionRecovery: "上次提交的结果还未核实，请继续查询，避免重复下单。",
  problemDetails: "查看问题详情", hideProblemDetails: "收起问题详情", retryQuote: "重新核对", retrySubmission: "继续确认订单",
  retrying: "正在重试", recoveryHint: "重新查询当前订单信息",
  checkItems: "请检查商品或收货信息", unavailable: "商品信息已变化，请刷新后重试。", refresh: "刷新订单信息",
} as const;
