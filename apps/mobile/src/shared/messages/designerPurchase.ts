export const designerPurchaseCopy = {
  title: "定制作品报价", open: "查看这件作品的定制报价", back: "返回试穿", load: "读取作品与规格", loading: "正在核对作品和价格…",
  variant: "选择规格", standard: "标准规格", quantity: "购买数量", less: "减少数量", more: "增加数量", quote: "获取最新报价",
  failure: "暂时无法取得报价。请检查网络、登录状态，或重新确认作品后再试。", total: "本次合计", unit: "定制单价", shipping: "运费",
  note: "已含定制费，价格和库存以下单时为准。",
} as const;
export const designerOrderCopy = {
  cartCleanupFailed: "订单已创建，但购物车移除尚未确认。请到购物车核对，避免重复购买。",
  title: "收货与下单", load: "读取地址和上次提交记录", older: "继续读取较早记录", prepare: "核对这次订单", commit: "确认提交定制订单",
  inspect: "查询提交结果", retryPrepare: "重试核对订单", total: "确认金额", units: "件", reference: "本次提交编号",
  busy: "正在核对订单，请稍候…", uncertain: "提交结果尚未确认，请先查询原编号，勿重复下单。",
  error: "订单请求未完成。请查询提交结果；若价格或库存已变，请返回重新报价。",
  historicPending: "存在尚未完成的提交。请先复核原订单明细，再决定是否继续提交。",
  review: "读取并复核原订单", standard: "标准规格", designVersion: "作品版本",
  noAddress: "暂无收货地址，请先到账号的地址管理中添加，再回来读取。", expired: "这次提交已过期，请返回重新选择并获取报价。",
  created: "订单号", paid: "已支付", orderStatus: "请在订单中心查看最新付款状态", paymentBoundary: "下单不会自动付款，请到订单中心完成支付。",
} as const;
