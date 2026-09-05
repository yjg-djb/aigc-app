import { ChevronRight, Truck } from "lucide-react";
import { PublicReadEvidenceList } from "../../components/PublicReadEvidenceList";
import { PublicReadFailureDetails } from "../../components/PublicReadFailureDetails";
import { ORDER_STEPS } from "../../order";
import type { DisplayOrder } from "../../utils/commerce";
import type { OrderReadState } from "./useOrders";

type Props = {
  readonly orders: readonly DisplayOrder[];
  readonly read: OrderReadState;
  readonly demo: boolean;
  readonly onOrder: (order: DisplayOrder) => void;
  readonly onReload: () => void;
  readonly onLoadMore: () => void;
};

const actionClass = "min-h-11 min-w-11 rounded-full border border-border bg-card px-5 py-2 text-sm font-bold text-foreground transition-colors hover:bg-muted active:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50";

export function OrderListSection({ orders, read, demo, onOrder, onReload, onLoadMore }: Props) {
  const busy = read.loading || read.pageBusy;
  const status = demo ? "本机演示订单，未读取真实订单服务"
    : read.loading ? "正在读取账号订单…"
    : read.pageBusy ? "正在加载更多订单…"
    : read.unavailable ? "订单服务不可用，请确认服务连接并登录后查看。"
    : read.failure ? "订单列表读取失败。已有内容仅为上次确认结果，请重新读取。"
    : read.needsRefresh ? "订单已由结算权威更新，请重新读取列表后继续浏览。"
    : read.capped ? "为控制内存，本次最多展示 100 条订单，尚有更多；请重新读取最新列表。这不是订单总数。"
    : read.pageFailure ? "更多订单加载失败，已确认的订单保持不变。"
    : read.ready && orders.length === 0 ? "当前账号暂无订单。"
    : read.ready && !read.nextCursor ? `账号订单已全部加载，共 ${orders.length} 条。`
    : read.ready ? `已加载 ${orders.length} 条订单，尚有更多。` : "订单尚未读取。";

  return (
    <section aria-label="账号订单列表" className="space-y-3 [overflow-wrap:anywhere]">
      <p role="status" aria-live="polite" aria-atomic="true" className="text-sm leading-relaxed text-muted-foreground">{status}</p>
      <div aria-busy={busy} className="space-y-3">
        {orders.map(order => (
          <button type="button" key={order.remoteId ?? order.id} onClick={() => onOrder(order)}
            aria-label={`查看订单 ${order.id}，${order.title}，${order.status}`}
            className="min-h-11 w-full rounded-2xl text-left transition-colors hover:bg-muted active:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
            <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
              <div className="flex gap-3 p-3.5">
                <img src={order.img} alt="" loading="lazy" className="aspect-square w-14 max-w-[20%] shrink-0 self-start rounded-xl border border-border object-cover" />
                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex flex-wrap items-center justify-between gap-1">
                    <span className="text-xs text-muted-foreground">{order.id}</span>
                    <span className="rounded-full bg-muted px-2 py-1 text-xs font-bold text-foreground">{order.status}</span>
                  </div>
                  <p className="text-sm font-bold leading-snug">{order.title}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{order.date} · <span className="font-semibold text-foreground">{order.price}</span></p>
                </div>
                <ChevronRight size={14} aria-hidden="true" className="shrink-0 self-center text-muted-foreground" />
              </div>
              <div className="px-3.5 pb-3.5">
                <div aria-hidden="true" className="mb-1.5 flex gap-0.5">
                  {ORDER_STEPS.map((_, index) => <div key={index} className={`h-1 flex-1 rounded-full ${index <= order.step ? "bg-primary" : "bg-muted"}`} />)}
                </div>
                <p className="text-xs text-muted-foreground">当前：{order.status}</p>
              </div>
              <div className="flex items-center gap-2 border-t border-border px-3.5 py-2.5">
                <Truck size={11} aria-hidden="true" className="shrink-0 text-muted-foreground" />
                <span className="text-xs text-muted-foreground">{order.delivery}</span>
              </div>
            </div>
          </button>
        ))}
      </div>
      {!demo && read.failure && <div role="alert" className="rounded-xl border border-border bg-muted p-3 text-sm text-foreground"><PublicReadFailureDetails failure={read.failure} /></div>}
      {!demo && read.pageFailure && <div role="alert" className="rounded-xl border border-border bg-muted p-3 text-sm text-foreground"><PublicReadFailureDetails failure={read.pageFailure} /></div>}
      {!demo && !read.unavailable && <div className="flex flex-wrap gap-2">
        <button type="button" className={actionClass} disabled={busy} aria-busy={read.loading} onClick={onReload}>重新读取订单</button>
        {read.nextCursor && !read.failure && !read.needsRefresh && <button type="button" className={actionClass} disabled={busy}
          aria-busy={read.pageBusy} aria-label={read.pageFailure ? "使用同一游标重试加载更多订单" : "加载更多订单"} onClick={onLoadMore}>
          {read.pageBusy ? "正在加载…" : read.pageFailure ? "使用同一游标重试" : "加载更多订单"}
        </button>}
      </div>}
      {!demo && <PublicReadEvidenceList evidence={read.evidence} label="账号订单" />}
    </section>
  );
}
