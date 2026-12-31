export { AfterSalesQueueSection } from "./AfterSalesQueueSection";
import type { ReactNode } from "react";
import { Link, useInRouterContext } from "react-router";
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Loader2, RefreshCw, Search, X } from "lucide-react";
import { RefundInventoryCompensationPanel } from "./RefundInventoryCompensationPanel";
import { RefundInventoryRemediationBadge, RefundInventoryRemediationOverview } from "./RefundInventoryRemediationOverview";
import type { useAfterSalesOperations } from "./useAfterSalesOperations";
import type { RefundInventoryEffect, RefundInventoryEffectDetail, RefundInventoryOutcome } from "./types";

type State = ReturnType<typeof useAfterSalesOperations>;
const OUTCOME_LABELS: Readonly<Record<RefundInventoryOutcome, string>> = { all: "全部", reconciliation: "技术异常", restored: "已回库", no_action: "无需回库" };
const REFUND_STATUS_LABELS: Readonly<Record<string, string>> = {
  pending: "待处理",
  processing: "退款处理中",
  succeeded: "退款成功",
  failed: "退款失败",
  cancelled: "已取消",
};
const FULFILLMENT_STATUS_LABELS: Readonly<Record<string, string>> = {
  pending_payment: "待付款",
  paid: "已付款",
  processing: "生产中",
  shipped: "已发货",
  completed: "已完成",
  cancelled: "已取消",
  refunded: "已退款",
};
function SafeNavLink({ to, className, children }: { to: string; className: string; children: ReactNode }) {
  const inRouter = useInRouterContext();
  return inRouter ? <Link to={to} className={className}>{children}</Link> : <a href={to} className={className}>{children}</a>;
}
const REASON_LABELS: Readonly<Record<string, string>> = {
  inventory_restored: "库存已按权威范围恢复",
  refund_only_goods_retained: "仅退款，商品未退回",
  partial_refund_has_no_quantity_authority: "部分金额不具备数量权威",
  cancel_refund_fulfillment_advanced: "履约已推进，未执行回库",
  inventory_scope_count_mismatch: "退款范围行数发生漂移",
  inventory_scope_item_mismatch: "订单项、商品规格或数量与准备时证据不一致",
  inventory_variant_unavailable: "商品规格不可用",
  inventory_already_restored_at_preparation: "准备退款时目标库存已经全部恢复",
  inventory_partially_restored_at_preparation: "准备退款时目标库存已经部分恢复",
  inventory_already_restored: "目标库存此前已恢复",
  inventory_partially_restored: "目标库存存在部分恢复",
  inventory_restore_incomplete: "集合式回库结果不完整",
  return_refund_missing_inspection_authority: "退货尚无完整验货权威",
};
const INVENTORY_ACTION_LABELS: Readonly<Record<string, string>> = {
  none: "无需回库",
  restore_if_unshipped: "未发货回库",
  restore_returned: "退货验收回库",
};

function PageControls({ page, busy, error, hasPrevious, hasNext, onPrevious, onNext, label }: { page: number; busy: boolean; error: string; hasPrevious: boolean; hasNext: boolean; onPrevious: () => void; onNext: () => void; label: string }) {
  if (!hasPrevious && !hasNext && !error) return null;
  return (
    <div className="space-y-2">
      <nav className="grid grid-cols-[1fr_auto_1fr] items-center gap-2" aria-label={`${label}翻页`}>
        <button type="button" disabled={busy || !hasPrevious} onClick={onPrevious} aria-label={`${label}上一页`} className="flex h-10 cursor-pointer items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
          <ChevronLeft size={15} aria-hidden="true" />上一页
        </button>
        <span role="status" aria-live="polite" aria-atomic="true" className="min-w-14 text-center text-xs font-semibold tabular-nums text-slate-600">
          {busy ? "读取中" : `第 ${page} 页`}
        </span>
        <button type="button" disabled={busy || !hasNext} onClick={onNext} aria-label={`${label}下一页`} className="flex h-10 cursor-pointer items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
          下一页<ChevronRight size={15} aria-hidden="true" />
        </button>
      </nav>
      {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-xs leading-5 text-rose-700">{error}</p>}
    </div>
  );
}

function SummaryCard({ label, value, alert = false }: { label: string; value: number; alert?: boolean }) {
  return (
    <div className={`rounded-xl border p-4 ${alert && value > 0 ? "border-amber-200 bg-amber-50 text-amber-950" : "border-slate-200 bg-white text-slate-900"}`}>
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className="mt-1.5 text-2xl font-bold tabular-nums">{value}</p>
    </div>
  );
}

function EffectCard({ item, selected, busy, locked, onOpen }: { item: RefundInventoryEffect; selected: boolean; busy: boolean; locked: boolean; onOpen: () => void }) {
  const alert = item.outcome === "reconciliation";
  return (
    <article className={`rounded-xl border p-4 transition ${selected ? "border-slate-900 bg-slate-50/70 ring-1 ring-slate-900" : alert ? "border-amber-200 bg-amber-50/50" : "border-slate-200 bg-white"}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="break-all font-mono text-sm font-bold text-slate-900">{item.requestNo}</p>
          <p className="mt-1 break-all text-xs text-slate-500">
            订单{" "}
            <SafeNavLink to={`/manage/platform/orders?q=${encodeURIComponent(item.orderNo)}`} className="font-mono text-slate-700 hover:text-indigo-700 hover:underline">
              {item.orderNo}
            </SafeNavLink>
            {" · "}
            <SafeNavLink to={`/manage/platform/stores?q=${encodeURIComponent(item.storeName)}`} className="text-slate-700 hover:text-indigo-700 hover:underline">
              {item.storeName}
            </SafeNavLink>
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1.5">
          <span className={`rounded-md px-2.5 py-0.5 text-xs font-semibold ${alert ? "bg-amber-200 text-amber-950" : item.outcome === "restored" ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-700"}`}>
            {OUTCOME_LABELS[item.outcome]}
          </span>
          <RefundInventoryRemediationBadge item={item} />
        </div>
      </div>
      <p className="mt-2.5 text-xs leading-5 text-slate-700">{REASON_LABELS[item.decisionReason] ?? item.decisionReason}</p>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
        <dl className="flex items-center gap-5 text-xs text-slate-600">
          <div><dt className="inline text-slate-400">目标行数 </dt><dd className="inline font-bold text-slate-900">{item.targetItemCount}/{item.expectedItemCount}</dd></div>
          <div><dt className="inline text-slate-400">恢复数量 </dt><dd className="inline font-bold text-slate-900">{item.restoredQuantity}</dd></div>
        </dl>
        <button type="button" disabled={busy || locked} onClick={onOpen} className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
          {busy ? <Loader2 size={14} aria-hidden="true" className="animate-spin" /> : <Search size={14} aria-hidden="true" />}
          查看权威详情
        </button>
      </div>
    </article>
  );
}

function InventoryAuthorityItems({ item }: { item: RefundInventoryEffectDetail }) {
  if (!item.itemAuthorityBound) {
    return (
      <p role="status" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">
        该历史退款没有逐项权限快照，只能查看聚合效果；系统不会据此自动补库存。
      </p>
    );
  }
  return (
    <section aria-labelledby="refund-inventory-authority-heading" className="mt-4 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
      <h4 id="refund-inventory-authority-heading" className="text-xs font-bold text-slate-900">逐项不可变权限证据 · {item.inventoryScopeItems.length} 条</h4>
      <p className="mt-1.5 break-all font-mono text-[11px] leading-5 text-slate-500">摘要：{item.inventoryScopeFingerprint}</p>
      <ol className="mt-2.5 max-h-64 space-y-2 overflow-y-auto" aria-label="退款库存逐项权限证据">
        {item.inventoryScopeItems.map(scope => (
          <li key={scope.orderItemId} className="rounded-lg border border-slate-200 bg-white p-3 text-xs leading-5">
            <p className="break-all font-semibold text-slate-900">#{scope.ordinal} · 订单项 {scope.orderItemId}</p>
            <p className="mt-1 break-all text-slate-600">规格 {scope.variantId ?? "不可用"} · 数量 {scope.quantity} · 金额 {scope.lineTotal.toFixed(2)}</p>
            <p className="text-slate-500">准备时库存：{scope.wasInventoryRestored ? "已恢复" : "未恢复"}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

function InventoryDetail({ state, onAllocate }: { state: State; onAllocate?: (refundId: string) => void }) {
  if (state.detailError && !state.detail) return <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{state.detailError}</p>;
  if (!state.detail) return null;
  const item = state.detail;
  const refundStatusText = REFUND_STATUS_LABELS[item.refundStatus] ?? item.refundStatus;
  const fulfillmentStatusText = FULFILLMENT_STATUS_LABELS[item.fulfillmentStatus] ?? item.fulfillmentStatus;
  return (
    <section aria-labelledby="refund-inventory-detail-heading" className="rounded-xl border border-slate-200 bg-white p-5 text-slate-900 shadow-sm">
      <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3.5">
        <div>
          <p className="text-xs font-semibold text-slate-500">权威详情</p>
          <h3 id="refund-inventory-detail-heading" className="mt-1 break-all font-mono text-base font-bold text-slate-950">{item.requestNo}</h3>
        </div>
        <button type="button" aria-label="关闭退款库存详情" disabled={state.inventoryLocked} onClick={state.closeDetail} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500">
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-3.5 text-xs">
        <div><dt className="text-slate-500">退款状态</dt><dd className="mt-1 break-all font-bold text-slate-900">{refundStatusText} · {item.currency} {item.refundAmount.toFixed(2)}</dd></div>
        <div><dt className="text-slate-500">履约状态</dt><dd className="mt-1 break-all font-bold text-slate-900">{fulfillmentStatusText}</dd></div>
        <div><dt className="text-slate-500">库存动作</dt><dd className="mt-1 break-all font-bold text-slate-900">{INVENTORY_ACTION_LABELS[item.inventoryAction] ?? item.inventoryAction}</dd></div>
        <div><dt className="text-slate-500">库存流水</dt><dd className="mt-1 font-bold text-slate-900">{item.movementCount} 条</dd></div>
      </dl>
      <p className="mt-3 break-all text-xs leading-5 text-slate-500">渠道事件编号：<span className="font-mono text-slate-700">{item.providerEventId}</span></p>
      <InventoryAuthorityItems item={item} />
      <div className="mt-4 flex flex-wrap gap-2">
        {onAllocate && item.refundStatus === "succeeded" && (
          <button type="button" disabled={state.inventoryLocked} onClick={() => onAllocate(item.refundId)} className="h-9 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500">
            查看该退款的金额分配
          </button>
        )}
        <button type="button" disabled={state.inventoryLocked || state.detailBusy} onClick={() => void state.openDetail(item.refundId)} className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500">
          刷新当前库存详情
        </button>
      </div>
      {state.compensationIntent && (
        <div role="status" className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs leading-5 text-amber-950">
          <p className="font-semibold">本次操作尚待核对，选择项和说明已锁定。</p>
          <p className="mt-1 break-all font-mono">操作编号：{state.compensationIntent.key}</p>
          <button type="button" disabled={Boolean(state.compensationBusy)} onClick={() => void state.inventoryController.retry()} className="mt-3 h-9 w-full rounded-lg bg-slate-900 px-3 font-semibold text-white disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500">
            {state.compensationIntent.receipt ? "仅重读补偿结果" : state.inventoryCanManage ? "使用原操作重试" : "仅查询原操作"}
          </button>
        </div>
      )}
      {state.compensationNotice && <p role="status" className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs leading-5 text-emerald-900">{state.compensationNotice}</p>}
      <RefundInventoryCompensationPanel key={item.refundId} detail={item} busy={state.compensationBusy} error={state.compensationError} locked={state.inventoryLocked} canManage={state.inventoryCanManage} actorId={state.inventoryActorId} onCreate={state.createCompensation} onReview={state.reviewCompensation} />
      {state.detailError && <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{state.detailError}</p>}
    </section>
  );
}

export function RefundInventoryOperationsSection({ state, onAllocate }: { state: State; onAllocate?: (refundId: string) => void }) {
  if (state.inventoryLoading) {
    return (
      <div role="status" aria-live="polite" className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white py-20 text-sm text-slate-600">
        <Loader2 size={18} aria-hidden="true" className="animate-spin" />
        正在读取退款库存权威证据
      </div>
    );
  }
  if (state.inventoryError && !state.summary) {
    return (
      <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
        <p>{state.inventoryError}</p>
        <button type="button" onClick={() => void state.refreshInventory()} className="mt-3 flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-rose-200 bg-white font-semibold">
          <RefreshCw size={15} aria-hidden="true" />重新读取
        </button>
      </div>
    );
  }
  return (
    <section aria-labelledby="refund-inventory-heading" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-4">
        <div>
          <h2 id="refund-inventory-heading" className="text-base font-bold text-slate-950">退款库存对账</h2>
          <p role="status" aria-atomic="true" className="mt-0.5 text-xs text-slate-500">30 天权威汇总；第 {state.effectPage} 页，本页 {state.effects.length} 条</p>
        </div>
        <button type="button" aria-label="刷新退款库存对账" disabled={state.inventoryLocked} onClick={() => void state.refreshInventory()} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
          <RefreshCw size={15} aria-hidden="true" />
        </button>
      </div>
      {state.inventoryError && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{state.inventoryError}</p>}
      {state.summary && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <SummaryCard label="技术异常效果" value={state.summary.reconciliationEffects} alert />
          <SummaryCard label="已权威回库" value={state.summary.restoredEffects} />
          <SummaryCard label="无需回库" value={state.summary.noActionEffects} />
          <SummaryCard label="原流程恢复量" value={state.summary.restoredQuantity} />
        </div>
      )}
      <div className="rounded-xl border border-slate-200 bg-white p-3">
        <div role="group" aria-label="退款库存结果筛选" className="inline-flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
          {(["reconciliation", "restored", "no_action", "all"] as const).map(value => (
            <button
              type="button"
              key={value}
              disabled={state.inventoryLocked}
              aria-pressed={state.outcome === value}
              onClick={() => state.selectOutcome(value)}
              className={`h-8 rounded-md px-3.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 ${
                state.outcome === value ? "bg-slate-900 text-white shadow-sm" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {OUTCOME_LABELS[value]}
            </button>
          ))}
        </div>
      </div>
      {state.summary && (
        <RefundInventoryRemediationOverview
          summary={state.summary}
          selected={state.remediation}
          pendingSlaMinutes={state.pendingSlaMinutes}
          busy={state.inventoryPageBusy || state.inventoryLocked}
          onSelect={state.selectRemediation}
          onSelectPendingSlaMinutes={state.selectPendingSlaMinutes}
        />
      )}
      {state.summary && state.summary.reconciliationEffects > 0 && (
        <div role="status" className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs leading-6 text-amber-950">
          <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
          <p>技术异常的处置状态和待复核等待时长已直接显示并可筛选。处置队列只派生自不可变事件；逐项详情仍是申请或复核前的资格依据，SLA 超时不会自动批准、补库存、修改原始事实或发送外部告警。</p>
        </div>
      )}
      <div className={state.detail || state.detailBusy || state.detailError ? "grid gap-5 lg:grid-cols-[minmax(0,1fr)_480px] lg:items-start" : "space-y-3"}>
        <div className="space-y-3">
          {state.effects.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
              <CheckCircle2 className="mx-auto mb-2.5 text-slate-300" size={24} aria-hidden="true" />
              当前结果与处置筛选没有退款库存效果
            </div>
          ) : (
            state.effects.map(item => (
              <EffectCard
                key={item.refundId}
                item={item}
                selected={state.detail?.refundId === item.refundId}
                busy={state.detailBusy}
                locked={state.inventoryLocked}
                onOpen={() => void state.openDetail(item.refundId)}
              />
            ))
          )}
          <PageControls page={state.effectPage} busy={state.inventoryPageBusy || state.inventoryLocked} error={state.inventoryPageError} hasPrevious={state.canLoadPreviousEffects} hasNext={Boolean(state.effectCursor)} onPrevious={() => void state.loadPreviousEffects()} onNext={() => void state.loadMoreEffects()} label="退款库存效果" />
        </div>
        {(state.detail || state.detailBusy || state.detailError) && (
          <div className="space-y-3 lg:sticky lg:top-24">
            {state.detailBusy && <p role="status" className="rounded-xl border border-slate-200 bg-white py-6 text-center text-sm text-slate-600">正在读取选中退款的库存详情…</p>}
            <InventoryDetail state={state} onAllocate={onAllocate} />
          </div>
        )}
      </div>
    </section>
  );
}

