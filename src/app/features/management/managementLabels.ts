const labels: Record<string, string> = {
  all: "全部", draft: "待审核", approved: "已批准", paid: "已登记打款", failed: "失败", pending: "待复核", rejected: "已驳回",
  open: "待处理", in_progress: "处理中", resolved: "已解决", dismissed: "已关闭", critical: "紧急", high: "高", medium: "中", normal: "普通", low: "低",
  claim: "领取", resolve: "解决", dismiss: "关闭", retry_generation: "重试生成",
  generation_failed: "生成失败", generation_failure: "生成失败", worker_incident: "执行服务异常", guide_outcome_unknown: "AI 引导结果待核查", provider_failure: "服务商异常", safety_review: "内容复核", quota_review: "额度复核", cost_anomaly: "成本异常",
  matched: "账目一致", missing_internal: "平台账目缺失", missing_provider: "渠道账目缺失", amount_mismatch: "金额不一致", currency_mismatch: "币种不一致", status_mismatch: "状态不一致",
  brand: "品牌店", creator: "创作者店", merchant: "商家店",
  company: "企业", sole_proprietor: "个体工商户", individual: "个人（旧版）",
  internal_test_catalog: "平台测试资质", business_license: "营业执照", individual_license: "个体工商户执照",
  qualification_update: "更新资质", approve: "审核通过", reject: "退回修改", disable: "停用店铺", restore: "恢复营业",
  unpaid: "未支付", paying: "支付中", refunding: "退款中", refunded: "已退款",
  super_admin: "超级管理员", merchant_reviewer: "店铺审核员", catalog_reviewer: "商品审核员", catalog_operator: "商品与类目运营",
  order_operator: "订单与售后运营", finance_operator: "财务与结算运营", after_sales_operator: "售后与争议专员", content_moderator: "内容与评价审核员",
  ai_operator: "AI 运营管理员", auditor: "只读审计员",
};
export const managementLabel = (value: string) => labels[value] || value;
export const platformRoleLabel = (role: string) => labels[role] || role;
export const paymentStatusLabel = (status: string) => (status === "paid" ? "已支付" : labels[status] || status);
