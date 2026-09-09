export const consumerPages = {
  orders: { pendingReview: "待评价", reviewsUnavailable: "评价服务暂未开放", reviewsBody: "开通后可查看待评价订单。", noReviewTotal: "—" },
  "profileDestinations": {
    "back": "返回",
    "wallet": "我的钱包",
    "messages": "消息中心",
    "functions": "全部功能",
    "frequent": "常用功能",
    "orders": "我的订单",
    "history": "观看历史",
    "saved": "我的收藏",
    "account": "账号设置",
    "balance": "可用余额",
    "walletUnavailable": "钱包暂未开通",
    "quotaUnavailable": "AI 额度 —",
    "transactions": "交易记录",
    "emptyTransactions": "暂无可查看的交易记录"
  },
  "afterSales": {
    "returnOrder": "返回订单",
    "title": "退款/售后",
    "order": "订单",
    "chooseOrder": "请先选择订单",
    "type": "售后类型",
    "reason": "申请原因",
    "reasonPlaceholder": "填写申请原因",
    "description": "问题描述",
    "descriptionPlaceholder": "描述遇到的问题",
    "addEvidence": "添加图片凭证",
    "evidenceUnavailable": "凭证上传暂未开放",
    "refundable": "可退金额",
    "serviceUnavailable": "售后服务开通后可提交申请。",
    "submitUnavailable": "暂不可提交",
    "refund": "仅退款",
    "returnRefund": "退货退款",
    "exchange": "换货",
    "replace": "补发"
  }
} as const;
