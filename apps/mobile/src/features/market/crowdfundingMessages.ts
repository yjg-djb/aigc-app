import { formatMoney } from "../../shared/commerce/money.ts";

export const crowdfundingMessages = {
  filters: { live: "进行中", ending: "即将截止", succeeded: "已达成" },
  loading: "正在加载众筹…", error: "众筹暂时无法读取", errorBody: "请检查网络后重试。", retry: "重新加载",
  empty: { live: "暂时没有进行中的众筹", ending: "暂时没有即将截止的众筹", succeeded: "还没有已达成的众筹" },
  badge: { live: (days: string) => `众筹中 · ${days}`, succeeded: "已达成 · 待定价", priced: "已达成 · 已上架", failed: "未达成 · 已结束" },
  target: (store: string, target: number) => `${store} · 满 ${target} 件开产`,
  reserved: (count: number) => `${count} 人次已预约`, remaining: (count: number) => count > 0 ? `还差 ${count} 件` : "已满目标",
  estimate: "预计", from: "起", finalPrice: "定价", zeroDeposit: "0元预约",
  progressPercent: (percent: number) => `已达 ${percent}%`,
  emptyHint: "热门定制项目满额即可开产，预约阶段 0 元不扣款",
  browseRecommended: "去推荐逛逛",
  support: "预约支持", supported: "已预约 · 修改", waiting: "已预约 · 等开售", buy: "去购买", ended: "已结束",
  more: "加载更多", loadingMore: "正在加载…", moreFailed: "更多众筹加载失败，请重试。", capped: "已显示 100 个众筹",
  back: "返回", share: "分享", store: "店铺", openCampaign: (title: string) => `查看众筹${title}`,
  of: (target: number) => `/ ${target} 件 · 已预约`,
  facts: { price: "预计价格", left: "剩余时间", ship: "达成后发货", finalPrice: "最终价格", ended: "众筹状态" },
  steps: [
    { title: "预约支持", body: "选好规格和件数，现在不付款" },
    { title: "满目标件数即达成", body: "截止前未满，自动结束，什么都不扣" },
    { title: "店铺公布最终价", body: "不高于预计上限，预约用户先收到通知、优先购买" },
    { title: "开始生产后发货", body: "按正常订单下单、付款和售后" },
  ],
  intro: "项目介绍", rules: "规则说明",
  reserveTitle: "预约支持", reserveNote: "预约不付款。达成后店铺公布最终价，你可以选择购买或放弃。",
  quantity: "件数", confirm: "确认预约", update: "保存修改", cancelReservation: "取消预约", close: "关闭",
  chooseAll: "请选择全部规格", limit: (count: number) => `每人最多预约 ${count} 件`,
  saved: "预约已更新", signIn: "登录后预约",
  priority: (time: string) => `预约用户优先购买至 ${time}`,
  days: (endsAt: string | null) => {
    if (!endsAt) return "—";
    const left = Date.parse(endsAt) - Date.now();
    if (!Number.isFinite(left) || left <= 0) return "已截止";
    const days = Math.floor(left / 86400000);
    return days >= 1 ? `剩 ${days} 天` : `剩 ${Math.max(1, Math.ceil(left / 3600000))} 小时`;
  },
  range: (min: number, max: number, currency: string) => min === max ? formatMoney(min, currency) : `${formatMoney(min, currency)}–${formatMoney(max, currency)}`,
  time: (value: string | null) => {
    if (!value) return "—";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "—" : `${date.getMonth() + 1} 月 ${date.getDate()} 日 ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  },
} as const;
